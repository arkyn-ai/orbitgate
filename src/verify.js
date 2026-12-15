// Payment verification against a Stellar Horizon instance.
//
// A payment counts only if ALL of these hold for the submitted tx hash:
//   1. the transaction succeeded on-chain,
//   2. its text memo equals the challenge memo the server issued,
//   3. one of its operations is a native XLM payment to the merchant,
//   4. that payment is at least the quoted price (compared in stroops).

/** Parse a decimal XLM string ("1", "0.5", "1.2500000") into stroops (BigInt). */
export function toStroops(amount) {
  const text = String(amount).trim();
  const match = /^(\d+)(?:\.(\d{1,7}))?$/.exec(text);
  if (!match) throw new Error(`invalid XLM amount: ${amount}`);
  const whole = BigInt(match[1]) * 10_000_000n;
  const frac = BigInt((match[2] ?? "").padEnd(7, "0"));
  return whole + frac;
}

async function getJson(fetchImpl, url) {
  const res = await fetchImpl(url, { headers: { accept: "application/json" } });
  if (!res.ok) return null;
  return res.json();
}

export async function verifyPayment({
  horizonUrl,
  txHash,
  destination,
  amountXlm,
  memo,
  fetchImpl = fetch,
}) {
  if (!/^[0-9a-fA-F]{64}$/.test(txHash ?? "")) {
    return { ok: false, reason: "tx hash must be 64 hex characters" };
  }
  const base = horizonUrl.replace(/\/$/, "");
  const tx = await getJson(fetchImpl, `${base}/transactions/${txHash}`);
  if (!tx) return { ok: false, reason: "transaction not found on Horizon" };
  if (!tx.successful) return { ok: false, reason: "transaction did not succeed" };
  if (tx.memo_type !== "text" || tx.memo !== memo) {
    return { ok: false, reason: "memo does not match the issued challenge" };
  }
  const ops = await getJson(fetchImpl, `${base}/transactions/${txHash}/operations?limit=100`);
  const records = ops?._embedded?.records ?? [];
  const required = toStroops(amountXlm);
  for (const op of records) {
    if (op.type !== "payment") continue;
    if (op.to !== destination) continue;
    if (op.asset_type !== "native") continue;
    if (toStroops(op.amount) >= required) {
      return { ok: true, payer: op.from, amountXlm: op.amount };
    }
    return { ok: false, reason: `underpaid: got ${op.amount} XLM, price is ${amountXlm} XLM` };
  }
  return { ok: false, reason: "no native XLM payment to the merchant in this tx" };
}
