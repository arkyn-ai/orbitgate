import { test } from "node:test";
import assert from "node:assert/strict";
import { toStroops, verifyPayment } from "../src/verify.js";

const MERCHANT = "G" + "A".repeat(55);
const PAYER = "G" + "B".repeat(55);
const HASH = "a".repeat(64);

function fakeHorizon({ tx, ops }) {
  return async (url) => {
    const body = url.endsWith("/operations?limit=100")
      ? { _embedded: { records: ops } }
      : tx;
    return { ok: body !== null, json: async () => body };
  };
}

const goodTx = { successful: true, memo_type: "text", memo: "og-1234" };
const goodOp = {
  type: "payment",
  from: PAYER,
  to: MERCHANT,
  asset_type: "native",
  amount: "1.0000000",
};

const base = {
  horizonUrl: "https://horizon-testnet.stellar.org",
  txHash: HASH,
  destination: MERCHANT,
  amountXlm: "1",
  memo: "og-1234",
};

test("toStroops parses decimal XLM exactly", () => {
  assert.equal(toStroops("1"), 10_000_000n);
  assert.equal(toStroops("0.5"), 5_000_000n);
  assert.equal(toStroops("1.2500000"), 12_500_000n);
  assert.equal(toStroops("0.0000001"), 1n);
  assert.throws(() => toStroops("1.00000001"));
  assert.throws(() => toStroops("-1"));
});

test("accepts a successful, correctly-memoed, full payment", async () => {
  const verdict = await verifyPayment({
    ...base,
    fetchImpl: fakeHorizon({ tx: goodTx, ops: [goodOp] }),
  });
  assert.deepEqual(verdict, { ok: true, payer: PAYER, amountXlm: "1.0000000" });
});

test("rejects a payment carrying someone else's memo", async () => {
  const verdict = await verifyPayment({
    ...base,
    fetchImpl: fakeHorizon({
      tx: { ...goodTx, memo: "og-other" },
      ops: [goodOp],
    }),
  });
  assert.equal(verdict.ok, false);
  assert.match(verdict.reason, /memo/);
});

test("rejects an underpayment", async () => {
  const verdict = await verifyPayment({
    ...base,
    fetchImpl: fakeHorizon({
      tx: goodTx,
      ops: [{ ...goodOp, amount: "0.9999999" }],
    }),
  });
  assert.equal(verdict.ok, false);
  assert.match(verdict.reason, /underpaid/);
});

test("rejects payment to a different destination", async () => {
  const verdict = await verifyPayment({
    ...base,
    fetchImpl: fakeHorizon({
      tx: goodTx,
      ops: [{ ...goodOp, to: PAYER }],
    }),
  });
  assert.equal(verdict.ok, false);
});

test("rejects a failed transaction and a malformed hash", async () => {
  const failed = await verifyPayment({
    ...base,
    fetchImpl: fakeHorizon({
      tx: { ...goodTx, successful: false },
      ops: [goodOp],
    }),
  });
  assert.equal(failed.ok, false);
  const malformed = await verifyPayment({ ...base, txHash: "nope" });
  assert.equal(malformed.ok, false);
});
