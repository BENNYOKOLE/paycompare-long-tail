# Paycompare Long Tail

Price a payment in seven currencies, convert it into any Solana token at the live CoinGecko price, check in plain English whether the token's pools are deep enough to cash out, and share a Solana Pay link and QR code with the exact amount locked in.

Built for the CoinGecko API x Superteam Solana "Long Tail" hackathon, Consumer Apps track, by Benedict Iheanacho Okole, founder of AIWEB3SIMPLIFIEDLAB LTD.

## Live links

- Live product: https://paycompare.aiwebsimplified.com/long-tail
- Submission page, with demo video and screenshots: https://paycompare.aiwebsimplified.com/long-tail-submission.html
- Methodology: https://paycompare.aiwebsimplified.com/methodology
- Existing project it grows from: https://paycompare.aiwebsimplified.com

## The problem

Prices for real work are set in local currency, but more people now hold small Solana tokens, the long tail, instead of cash: freelancers paid by overseas clients, creators tipped by communities, airdrop recipients holding tokens they did not buy, merchants whose customers live in wallets. Big tokens are easy to price. Small ones are where people get stuck or cheated: the price changes by the minute, the maths is awkward, and a token can show a price yet have almost no buyers, so the person who accepts it cannot cash out. Until now, settling a real bill with a small token meant a calculator, a price website, and a guess. Paycompare Long Tail replaces all three with one screen: live price, exact amount, honest cash out warning, and a payment link the payer cannot mistype. Seven pricing currencies are live on the same screen: NGN, USD, GBP, EUR, KES, ZAR and GHS, with naira as the default.

## What was built

- Amount input with validation and a pricing currency selector: NGN (default), USD, GBP, EUR, KES, ZAR, GHS.
- Curated Solana token picker, plus paste any mint address, the token's ID card number.
- Live CoinGecko price in the chosen pricing currency, plus dollars for the liquidity maths, shown with fetch time. No price is invented. If the fetch fails, the page says so and stops.
- Exact token amount, rounded to the token's decimal places, with the working shown.
- Three level liquidity signal in plain English, green, amber or red, with the pool reserve figure shown so the judgement is checkable.
- Editable recipient wallet field, Solana Pay link with copy button, and a QR code generated in the browser from the same link.
- CoinGecko attribution, mobile first page, linked from Paycompare Global.
- The API key is held server side as a Cloudflare secret. It never reaches the browser, the code or this repository.

The tool never touches anyone's money and never asks for a recovery phrase. It is a calculator and a payment request slip for the long tail of tokens people actually hold.

## How the CoinGecko API is used

- Token price by mint address, in the chosen pricing currency (NGN, USD, GBP, EUR, KES, ZAR or GHS) plus dollars, with 24 hour volume: the quote source for the picker and for pasted mints.
- Onchain token data for Solana: decimals, total pool reserve and onchain 24 hour volume. This powers the liquidity signal, using onchain figures rather than aggregated volume, because the receiver exits through Solana pools.
- Quotes are cached at the edge for 30 seconds and shown with their fetch time, so the price is honest about its age.

All CoinGecko calls happen in the Cloudflare Worker in `worker/`, never in the browser, so the API key stays server side.

## How Solana is used

Payments settle in any Solana token, including long tail tokens. The page builds a Solana Pay link and QR code carrying the exact token amount and the recipient address, ready to scan in a Solana wallet. The wallet shows the amount before anything is sent, and nothing moves until the payer approves.

## Disclosure: what is new

Paycompare Long Tail is a new feature built from 1 December 2026, linked from Paycompare Global. Paycompare Global, the existing stablecoin comparison product at paycompare.aiwebsimplified.com, is disclosed as the existing project this feature grows from. The multi-currency pricing, long tail token support, liquidity signal and Solana Pay output are the new work for this hackathon. This repository contains the Long Tail feature code only; the Paycompare Global codebase itself remains private.

## Repository layout

- `site/`: the Long Tail page (`long-tail.html`, `long-tail.js`, `qr.js`, styles) and the hackathon submission page (`long-tail-submission.html`).
- `worker/`: the quote endpoint as a standalone Cloudflare Worker (`worker.js`, `wrangler.toml`). This is the deployed `paycompare-long-tail-api` Worker.
- `screenshots/`: eight numbered screenshots of the live product, matching the walkthrough on the submission page.
- `.env.example`: names the one secret the Worker needs. It contains no value.

## Run or deploy

1. Deploy the Worker: `cd worker && npx wrangler deploy`
2. Set the CoinGecko API key as an encrypted server-side secret, never in code or in this repo: `npx wrangler secret put COINGECKO_API_KEY`
3. Serve the files in `site/` from any static host, with the page calling the Worker's quote endpoint.

For local development, copy `.env.example` to `.env` and add your own CoinGecko API key. Never commit a real key.

## Test evidence

12 December 2026:

- ₦50,000 converted to 0.631265308 SOL at ₦79,206, 36.544365 USDC, and 19,346,700.61368 BONK, each with a green liquidity signal.
- A pasted mint address (PYTH) also returned a live quote.
- ₦5,000,000 in BONK read amber. ₦50,000,000 read red. The warning moves with payment size, as designed.
- Solana Pay link and QR code verified.

13 December 2026, live end to end:

- SOL and BONK quotes returned through the live Worker with pool reserve figures shown.
- Seven pricing currencies went live the same evening. Live SOL prices verified in NGN, USD, GBP, EUR, KES, ZAR and GHS, and BONK priced in Kenyan shillings.

Prices move. These figures are a dated test record, not a promise of a live rate.

## Attribution

Price and liquidity data by CoinGecko. Built with the CoinGecko API for the Long Tail hackathon.
