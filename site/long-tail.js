/* Paycompare Long Tail page logic.
   Quotes come from /api/long-tail/quote, a server side endpoint that
   holds the CoinGecko API key. No key exists in this file or the page.
   If the standalone Worker fallback is used instead of Pages Functions,
   set QUOTE_API_BASE to that Worker's origin, for example
   "https://paycompare-long-tail-api.<account>.workers.dev". */
(function (global) {
  "use strict";

  var QUOTE_API_BASE = "https://paycompare-long-tail-api.blockchainandwebsimplified.workers.dev";

  // Curated starter list. Every mint was verified against the CoinGecko
  // onchain token endpoint on 12 December 2026: name, symbol, decimals.
  var CURATED_TOKENS = [
    { symbol: "SOL", name: "Solana", id: "solana", mint: null,
      logo: "https://coin-images.coingecko.com/coins/images/4128/large/solana.png" },
    { symbol: "USDC", name: "USD Coin", mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
      logo: "https://coin-images.coingecko.com/coins/images/6319/large/USDC.png" },
    { symbol: "USDT", name: "Tether", mint: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
      logo: "https://coin-images.coingecko.com/coins/images/325/large/Tether.png" },
    { symbol: "BONK", name: "Bonk", mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
      logo: "https://coin-images.coingecko.com/coins/images/28600/large/bonk.jpg" },
    { symbol: "JUP", name: "Jupiter", mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
      logo: "https://coin-images.coingecko.com/coins/images/34188/large/jup.png" },
    { symbol: "PYTH", name: "Pyth Network", mint: "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3",
      logo: "https://coin-images.coingecko.com/coins/images/31924/large/pyth.png" },
    { symbol: "RAY", name: "Raydium", mint: "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R",
      logo: "https://coin-images.coingecko.com/coins/images/13928/large/PSigc4ie_400x400.jpg" }
  ];

  function isValidAddress(value) {
    return typeof value === "string" &&
      /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value.trim());
  }

  var CURRENCIES = {
    ngn: { code: "NGN", symbol: "₦", name: "naira", example: "50,000" },
    usd: { code: "USD", symbol: "$", name: "dollars", example: "50" },
    gbp: { code: "GBP", symbol: "£", name: "pounds", example: "50" },
    eur: { code: "EUR", symbol: "€", name: "euros", example: "50" },
    kes: { code: "KES", symbol: "KSh", name: "Kenyan shillings", example: "5,000" },
    zar: { code: "ZAR", symbol: "R", name: "South African rand", example: "500" },
    ghs: { code: "GHS", symbol: "GH₵", name: "Ghana cedis", example: "500" }
  };

  function parseNaira(text) {
    if (typeof text !== "string") return null;
    var cleaned = text.replace(/[,\s₦$£€]/g, "");
    if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
    var value = parseFloat(cleaned);
    return value > 0 ? value : null;
  }

  // Round to the token's decimal places and return a plain decimal string
  // with no scientific notation and a leading zero, as Solana Pay requires.
  function formatTokenAmount(amount, decimals) {
    if (!Number.isFinite(amount) || amount <= 0) return null;
    var fixed = amount.toFixed(Math.min(decimals, 12));
    if (parseFloat(fixed) === 0) return null; // too small to represent
    if (fixed.indexOf(".") !== -1) {
      fixed = fixed.replace(/0+$/, "").replace(/\.$/, "");
    }
    return fixed;
  }

  function groupThousands(text) {
    var parts = String(text).split(".");
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return parts.join(".");
  }

  function formatMoney(value, currency) {
    var symbol = (CURRENCIES[currency] || CURRENCIES.ngn).symbol;
    return symbol + (symbol.length > 1 ? " " : "") + groupThousands(value.toFixed(value % 1 === 0 ? 0 : 2));
  }

  function formatNaira(value) { return formatMoney(value, "ngn"); }

  function formatPrice(price, currency) {
    var symbol = (CURRENCIES[currency] || CURRENCIES.ngn).symbol;
    var gap = symbol.length > 1 ? " " : "";
    if (price >= 100) return symbol + gap + groupThousands(price.toFixed(2));
    if (price >= 1) return symbol + gap + price.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
    return symbol + gap + price.toFixed(8).replace(/0+$/, "").replace(/\.$/, "");
  }

  function formatPriceNgn(price) { return formatPrice(price, "ngn"); }

  function formatUsd(value) {
    if (value >= 1000000) return "$" + (value / 1000000).toFixed(2) + " million";
    if (value >= 1000) return "$" + groupThousands(Math.round(value).toString());
    return "$" + value.toFixed(2);
  }

  /* Liquidity signal, thresholds from the approved build plan.
     Judged by payment size in dollars against total pool reserve:
     green under 0.1 percent, amber 0.1 to 1 percent, red over
     1 percent or when reserve data is missing. Native SOL is its
     own case. */
  function liquiditySignal(quote, paymentUsd) {
    if (quote.token.native) {
      return {
        level: "green",
        heading: "Easy to cash out",
        text: "SOL is the main Solana coin and is easy to cash out.",
        detail: ""
      };
    }
    var reserve = quote.reserveUsd;
    if (typeof reserve !== "number" || reserve <= 0 || typeof paymentUsd !== "number") {
      return {
        level: "red",
        heading: "Hard to cash out",
        text: "We could not confirm how much money sits in this token's trading pools, so treat cashing out as uncertain.",
        detail: "Pool reserve data was not available for this token."
      };
    }
    var percent = (paymentUsd / reserve) * 100;
    var detail = "Pool reserve about " + formatUsd(reserve) +
      ". This payment is about " +
      (percent < 0.01 ? "less than 0.01" : percent.toFixed(2)) +
      " percent of that reserve.";
    if (percent < 0.1) {
      return {
        level: "green",
        heading: "Easy to cash out",
        text: "Plenty of buyers for this token. Cashing out should be straightforward.",
        detail: detail
      };
    }
    if (percent <= 1) {
      return {
        level: "amber",
        heading: "Cash out with care",
        text: "This payment is noticeable next to the money in this token's pools. The receiver may get a little less than quoted when cashing out.",
        detail: detail
      };
    }
    return {
      level: "red",
      heading: "Hard to cash out",
      text: "This token has thin trading pools for a payment this size. The receiver could get much less than quoted, or wait a long time to sell.",
      detail: detail
    };
  }

  function buildSolanaPayLink(recipient, amountText, mint, amount, currency) {
    var params = ["amount=" + encodeURIComponent(amountText)];
    if (mint) params.push("spl-token=" + encodeURIComponent(mint));
    params.push("label=" + encodeURIComponent("Paycompare Long Tail"));
    params.push("message=" + encodeURIComponent(
      "Payment of " + formatMoney(amount, currency || "ngn") + " via Paycompare Long Tail"));
    return "solana:" + recipient.trim() + "?" + params.join("&");
  }

  var api = {
    CURATED_TOKENS: CURATED_TOKENS,
    isValidAddress: isValidAddress,
    parseNaira: parseNaira,
    formatTokenAmount: formatTokenAmount,
    groupThousands: groupThousands,
    CURRENCIES: CURRENCIES,
    formatMoney: formatMoney,
    formatPrice: formatPrice,
    formatNaira: formatNaira,
    formatPriceNgn: formatPriceNgn,
    formatUsd: formatUsd,
    liquiditySignal: liquiditySignal,
    buildSolanaPayLink: buildSolanaPayLink
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.PaycompareLongTail = api;

  if (typeof document === "undefined") return;

  var amountInput = document.getElementById("lt-amount");
  var currencySelect = document.getElementById("lt-currency");
  var mintInput = document.getElementById("lt-mint");
  var tokensBox = document.getElementById("lt-tokens");
  var quoteBtn = document.getElementById("lt-quote-btn");
  var errorBox = document.getElementById("lt-error");
  var resultBox = document.getElementById("lt-result");
  var recipientInput = document.getElementById("lt-recipient");
  var recipientError = document.getElementById("lt-recipient-error");
  var payBlock = document.getElementById("lt-pay-block");
  var linkInput = document.getElementById("lt-link");
  var copyBtn = document.getElementById("lt-copy");
  var copyStatus = document.getElementById("lt-copy-status");
  var qrCanvas = document.getElementById("lt-qr");

  var selected = CURATED_TOKENS[3]; // BONK, the long tail example
  var currentQuote = null;
  var currentAmount = null;
  var currentCurrency = "ngn";
  var currentAmountText = null;

  CURATED_TOKENS.forEach(function (token) {
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "lt-token";
    btn.setAttribute("role", "radio");
    btn.setAttribute("aria-checked", token === selected ? "true" : "false");
    btn.innerHTML = '<img alt="" loading="lazy" src="' + token.logo + '">' +
      '<span><span class="lt-token-symbol">' + token.symbol + "</span>" +
      '<span class="lt-token-name">' + token.name + "</span></span>";
    btn.addEventListener("click", function () {
      selected = token;
      mintInput.value = "";
      Array.prototype.forEach.call(tokensBox.children, function (child) {
        child.setAttribute("aria-checked", child === btn ? "true" : "false");
      });
    });
    tokensBox.appendChild(btn);
  });

  function showError(message) {
    errorBox.textContent = message;
    errorBox.hidden = !message;
  }

  function quoteUrl() {
    var mint = mintInput.value.trim();
    var base = QUOTE_API_BASE + "/api/long-tail/quote?";
    var cur = "&currency=" + encodeURIComponent(currencySelect.value);
    if (mint) return base + "mint=" + encodeURIComponent(mint) + cur;
    if (selected.id) return base + "id=" + selected.id + cur;
    return base + "mint=" + encodeURIComponent(selected.mint) + cur;
  }

  function updateCurrencyLabels() {
    var cur = CURRENCIES[currencySelect.value] || CURRENCIES.ngn;
    document.getElementById("lt-currency-symbol").textContent = cur.symbol;
    amountInput.style.paddingLeft = cur.symbol.length > 2 ? "64px" : "40px";
    document.getElementById("lt-amount-label").textContent =
      "Amount to pay, in " + cur.name;
    document.getElementById("lt-amount-hint").textContent =
      "The amount the receiver should get, in " + cur.name + ".";
  }
  currencySelect.addEventListener("change", updateCurrencyLabels);

  function updatePayLink() {
    var recipient = recipientInput.value.trim();
    if (!currentQuote || !currentAmountText) { payBlock.hidden = true; return; }
    if (!recipient) {
      recipientError.hidden = true;
      payBlock.hidden = true;
      return;
    }
    if (!isValidAddress(recipient)) {
      recipientError.textContent =
        "That does not look like a Solana wallet address. Check it and try again.";
      recipientError.hidden = false;
      payBlock.hidden = true;
      return;
    }
    recipientError.hidden = true;
    var link = buildSolanaPayLink(
      recipient, currentAmountText, currentQuote.token.mint, currentAmount, currentCurrency);
    linkInput.value = link;
    payBlock.hidden = false;
    try {
      global.PaycompareQR.draw(qrCanvas, link);
    } catch (error) {
      copyStatus.textContent = "The QR code could not be drawn. The copyable link above still works.";
    }
  }

  function renderQuote(quote, fiatAmount, currency) {
    var price = typeof quote.price === "number" ? quote.price : quote.priceNgn;
    var amount = fiatAmount / price;
    var amountText = formatTokenAmount(amount, quote.token.decimals);
    if (!amountText) {
      showError("That amount is too small to represent in this token. Try a larger amount.");
      return;
    }
    currentQuote = quote;
    currentAmount = fiatAmount;
    currentCurrency = currency;
    currentAmountText = amountText;

    // Prefer the curated display symbol (BONK) over the onchain casing (Bonk).
    var displaySymbol = quote.token.symbol;
    CURATED_TOKENS.forEach(function (token) {
      if (token.mint && token.mint === quote.token.mint) displaySymbol = token.symbol;
      if (token.id && quote.token.native) displaySymbol = token.symbol;
    });
    quote.token.symbol = displaySymbol;
    document.getElementById("lt-token-amount").textContent = groupThousands(amountText);
    document.getElementById("lt-token-symbol").textContent = displaySymbol;
    var paymentUsd = typeof quote.priceUsd === "number"
      ? amount * quote.priceUsd
      : null;
    document.getElementById("lt-working").textContent =
      formatMoney(fiatAmount, currency) + " divided by " + formatPrice(price, currency) +
      " per " + quote.token.symbol +
      (paymentUsd !== null && currency !== "usd"
        ? ", about " + formatUsd(paymentUsd) : "") + ".";
    var fetched = new Date(quote.fetchedAt);
    document.getElementById("lt-price-line").textContent =
      "Live price from CoinGecko, fetched " +
      fetched.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) +
      (quote.priceSource === "converted"
        ? ". Price converted from the dollar price at the live USDC rate."
        : ".") +
      " Prices move, so refresh before paying if time has passed.";

    var signal = liquiditySignal(quote, paymentUsd);
    var signalBox = document.getElementById("lt-signal");
    signalBox.className = "lt-signal lt-signal-" + signal.level;
    document.getElementById("lt-signal-heading").textContent = signal.heading;
    document.getElementById("lt-signal-text").textContent = signal.text;
    document.getElementById("lt-signal-detail").textContent = signal.detail;

    resultBox.hidden = false;
    updatePayLink();
    resultBox.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function fetchQuote() {
    var fiatAmount = parseNaira(amountInput.value);
    var currency = currencySelect.value;
    if (fiatAmount === null) {
      var cur = CURRENCIES[currency] || CURRENCIES.ngn;
      showError("Enter an amount in " + cur.name + " greater than zero, for example " + cur.example + ".");
      return;
    }
    var mint = mintInput.value.trim();
    if (mint && !isValidAddress(mint)) {
      showError("That mint address does not look valid. Solana mint addresses are 32 to 44 characters.");
      return;
    }
    showError("");
    quoteBtn.disabled = true;
    quoteBtn.textContent = "Fetching live price...";
    fetch(quoteUrl(), { headers: { "Accept": "application/json" } })
      .then(function (response) {
        return response.json().then(function (body) {
          return { status: response.status, body: body };
        });
      })
      .then(function (result) {
        if (!result.body || result.body.ok !== true) {
          showError((result.body && result.body.message) ||
            "The live price could not be fetched. No quote is shown rather than a guessed one.");
          return;
        }
        renderQuote(result.body, fiatAmount, currency);
      })
      .catch(function () {
        showError("The live price could not be fetched. Check your connection and try again. No quote is shown rather than a guessed one.");
      })
      .finally(function () {
        quoteBtn.disabled = false;
        quoteBtn.textContent = "Get live quote";
      });
  }

  quoteBtn.addEventListener("click", fetchQuote);
  document.getElementById("lt-refresh").addEventListener("click", fetchQuote);
  recipientInput.addEventListener("input", updatePayLink);
  copyBtn.addEventListener("click", function () {
    function done() { copyStatus.textContent = "Link copied. Share it with the payer."; }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(linkInput.value).then(done, function () {
        linkInput.select();
        document.execCommand("copy");
        done();
      });
    } else {
      linkInput.select();
      document.execCommand("copy");
      done();
    }
  });
})(typeof window !== "undefined" ? window : globalThis);
