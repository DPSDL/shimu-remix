import test from "node:test";
import assert from "node:assert/strict";
import { taskTitle, stageInfo, shotStatus } from "../public/matchview.mjs";
const base = {
  name: "f722cac5a3217680b59e4c930d5fe4ee_raw",
  ratio: 0.56,
  duration: 51.036,
  state: "planning",
  shots: Array.from({ length: 11 }, () => ({ strip: "a.jpg" })),
};
test("素材哈希降级为可读标题，人工命名保留", () => {
  assert.equal(taskTitle(base), "竖屏复刻 · 51 秒");
  assert.equal(taskTitle({ ...base, name: "走进春天" }), "走进春天");
  assert.ok(
    !taskTitle({ ...base, name: "2 · " + base.name }).includes("f722ca"),
  );
});
test("参考帧、剧本、分镜和成片分开计数", () => {
  const a = stageInfo(base);
  assert.equal(a.frames, 11);
  assert.equal(a.boards, 0);
  assert.equal(a.clips, 0);
  assert.equal(a.step, 0);
  assert.equal(shotStatus(base, 0), "已抽帧");
  assert.equal(stageInfo({ ...base, plan: {} }).step, 1);
  const done = {
    ...base,
    state: "done",
    shots: base.shots.map((s) => ({ ...s, anchor: "b", clip: { id: "c" } })),
  };
  assert.equal(stageInfo(done).step, 4);
  assert.equal(stageInfo(done).clips, 11);
});
test("暂停与待确认状态不能显示为正常生成", () => {
  assert.match(stageInfo({ ...base, state: "paused" }).title, /暂停/);
  assert.match(stageInfo({ ...base, state: "review" }).title, /复审未通过/);
  assert.match(stageInfo({ ...base, pause: true }).title, /暂停/);
});
test("审片看不清与确认错配分开提示，老记录保持原提示", () => {
  const unclear = {
    ...base,
    state: "review",
    review: { warnings: [{ index: 1, reason: "看不清", kind: "unverified" }] },
  };
  assert.match(stageInfo(unclear).title, /需人工确认/);
  assert.doesNotMatch(stageInfo(unclear).title, /复审未通过/);
  const mixed = {
    ...base,
    state: "review",
    review: {
      warnings: [
        { index: 1, reason: "看不清", kind: "unverified" },
        { index: 2, reason: "错配", kind: "confirmed" },
      ],
    },
  };
  assert.match(stageInfo(mixed).title, /复审未通过/);
  const legacy = {
    ...base,
    state: "review",
    review: { warnings: [{ index: 1, reason: "老记录差异" }] },
  };
  assert.match(stageInfo(legacy).title, /复审未通过/);
});
