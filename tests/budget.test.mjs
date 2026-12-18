// P0-9 离线回归：真实调用 budget.mjs，全部文件操作落在临时沙箱目录，无网络。
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  budgetLimits,
  budgetSummary,
  setLimit,
  reserve,
  settle,
} from "../budget.mjs";

let sandbox;
let origCwd;
before(() => {
  origCwd = process.cwd();
  sandbox = mkdtempSync(join(tmpdir(), "p0-9-budget-"));
  process.chdir(sandbox);
});
after(() => {
  process.chdir(origCwd);
  rmSync(sandbox, { recursive: true, force: true });
});

function withTimeout(p, ms = 3000) {
  let t;
  return Promise.race([
    p,
    new Promise((_, rej) => {
      t = setTimeout(() => rej(Error("疑似死锁：超时未完成")), ms);
    }),
  ]).finally(() => clearTimeout(t));
}

function writeLedger(key, obj) {
  mkdirSync(join(sandbox, ".data", "budget"), { recursive: true });
  writeFileSync(
    join(sandbox, ".data", "budget", key + ".json"),
    typeof obj === "string" ? obj : JSON.stringify(obj)
  );
}
function writeEnv(text) {
  writeFileSync(join(sandbox, ".env"), text);
}
function rmEnv() {
  rmSync(join(sandbox, ".env"), { force: true });
}
const entry = (token, status = "pending") => ({
  token,
  seconds: 5,
  status,
  at: new Date().toISOString(),
});

test("同一任务并发预占不超硬预算上限", async () => {
  await setLimit("job-cap", 2);
  const results = await withTimeout(
    Promise.allSettled(
      Array.from({ length: 10 }, (_, i) =>
        reserve("job-cap", "tok-" + i, 5)
      )
    )
  );
  const ok = results.filter((r) => r.status === "fulfilled");
  const bad = results.filter((r) => r.status === "rejected");
  assert.equal(ok.length, 2);
  assert.equal(bad.length, 8);
  for (const r of bad) assert.match(r.reason.message, /硬预算上限/);
  const l = await budgetSummary("job-cap");
  assert.equal(l.used, 2);
  assert.equal(l.entries.length, 2);
});

test("同一 key 重复传入不死锁且只扣一次", async () => {
  const r = await withTimeout(reserve(["dup-k", "dup-k"], "dup-tok", 5));
  assert.equal(r.replay, false);
  const s = await withTimeout(
    settle(["dup-k", "dup-k"], "dup-tok", "succeeded", "id-1")
  );
  assert.equal(s.status, "succeeded");
  const l = await budgetSummary("dup-k");
  assert.equal(l.used, 1);
  assert.equal(l.entries.length, 1);
});

test("重复 key 叠加并发上限：只放行一单且不超扣", async () => {
  await setLimit("dup-cap", 1);
  const rs = await withTimeout(
    Promise.allSettled([
      reserve(["dup-cap", "dup-cap"], "d1", 5),
      reserve(["dup-cap", "dup-cap"], "d2", 5),
    ])
  );
  assert.equal(rs.filter((r) => r.status === "fulfilled").length, 1);
  const l = await budgetSummary("dup-cap");
  assert.equal(l.used, 1);
  assert.equal(l.entries.length, 1);
});

test("交叉顺序多账本并发不死锁", async () => {
  const [a, b] = await withTimeout(
    Promise.all([
      reserve(["x-a", "x-b"], "tok-ab", 5),
      reserve(["x-b", "x-a"], "tok-ba", 5),
    ])
  );
  assert.equal(a.replay, false);
  assert.equal(b.replay, false);
  assert.equal((await budgetSummary("x-a")).used, 2);
  assert.equal((await budgetSummary("x-b")).used, 2);
});

test("pending 拒绝重复创建；终态回放不重复扣费", async () => {
  await reserve("replay-k", "same-tok", 5);
  await assert.rejects(
    reserve("replay-k", "same-tok", 5),
    /结果未知/
  );
  await settle("replay-k", "same-tok", "failed");
  const r = await reserve("replay-k", "same-tok", 5);
  assert.deepEqual(r, { replay: true, status: "failed", id: undefined });
  assert.equal((await budgetSummary("replay-k")).used, 1);
});

test("失败/超时不退额度，上限仍然生效", async () => {
  await setLimit("no-refund", 1);
  await reserve("no-refund", "t1", 5);
  await settle("no-refund", "t1", "timeout");
  await assert.rejects(reserve("no-refund", "t2", 5), /硬预算上限/);
  assert.equal((await budgetSummary("no-refund")).used, 1);
});

test("上限重复设置幂等、只能收紧不能调大", async () => {
  await setLimit("tighten", 2);
  await setLimit("tighten", 2);
  await assert.rejects(setLimit("tighten", 3), /不能调大/);
  await setLimit("tighten", 1);
  assert.equal((await budgetSummary("tighten")).limit, 1);
  await assert.rejects(setLimit("tighten", 0), /上限无效/);
});

test("多账本之一达上限时整体拒绝、另一本不落账", async () => {
  await setLimit("batch-full", 1);
  await reserve(["job-ok", "batch-full"], "t-first", 5);
  await assert.rejects(
    reserve(["job-ok", "batch-full"], "t-second", 5),
    /硬预算上限/
  );
  assert.equal((await budgetSummary("job-ok")).used, 1);
  assert.equal((await budgetSummary("batch-full")).used, 1);
});

test("非法账本一律 fail closed", async () => {
  const cases = [
    ["bad-json", "{not json"],
    ["bad-neg", { limit: 5, used: -3, entries: [] }],
    ["bad-mismatch", { limit: 5, used: 0, entries: [entry("t1")] }],
    ["bad-inflated", { limit: 5, used: 9, entries: [] }],
    ["bad-nullentry", { limit: 5, used: 1, entries: [null] }],
    ["bad-limit0", { limit: 0, used: 0, entries: [] }],
    ["bad-status", { limit: 5, used: 1, entries: [entry("t1", "weird")] }],
    ["bad-notoken", { limit: 5, used: 1, entries: [{ status: "pending" }] }],
    [
      "bad-duptok",
      { limit: 5, used: 2, entries: [entry("t1"), entry("t1", "failed")] },
    ],
  ];
  for (const [key, obj] of cases) {
    writeLedger(key, obj);
    await assert.rejects(
      reserve(key, "fresh-tok", 5),
      /无法读取/,
      key + " reserve 应拒绝"
    );
    await assert.rejects(budgetSummary(key), /无法读取/, key + " summary 应拒绝");
    await assert.rejects(setLimit(key, 1), /无法读取/, key + " setLimit 应拒绝");
  }
});

test("合法账本可正常读取（校验不过度）", async () => {
  writeLedger("good-ledger", {
    limit: 3,
    used: 1,
    entries: [entry("hist-tok", "succeeded")],
  });
  const l = await budgetSummary("good-ledger");
  assert.equal(l.used, 1);
  const r = await reserve("good-ledger", "new-tok", 5);
  assert.equal(r.replay, false);
  assert.equal((await budgetSummary("good-ledger")).used, 2);
});

test("多账本之一损坏时整体拒绝、健康账本不落账", async () => {
  writeLedger("broken-batch", { limit: 5, used: -1, entries: [] });
  await assert.rejects(
    reserve(["healthy-job", "broken-batch"], "t-x", 5),
    /无法读取/
  );
  await assert.rejects(
    settle(["healthy-job", "broken-batch"], "t-x", "failed"),
    /无法读取|缺少该次预占/
  );
  assert.equal((await budgetSummary("healthy-job")).used, 0);
});

test("上限收紧到已用量以下：账本仍可读且拒绝新预占", async () => {
  await setLimit("over-used", 2);
  await reserve("over-used", "o1", 5);
  await reserve("over-used", "o2", 5);
  await setLimit("over-used", 1);
  const l = await budgetSummary("over-used");
  assert.equal(l.used, 2);
  assert.equal(l.limit, 1);
  await assert.rejects(reserve("over-used", "o3", 5), /硬预算上限/);
});

test("配置重复设置直接报错，不静默取最后值", () => {
  try {
    writeEnv("MUSE_JOB_MAX_CREATES=1\nMUSE_JOB_MAX_CREATES=200\n");
    assert.throws(() => budgetLimits(), /重复/);
    writeEnv("export MUSE_BATCH_MAX_CREATES=2\nMUSE_BATCH_MAX_CREATES=3\n");
    assert.throws(() => budgetLimits(), /重复/);
    writeEnv("MUSE_JOB_MAX_CREATES =1\nMUSE_JOB_MAX_CREATES=2\n");
    assert.throws(() => budgetLimits(), /重复/);
    writeEnv("# MUSE_JOB_MAX_CREATES=9\nMUSE_JOB_MAX_CREATES=1\n");
    assert.deepEqual(budgetLimits(), { perJob: 1, perBatch: undefined });
  } finally {
    rmEnv();
  }
});

test("配置合法解析与非法值拒绝", () => {
  try {
    writeEnv("MUSE_JOB_MAX_CREATES=2\nMUSE_BATCH_MAX_CREATES=10\n");
    assert.deepEqual(budgetLimits(), { perJob: 2, perBatch: 10 });
    writeEnv("MUSE_JOB_MAX_CREATES=0\n");
    assert.throws(() => budgetLimits(), /无效/);
    writeEnv("MUSE_JOB_MAX_CREATES=abc\n");
    assert.throws(() => budgetLimits(), /无效/);
    rmEnv();
    assert.deepEqual(budgetLimits(), { perJob: undefined, perBatch: undefined });
  } finally {
    rmEnv();
  }
});