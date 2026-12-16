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
