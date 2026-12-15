// OrbitGate server: a pay-per-call gate for one premium HTTP endpoint.
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import { verifyPayment } from "./verify.js";

export const TESTNET_HORIZON = "https://horizon-testnet.stellar.org";
const CHALLENGE_TTL_MS = 10 * 60 * 1000;

export function createGate({
  merchantAddress,
  priceXlm = "1",
  horizonUrl = TESTNET_HORIZON,
  fetchImpl = fetch,
  now = () => Date.now(),
} = {}) {
  if (!merchantAddress) throw new Error("merchantAddress is required");
  const challenges = new Map();
  const spentTx = new Set();

  function issueChallenge() {
    const memo = `og-${randomBytes(8).toString("hex")}`;
    challenges.set(memo, { expiresAt: now() + CHALLENGE_TTL_MS, spent: false });
    return memo;
  }

  async function handlePremium(req, res, send) {
    const txHash = req.headers["x-payment-tx"];
    const memo = req.headers["x-payment-memo"];
    if (!txHash || !memo) {
      const issued = issueChallenge();
      return send(402, {
        error: "payment required",
        payTo: merchantAddress,
        amountXlm: priceXlm,
        memo: issued,
        network: "stellar-testnet",
        horizon: horizonUrl,
        instructions:
          "Send amountXlm XLM to payTo with this exact text memo, then retry " +
          "with headers x-payment-tx and x-payment-memo.",
      });
    }
    const challenge = challenges.get(memo);
    if (!challenge) return send(402, { error: "unknown memo, request a fresh challenge" });
    if (challenge.spent || spentTx.has(txHash)) {
      return send(409, { error: "this payment was already spent" });
    }
    if (challenge.expiresAt < now()) {
      challenges.delete(memo);
      return send(402, { error: "challenge expired, request a fresh challenge" });
    }
    const verdict = await verifyPayment({
      horizonUrl, txHash, destination: merchantAddress, amountXlm: priceXlm, memo, fetchImpl,
    });
    if (!verdict.ok) return send(402, { error: verdict.reason });
    challenge.spent = true;
    spentTx.add(txHash);
    return send(200, {
      data: {
        headline: "OrbitGate premium payload",
        note: "One paid call, settled in XLM, verified on Horizon.",
        servedAt: new Date(now()).toISOString(),
      },
      payment: { txHash, payer: verdict.payer, amountXlm: verdict.amountXlm },
    });
  }

  const server = createServer(async (req, res) => {
    const send = (status, body) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body, null, 2));
    };
    try {
      const url = new URL(req.url, "http://localhost");
      if (req.method === "GET" && url.pathname === "/health") {
        return send(200, { ok: true, network: "stellar-testnet" });
      }
      if (req.method === "GET" && url.pathname === "/") {
        return send(200, {
          name: "OrbitGate",
          description: "Pay-per-call API gate settled in XLM on Stellar.",
          premiumEndpoint: "/premium-data",
          priceXlm,
          payTo: merchantAddress,
        });
      }
      if (req.method === "GET" && url.pathname === "/premium-data") {
        return await handlePremium(req, res, send);
      }
      return send(404, { error: "not found" });
    } catch (err) {
      return send(500, { error: String(err?.message ?? err) });
    }
  });
  return server;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  const merchantAddress = process.env.MERCHANT_ADDRESS;
  if (!merchantAddress) {
    console.error("Set MERCHANT_ADDRESS to a Stellar testnet account (G...) first. No account handy? Run `npm run demo`.");
    process.exit(1);
  }
  const port = Number(process.env.PORT ?? 8787);
  const server = createGate({
    merchantAddress,
    priceXlm: process.env.PRICE_XLM ?? "1",
    horizonUrl: process.env.HORIZON_URL ?? TESTNET_HORIZON,
  });
  server.listen(port, () => {
    console.log(`OrbitGate listening on http://localhost:${port}`);
    console.log(`Premium endpoint: GET /premium-data (pay to ${merchantAddress})`);
  });
}
