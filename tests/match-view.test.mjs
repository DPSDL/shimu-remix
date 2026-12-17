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
  assert.match(stageInfo({ ...base, state: "review" }).title, /核对|确认/);
  assert.match(stageInfo({ ...base, pause: true }).title, /暂停/);
});
