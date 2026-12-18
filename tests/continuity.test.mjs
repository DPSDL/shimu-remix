import { test } from "node:test";
import assert from "node:assert/strict";
import {
  linkShots,
  chains,
  groupAction,
  checkWarnings,
  clipTime,
} from "../continuity.mjs";
import { animate } from "../match.mjs";
import { matchNotes } from "../public/reports.mjs";
function sample() {
  const shots = [60, 60, 60, 30].map((frames, i) => ({
    frames,
    anchor: i + ".jpg",
    token: "task" + i,
  }));
  const plan = {
    shots: shots.map((_, i) => ({
      link: i ? "continue" : "scene",
      scene: 1,
      setting: "客厅" + i,
      cast: "同一模特",
      startPose: "抬手",
      endPose: "放下",
      product: 1,
      action: "转身" + i,
      line: "",
    })),
  };
  const j = { shots, plan, ratio: 0.6, brief: "上衣" };
  linkShots(j);
  return j;
}
test("连续短镜共用片段，保留原切点和同一背景，场景、人物或机位变化切断依赖", () => {
  const j = sample();
  assert.equal(j.shots[3].flow.setting, "客厅0");
  const [a, b] = chains(j.shots)[0];
  assert.deepEqual([a.frames, b.frames], [120, 90]);
  assert.match(groupAction(j, a), /转身0.*\n.*转身1/);
  j.plan.shots[1].link = "cut";
  j.plan.shots[2].cast = "配角";
  j.plan.shots[3].scene = 2;
  linkShots(j);
  assert.equal(chains(j.shots).length, 4);
  assert.equal(j.shots[3].flow.link, "scene");
});
test("连续组从上一段实际裁切点继承尾帧，恢复不重复请求", async () => {
  const j = sample(),
    calls = [],
    ff = [];
  const h = {
    run: async (bin, args) => ff.push(args),
    media: (id) => id,
    input: (id) => ["-i", id],
  };
  const send = async (t) => {
    calls.push(t.image);
    return {
      status: "succeeded",
      clip: { id: calls.length + ".mp4", duration: 5 },
    };
  };
  await animate(j, h, send, async () => {});
  await animate(j, h, send, async () => {});
  assert.equal(calls.length, 2);
  assert.equal(calls[0], "0.jpg");
  assert.equal(calls[1], ff[0].at(-1));
  assert.ok(ff[0].includes("1.mp4"));
  assert.equal(ff[0][3], String(clipTime(j.shots[1], true)));
  assert.equal(j.shots[1].clip.offset, 60);
  assert.equal(matchNotes(j).shots[1].range, "2.500,5.000");
  assert.equal(j.shots[3].clip.id, "2.mp4");
});
test("动作前段失败停止后续，独立切镜仍可完成", async () => {
  const j = sample(),
    calls = [];
  j.shots[3].flow.link = "cut";
  await animate(
    j,
    {},
    async (t) => {
      calls.push(t.image);
      return t.image === "0.jpg"
        ? { status: "failed" }
        : { status: "succeeded", clip: { id: "ok", duration: 5 } };
    },
    async () => {},
  );
  assert.deepEqual(calls.sort(), ["0.jpg", "3.jpg"]);
  assert.equal(j.shots[2].clip, undefined);
  assert.equal(j.shots[3].clip.id, "ok");
});
test("质检异常和越界镜号不能当作通过", () => {
  assert.throws(() => checkWarnings(undefined, 4));
  assert.throws(() => checkWarnings([{ index: 5, reason: "人物变化" }], 4));
  assert.deepEqual(checkWarnings([], 4), []);
  const j = sample();
  j.review = { warnings: checkWarnings([{ index: 2, reason: "手势跳变" }], 4) };
  assert.equal(matchNotes(j).shots[1].warning, "手势跳变");
});
test("证据分级：confirmed/unverified合法，非法kind拒绝，老记录无kind仍合法", () => {
  const ok = [
    { index: 1, reason: "商品换成旧包装", kind: "confirmed" },
    { index: 2, reason: "画面模糊需人工确认", kind: "unverified" },
    { index: 3, reason: "老记录差异" },
  ];
  assert.deepEqual(checkWarnings(ok, 4), ok);
  assert.throws(() =>
    checkWarnings([{ index: 1, reason: "差异", kind: "maybe" }], 4),
  );
  assert.throws(() =>
    checkWarnings([{ index: 1, reason: "差异", kind: null }], 4),
  );
});
import { timeline } from "../match.mjs";
import { makePayload } from "../muse.mjs";
async function runRef(duration, cuts = []) {
  const j = sample();
  j.videoModel = "muse-video-2.0";
  j.shots = timeline(duration, cuts).map((s, i) => ({
    ...s,
    token: String(i),
    anchor: i + ".jpg",
  }));
  j.plan.shots = j.shots.map((s, i) => ({
    ...j.plan.shots[1],
    action: "动作" + i,
  }));
  linkShots(j);
  const calls = [],
    ff = [];
  const send = async (t) => {
    const p = makePayload(t, "image");
    calls.push(p);
    return {
      status: "succeeded",
      clip: { id: calls.length + ".mp4", duration: p.duration },
    };
  };
  const h = {
    run: async (_, a) => ff.push(a),
    media: (x) => x,
    input: (x) => ["-i", x],
  };
  for (let i = 0; i < 2; i++) await animate(j, h, send, async () => {});
  return { j, calls, ff };
}
test("原片连续30秒只提交一次2.0，保留采样动作和时间", async () => {
  const { calls, j } = await runRef(30);
  assert.deepEqual(
    calls.map((c) => c.duration),
    [30],
  );
  assert.equal(calls[0].model, "muse-video-2.0");
  assert.match(calls[0].prompt, /25.00–30.00秒.*动作5/);
  assert.equal(j.shots.at(-1).clip.offset, 750);
});
test("按原切点分段，60秒连续动作继承尾帧", async () => {
  const { calls, ff } = await runRef(60);
  assert.deepEqual(
    calls.map((c) => c.duration),
    [30, 30],
  );
  assert.equal(ff.length, 1);
  const r = await runRef(19.4, [11]);
  assert.deepEqual(
    r.calls.map((c) => c.duration),
    [11, 9],
  );
  assert.equal(r.ff.length, 0);
  assert.equal(
    r.j.shots.reduce((n, s) => n + s.frames, 0),
    582,
  );
});
test("申请长段但网关只回5秒时保留结果并暂停，避免慢放和重复提交",async()=>{
 const j=sample();j.videoModel="muse-video-2.0";let calls=0;
 const send=async()=>{calls++;return {status:"succeeded",clip:{id:"short.mp4",duration:5}}};
 for(let i=0;i<2;i++)await assert.rejects(animate(j,{},send,async()=>{}),/返回.*时长不足/);
 assert.equal(calls,1);assert.equal(j.shots[0].shortClip.id,"short.mp4");assert.ok(!j.shots[0].clip);
});
test("衔接校验点名镜号与字段，空白无损清理，超限与空值不猜测补全", () => {
  const j = sample();
  j.plan.shots[1].cast = "  同一模特  ";
  linkShots(j);
  assert.equal(j.plan.shots[1].cast, "同一模特");
  j.plan.shots[2].startPose = "长".repeat(181);
  assert.throws(() => linkShots(j), /镜3.*startPose超180字/);
  j.plan.shots[2].startPose = "抬手";
  j.plan.shots[3].setting = "   ";
  assert.throws(() => linkShots(j), /镜4.*setting为空/);
  j.plan.shots[3].setting = "客厅";
  j.plan.shots[0].link = "jump";
  assert.throws(() => linkShots(j), /镜1.*link/);
});
