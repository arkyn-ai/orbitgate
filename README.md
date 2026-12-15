# OrbitGate

**Pay-per-call APIs, settled in XLM.** OrbitGate puts a price on an HTTP
endpoint: unpaid requests get an HTTP `402` challenge, the client (a person
or an AI agent with a Stellar wallet) pays on Stellar, and the server unlocks
the response only after verifying that exact payment on Horizon.

Built for **Stellar Hacks: Full Orbit**. It picks up the "agents got wallets"
thread from Stellar's 2026 mixtape — if agents can hold XLM, APIs should be
able to charge them per call without accounts, API keys, or card rails.

## How it works

1. `GET /premium-data` with no payment headers returns `402` plus a
   challenge: `payTo`, `amountXlm`, and a one-time text `memo`
   (e.g. `og-543155cf0e6a81e9`), valid for 10 minutes.
2. The client sends that amount of XLM to `payTo` with that exact memo.
3. The client retries with headers `x-payment-tx: <tx hash>` and
   `x-payment-memo: <memo>`.
4. The server checks the transaction on Horizon: it must have succeeded,
   carry the issued memo, and contain a native XLM payment to the merchant
   of at least the quoted price (compared in stroops, never floats).
5. On success the data is served and both the memo and the tx hash are
   marked spent — replaying the same payment returns `409`.

Honest scope note: this is x402-*inspired*, not an implementation of the
x402 protocol spec. The challenge format is intentionally tiny so the whole
loop fits in two readable files. What is real: the payment, the on-chain
verification, the expiry, and the replay protection.

## How to run

Requires Node.js 20+. The only dependency is the official
`@stellar/stellar-sdk` from npm.

```bash
npm install
npm run demo   # full end-to-end run on Stellar testnet
npm test       # unit tests for the payment verifier
```

`npm run demo` needs no account and no funds: it generates two throwaway
testnet keypairs in memory, funds them via Friendbot, starts the gate,
walks through 402 → pay → 200 → replay-409, and prints the transaction
hash. Secrets never touch disk and are discarded at exit.

To run the gate as a standalone server against your own testnet account:

```bash
MERCHANT_ADDRESS=G... PRICE_XLM=1 npm start
curl -i http://localhost:8787/premium-data
```

Environment variables: `MERCHANT_ADDRESS` (required), `PRICE_XLM`
(default `1`), `PORT` (default `8787`), `HORIZON_URL` (default Stellar
testnet Horizon). No secrets are read or needed by the server — it only
*receives* and *verifies* payments.

## Proof it runs on Stellar (testnet)

A demo run on 15 Dec 2026 produced this payment, verifiable on Horizon /
StellarExpert:

- Tx hash: `2422ff3bb87180cfdb49796e658107d246f3f1ca49a46ecbdfc371083f96395a`
- Merchant: `GAKQMFCOPASK5F56MUPZVOHZ3MJ5GNBM6UKNZGZ6UFGV45CNZJX7U3PT`
- Payer: `GC5PMD7GA5ZJ5GCUDZSRCCD73OAN4T2GKR7I5TDLG24NHWAOCJYB6UF4`
- Amount: 1 XLM, memo `og-543155cf0e6a81e9`
- Explorer: https://stellar.expert/explorer/testnet/tx/2422ff3bb87180cfdb49796e658107d246f3f1ca49a46ecbdfc371083f96395a

Re-running `npm run demo` mints fresh accounts and a fresh tx each time.

## Who it's for

- API and data providers who want per-call pricing without signup flows —
  especially selling to agents, which can't fill in a checkout form.
- Agent builders who need a reference loop for "402 → pay → retry" on
  Stellar that they can read in ten minutes.

## Layout

- `src/server.js` — the gate: challenge issuing, expiry, replay protection.
- `src/verify.js` — Horizon payment verification (memo, destination, amount).
- `src/demo.js` — self-contained testnet demo (Friendbot-funded).
- `test/verify.test.js` — verifier tests: happy path, wrong memo,
  underpayment, wrong destination, failed tx.

## What's not done yet

- In-memory challenge/spent stores (a restart forgets them; production
  would use a database).
- XLM only; stablecoin pricing (e.g. USDC) is the obvious next step.
- No rate limiting or per-payer quotas.

## License

MIT
