import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { animate } from "../match.mjs";

const h = { frame: async () => "pic.jpg", media: (f) => f };
const persist = async () => {};

function job(model, n = 6) {
  const shots = Array.from({ length: n }, (_, i) => ({
    token: randomUUID(),
    frames: 150,
    anchor: "anchor" + i + ".jpg",
    stage: "待处理",
    flow: {
      link: "cut",
      scene: i + 1,
      cast: "主播",
      setting: "客厅",
      start: "拿起商品",
      end: "展示商品",
    },
  }));
  const j = {
    id: randomUUID(),
    ratio: 0.5625,
    sound: "natural",
    brief: "测试商品",
    shots,
    plan: { shots: shots.map(() => ({ action: "展示商品" })) },
  };
  if (model) j.videoModel = model;
  return j;
}

function fakeSend(failToken) {
  const calls = [];
  const send = async (task) => {
    calls.push({ ...task });
    if (task.token === failToken) return { status: "failed" };
    return {
      status: "succeeded",
      clip: { id: "clip-" + task.token + ".mp4", duration: 5, audio: true },
    };
  };
  return { calls, send };
}

test("animate 给 task 透传 budgetJob:j.id", async () => {
  const j = job("muse-video-2.0", 1);
  const { calls, send } = fakeSend(null);
  await animate(j, h, send, persist);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].budgetJob, j.id);
  assert.equal(calls[0].op, "create");
  assert.equal(calls[0].videoModel, "muse-video-2.0");
  assert.equal(calls[0].seconds, 5);
  assert.ok(j.shots[0].clip);
  assert.equal(j.shots[0].stage, "完成");
});

test("muse-video-2.0 明确失败暂停未发段，保留已发结果且不重试", async () => {
  const j = job("muse-video-2.0", 6);
  const { calls, send } = fakeSend(j.shots[0].token);
  await animate(j, h, send, persist);
  // 首波三路已发：失败一路 + 成功两路；其余三段不得再创建。
  assert.equal(calls.length, 3);
  assert.deepEqual(
    new Set(calls.map((c) => c.token)),
    new Set(j.shots.slice(0, 3).map((s) => s.token)),
  );
  for (const c of calls) {
    assert.equal(c.op, "create");
    assert.equal(c.budgetJob, j.id);
  }
  assert.equal(calls.filter((c) => c.token === j.shots[0].token).length, 1);
  assert.equal(j.shots[0].failed, true);
  assert.equal(j.shots[0].stage, "生成失败");
  assert.ok(!j.shots[0].clip);
  for (const s of j.shots.slice(1, 3)) {
    assert.ok(s.clip, "已发成功结果应保留");
    assert.equal(s.stage, "完成");
  }
  for (const s of j.shots.slice(3)) {
    assert.ok(!s.clip && !s.remote && !s.failed);
    assert.equal(s.stage, "待处理");
  }
});

test("2.0 pollOnly 取回：一段失败不阻断其余已发段取回", async () => {
  const j = job("muse-video-2.0", 2);
  for (const [i, s] of j.shots.entries()) s.remote = "remote-" + i;
  const { calls, send } = fakeSend(j.shots[0].token);
  await animate(j, h, send, persist, true);
  assert.equal(calls.length, 2);
  assert.ok(calls.every((c) => c.op === "poll" && c.budgetJob === j.id));
  assert.equal(j.shots[0].failed, true);
  assert.ok(!j.shots[0].clip);
  assert.ok(j.shots[1].clip, "其余已发段结果应继续取回");
  assert.equal(j.shots[1].stage, "完成");
});

test("旧版模型明确失败后仍继续创建其余段（旧语义不变）", async () => {
  const j = job(undefined, 6);
  const { calls, send } = fakeSend(j.shots[0].token);
  await animate(j, h, send, persist);
  assert.equal(calls.length, 6);
  assert.ok(calls.every((c) => c.budgetJob === j.id && c.op === "create"));
  assert.equal(j.shots[0].failed, true);
  assert.ok(!j.shots[0].clip);
  for (const s of j.shots.slice(1)) {
    assert.ok(s.clip);
    assert.equal(s.stage, "完成");
  }
});

test("自动换物时新建请求保留商品位置与防残留约束", async () => {
  const j = job("muse-video-2.0", 1);
  j.cast = "auto";
  j.plan.shots[0].swap = { from: "香水", to: "牙膏" };
  const { calls, send } = fakeSend(null);
  await animate(j, h, send, persist);
  assert.match(calls[0].brief, /原物不得残留.*静置时不要强加抓握动作/);
});

test("摄影建议仅追加到新建请求，样例标题不进入视频指令", async () => {
  const j = job("muse-video-2.0", 1);
  j.museReference = {title: "示例场景", cue: "近景突出细节。"};
  const {calls, send} = fakeSend(null);
  await animate(j, h, send, persist);
  assert.match(calls[0].brief, /近景突出细节/);
  assert.doesNotMatch(calls[0].brief, /示例场景/);
});
