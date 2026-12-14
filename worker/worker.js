/* Paycompare Long Tail quote endpoint.
   Standalone Cloudflare Worker fallback: GET /api/long-tail/quote?mint=<mint address>
   or GET /api/long-tail/quote?id=solana for native SOL.

   The CoinGecko Analyst API key is read from the COINGECKO_API_KEY
   secret, set by Benedict in the Cloudflare dashboard. The key never
   reaches the browser and never appears in this repository.

   Responses are cached at the edge for 30 seconds. Prices are never
   invented: any failure returns a clear error and no quote. */

const COINGECKO_BASE = "https://pro-api.coingecko.com/api/v3";
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const CACHE_SECONDS = 30;
const CURRENCIES = {
  ngn: { code: "NGN", symbol: "\u20A6", name: "naira" },
  usd: { code: "USD", symbol: "$", name: "dollars" },
  gbp: { code: "GBP", symbol: "\u00A3", name: "pounds" },
  eur: { code: "EUR", symbol: "\u20AC", name: "euros" },
  kes: { code: "KES", symbol: "KSh", name: "Kenyan shillings" },
  zar: { code: "ZAR", symbol: "R", name: "South African rand" },
  ghs: { code: "GHS", symbol: "GH\u20B5", name: "Ghana cedis" }
};
function parseCurrency(value) {
  const key = String(value || "ngn").toLowerCase();
  return CURRENCIES[key] ? key : null;
}
function vsCurrencies(currency) {
  return Array.from(new Set([currency, "usd", "ngn"])).join(",");
}

function jsonResponse(body, status) {
  status = status || 200;
  return new Response(JSON.stringify(body), {
    status: status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": status === 200
        ? "public, max-age=" + CACHE_SECONDS
        : "no-store",
      "Access-Control-Allow-Origin": "*"
    }
  });
}

function errorResponse(status, code, message) {
  return jsonResponse({ ok: false, code: code, message: message }, status);
}

async function coingecko(path, apiKey) {
  const response = await fetch(COINGECKO_BASE + path, {
    headers: { "x-cg-pro-api-key": apiKey, "Accept": "application/json" },
    redirect: "manual"
  });
  if (!response.ok) {
    const error = new Error("CoinGecko request failed with status " + response.status);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

function isValidMint(value) {
  // Solana addresses are base58, 32 to 44 characters, no 0, O, I or l.
  return typeof value === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value);
}

async function quoteForSol(apiKey, currency) {
  const data = await coingecko(
    "/simple/price?ids=solana&vs_currencies=" + vsCurrencies(currency) +
    "&include_24hr_vol=true&include_last_updated_at=true", apiKey);
  const sol = data && data.solana;
  if (!sol || typeof sol[currency] !== "number" || typeof sol.usd !== "number") {
    return errorResponse(502, "no_price",
      "No live price was returned for SOL. Please try again in a moment.");
  }
  return jsonResponse({
    ok: true,
    token: { name: "Solana", symbol: "SOL", mint: null, decimals: 9, native: true },
    price: sol[currency],
    currency: CURRENCIES[currency].code,
    currencySymbol: CURRENCIES[currency].symbol,
    priceNgn: typeof sol.ngn === "number" ? sol.ngn : null,
    priceUsd: sol.usd,
    priceSource: currency,
    volume24hUsd: typeof sol.usd_24h_vol === "number" ? sol.usd_24h_vol : null,
    reserveUsd: null,
    fetchedAt: new Date().toISOString(),
    priceUpdatedAt: sol.last_updated_at
      ? new Date(sol.last_updated_at * 1000).toISOString() : null
  });
}

async function quoteForMint(mint, apiKey, currency) {
  // Price by mint, batched with USDC so a missing price in the chosen
  // currency can be converted at the live USDC rate and labelled.
  const contracts = mint === USDC_MINT ? mint : mint + "," + USDC_MINT;
  const priceData = await coingecko(
    "/simple/token_price/solana?contract_addresses=" + contracts +
    "&vs_currencies=" + vsCurrencies(currency) +
    "&include_24hr_vol=true&include_last_updated_at=true",
    apiKey);
  const entry = priceData && priceData[mint];
  if (!entry || (typeof entry[currency] !== "number" && typeof entry.usd !== "number")) {
    return errorResponse(404, "no_price",
      "No live price was found for this token. Check the mint address and try again.");
  }

  // Onchain data: name, symbol, decimals and total pool reserve.
  // If this call fails, the quote still works but the liquidity signal
  // must read red, so reserve stays null rather than guessed.
  let name = null, symbol = null, decimals = null, reserveUsd = null;
  let onchainVolumeUsd = null, imageUrl = null;
  try {
    const onchain = await coingecko(
      "/onchain/networks/solana/tokens/" + mint + "?include=top_pools", apiKey);
    const attrs = onchain && onchain.data && onchain.data.attributes;
    if (attrs) {
      name = attrs.name || null;
      symbol = attrs.symbol || null;
      decimals = typeof attrs.decimals === "number" ? attrs.decimals : null;
      const reserve = parseFloat(attrs.total_reserve_in_usd);
      reserveUsd = Number.isFinite(reserve) ? reserve : null;
      if (attrs.volume_usd && typeof attrs.volume_usd.h24 === "string") {
        const vol = parseFloat(attrs.volume_usd.h24);
        onchainVolumeUsd = Number.isFinite(vol) ? vol : null;
      }
      imageUrl = attrs.image_url || null;
    }
  } catch (ignored) {
    // Liquidity data unavailable. The page shows the red signal.
  }

  if (decimals === null) {
    return errorResponse(502, "no_decimals",
      "This token's decimal places could not be confirmed, so no exact amount can be quoted safely.");
  }

  let price = typeof entry[currency] === "number" ? entry[currency] : null;
  const priceUsd = typeof entry.usd === "number" ? entry.usd : null;
  let priceSource = currency;
  if (price === null && priceUsd !== null) {
    const usdc = priceData[USDC_MINT];
    if (usdc && typeof usdc[currency] === "number" && typeof usdc.usd === "number" && usdc.usd > 0) {
      price = priceUsd * (usdc[currency] / usdc.usd);
      priceSource = "converted";
    }
  }
  if (price === null) {
    return errorResponse(404, "no_price",
      "No live price in " + CURRENCIES[currency].name + " was found for this token.");
  }

  return jsonResponse({
    ok: true,
    token: {
      name: name || "Unknown token",
      symbol: symbol || "TOKEN",
      mint: mint,
      decimals: decimals,
      native: false,
      imageUrl: imageUrl
    },
    price: price,
    currency: CURRENCIES[currency].code,
    currencySymbol: CURRENCIES[currency].symbol,
    priceNgn: typeof entry.ngn === "number" ? entry.ngn : null,
    priceUsd: priceUsd,
    priceSource: priceSource,
    volume24hUsd: onchainVolumeUsd !== null ? onchainVolumeUsd
      : (typeof entry.usd_24h_vol === "number" ? entry.usd_24h_vol : null),
    reserveUsd: reserveUsd,
    fetchedAt: new Date().toISOString(),
    priceUpdatedAt: entry.last_updated_at
      ? new Date(entry.last_updated_at * 1000).toISOString() : null
  });
}

export async function handleQuote(request, env, waitUntil) {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type"
      }
    });
  }
  if (request.method !== "GET") {
    return errorResponse(405, "method_not_allowed", "Only GET is supported.");
  }
  const apiKey = env && env.COINGECKO_API_KEY;
  if (!apiKey) {
    return errorResponse(500, "not_configured",
      "The price service is not configured yet. Please try again later.");
  }

  const url = new URL(request.url);
  const id = url.searchParams.get("id");
  const mint = url.searchParams.get("mint");
  const currency = parseCurrency(url.searchParams.get("currency"));
  if (!currency) {
    return errorResponse(400, "bad_currency",
      "Currency must be one of ngn, usd, gbp, eur, kes, zar or ghs.");
  }

  // Edge cache, 30 seconds, keyed by the full request URL.
  const cache = typeof caches !== "undefined" ? caches.default : null;
  if (cache) {
    const cached = await cache.match(request);
    if (cached) return cached;
  }

  let response;
  try {
    if (id === "solana") {
      response = await quoteForSol(apiKey, currency);
    } else if (isValidMint(mint)) {
      response = await quoteForMint(mint, apiKey, currency);
    } else {
      return errorResponse(400, "bad_request",
        "Provide a valid Solana mint address, or id=solana for SOL.");
    }
  } catch (error) {
    if (error && error.status === 429) {
      return errorResponse(429, "rate_limited",
        "The price service is busy. Please wait a few seconds and try again.");
    }
    return errorResponse(502, "price_service_error",
      "The live price could not be fetched. No quote is shown rather than a guessed one.");
  }

  if (cache && response.status === 200) {
    // Clone before caching so the original can still be returned.
    const toCache = response.clone();
    if (typeof waitUntil === "function") {
      waitUntil(cache.put(request, toCache));
    } else {
      await cache.put(request, toCache).catch(function () {});
    }
  }
  return response;
}

export default {
  async fetch(request, env, ctx) {
    return handleQuote(request, env, ctx && ctx.waitUntil && ctx.waitUntil.bind(ctx));
  }
};
