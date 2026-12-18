import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";

// Request-level regressions for the targeted swap correction gate: duplicate
// indexes, tampered passing shots, incomplete fields and target deletion must
// all be rejected before any shot is overwritten. fetch is always stubbed.
async function env(t) {
  const dir = await mkdtemp(tmpdir() + "/shimu-swapfix-");
  const cwd = process.cwd(),
    old = global.fetch;
  t.after(async () => {
    process.chdir(cwd);
    global.fetch = old;
    await rm(dir, { recursive: true, force: true });
  });
  process.chdir(dir);
  await writeFile(".env", "OPENAI_API_KEY=test\nSHIMU_MODEL=gpt-test\n");
  const { adapt } = await import("../ai.mjs");
  return { adapt };
}
const resp = (obj) =>
  Response.json({
    status: "completed",
    output: [{ content: [{ type: "output_text", text: JSON.stringify(obj) }] }],
  });
const ok = { status: "yes", basis: "瓶装水可静置" };
const baseShot = (i, over = {}) => ({
  index: i, source: "原片", title: "镜头" + i,
  action: "手持矿泉水展示", line: "", product: 1, scene: 1, link: "cut",
  cast: "老板", setting: "办公室", startPose: "手持矿泉水", endPose: "放下矿泉水",
  swap: { from: "咖啡", to: "矿泉水", crossCategory: true }, compat: ok, ...over,
});
const badShot = (i) => baseShot(i, { action: "端起咖啡喝", startPose: "手持咖啡" });
const planOf = (shots) => ({
  summary: "测试",
  intent: { roles: ["product"], lead: 0, target: "换成矿泉水", style: "precise", music: false },
  shots,
});
const data = {
  model: "gpt-test", video: "v", photos: ["p.jpg"], segments: [3, 3, 3],
  brief: "矿泉水", cast: "auto", continuity: true,
};
const frame = async () => "img";
const keys = ["k1", "k2", "k3"];
// bad = [1, 3]; shot 2 already passes and must never be touched.
const stub = (fixShots) => {
  let n = 0;
  global.fetch = async () =>
    resp(++n === 1 ? planOf([badShot(1), baseShot(2), badShot(3)]) : { shots: fixShots });
  return () => n;
};
test("纠错响应重复镜号被拒绝：覆盖校验不再被去重绕过", async (t) => {
  const { adapt } = await env(t);
  stub([baseShot(1), baseShot(3), baseShot(3, { action: "第二条重复镜" })]);
  await assert.rejects(adapt(data, frame, keys), /未覆盖全部问题镜/);
});
test("纠错夹带已通过镜被拒绝：数量不符或顶替问题镜均不放行", async (t) => {
  const { adapt } = await env(t);
  stub([baseShot(1), baseShot(2, { action: "篡改已通过镜" }), baseShot(3)]);
  await assert.rejects(adapt(data, frame, keys), /未覆盖全部问题镜/);
  stub([baseShot(1), baseShot(2, { action: "篡改已通过镜" })]);
  await assert.rejects(adapt(data, frame, keys), /未覆盖全部问题镜/);
});
test("纠错缺字段被拒绝：swap/compat/姿态缺失不得写成undefined", async (t) => {
  const { adapt } = await env(t);
  stub([{ index: 1, action: "手持矿泉水", startPose: "持矿泉水", endPose: "矿泉水在桌" }, baseShot(3)]);
  await assert.rejects(adapt(data, frame, keys), /不完整或擅自更换目标物（镜1）/);
  stub([baseShot(1, { compat: { status: "maybe", basis: "" } }), baseShot(3)]);
  await assert.rejects(adapt(data, frame, keys), /不完整或擅自更换目标物/);
  stub([baseShot(1, { startPose: "  " }), baseShot(3)]);
  await assert.rejects(adapt(data, frame, keys), /不完整或擅自更换目标物/);
});
test("纠错不得删掉或更换既定目标物规避检查", async (t) => {
  const { adapt } = await env(t);
  // 删除目标：to 置空
  stub([baseShot(1, { swap: { from: "", to: "", crossCategory: false } }), baseShot(3)]);
  await assert.rejects(adapt(data, frame, keys), /不完整或擅自更换目标物（镜1）/);
  // 偷换目标：改成别的商品名
  stub([baseShot(1, { action: "手持咖啡杯", startPose: "手持咖啡杯",
    swap: { from: "", to: "咖啡杯", crossCategory: false } }), baseShot(3)]);
  await assert.rejects(adapt(data, frame, keys), /不完整或擅自更换目标物（镜1）/);
});
test("合法纠错通过：只改问题镜，已通过镜逐字保留，目标物不变", async (t) => {
  const { adapt } = await env(t);
  const count = stub([baseShot(1), baseShot(3)]);
  const p = await adapt(data, frame, keys);
  assert.equal(count(), 2);
  assert.equal(p.shots[0].action, "手持矿泉水展示");
  assert.equal(p.shots[1].action, "手持矿泉水展示");
  assert.deepEqual(p.shots[1].swap, { from: "咖啡", to: "矿泉水", crossCategory: true });
  assert.deepEqual(p.swapUnknown, []);
});