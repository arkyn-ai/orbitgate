// End-to-end demo on Stellar TESTNET. No real funds, no secrets on disk.
import {
  Asset, Horizon, Keypair, Memo, Networks, Operation, TransactionBuilder,
} from "@stellar/stellar-sdk";
import { createGate, TESTNET_HORIZON } from "./server.js";

const PRICE_XLM = "1";

async function fundWithFriendbot(publicKey) {
  const res = await fetch(`https://friendbot.stellar.org/?addr=${encodeURIComponent(publicKey)}`);
  if (!res.ok) throw new Error(`Friendbot failed for ${publicKey}: HTTP ${res.status}`);
}

async function withRetry(label, fn, attempts = 4) {
  let lastErr;
  for (let i = 1; i <= attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const detail = err?.response?.data?.extras?.result_codes ?? err?.cause?.code ?? err?.message;
      console.log(`   ${label} attempt ${i} failed (${JSON.stringify(detail)}), retrying...`);
      await new Promise((r) => setTimeout(r, 3000 * i));
    }
  }
  throw lastErr;
}

async function pay({ payer, destination, amountXlm, memo }) {
  const horizon = new Horizon.Server(TESTNET_HORIZON);
  const account = await withRetry("loadAccount", () => horizon.loadAccount(payer.publicKey()));
  const tx = new TransactionBuilder(account, {
    fee: "100",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(Operation.payment({ destination, asset: Asset.native(), amount: amountXlm }))
    .addMemo(Memo.text(memo))
    .setTimeout(120)
    .build();
  tx.sign(payer);
  const result = await withRetry("submitTransaction", () => horizon.submitTransaction(tx));
  return result.hash;
}

async function main() {
  const merchant = Keypair.random();
  const payer = Keypair.random();
  console.log("merchant (testnet):", merchant.publicKey());
  console.log("payer    (testnet):", payer.publicKey());
  console.log("funding both accounts via Friendbot...");
  await fundWithFriendbot(merchant.publicKey());
  await fundWithFriendbot(payer.publicKey());
  const server = createGate({ merchantAddress: merchant.publicKey(), priceXlm: PRICE_XLM });
  await new Promise((resolve) => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const challengeRes = await fetch(`${base}/premium-data`);
    const challenge = await challengeRes.json();
    console.log(`\n1) unpaid request -> HTTP ${challengeRes.status}`);
    console.log("   challenge:", JSON.stringify(challenge));
    if (challengeRes.status !== 402) throw new Error("expected a 402 challenge");
    const txHash = await pay({
      payer, destination: challenge.payTo, amountXlm: challenge.amountXlm, memo: challenge.memo,
    });
    console.log(`\n2) paid ${challenge.amountXlm} XLM on testnet`);
    console.log("   tx hash:", txHash);
    console.log("   explorer:", `https://stellar.expert/explorer/testnet/tx/${txHash}`);
    const paidRes = await fetch(`${base}/premium-data`, {
      headers: { "x-payment-tx": txHash, "x-payment-memo": challenge.memo },
    });
    const paidBody = await paidRes.json();
    console.log(`\n3) paid request -> HTTP ${paidRes.status}`);
    console.log("   body:", JSON.stringify(paidBody));
    if (paidRes.status !== 200) throw new Error("paid request was not served");
    const replayRes = await fetch(`${base}/premium-data`, {
      headers: { "x-payment-tx": txHash, "x-payment-memo": challenge.memo },
    });
    console.log(`\n4) replayed payment -> HTTP ${replayRes.status} (expected 409)`);
    if (replayRes.status !== 409) throw new Error("replay was not rejected");
    console.log("\nPASS: 402 challenge, on-chain payment, verified unlock, replay blocked.");
    console.log(JSON.stringify({
      network: "stellar-testnet",
      merchant: merchant.publicKey(),
      payer: payer.publicKey(),
      amountXlm: challenge.amountXlm,
      memo: challenge.memo,
      txHash,
    }, null, 2));
  } finally {
    server.close();
  }
}

main().catch((err) => {
  console.error("\nDEMO FAILED:", err?.message ?? err);
  process.exit(1);
});
