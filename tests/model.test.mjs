import test from "node:test";
import assert from "node:assert/strict";
import {
  view,
  variants,
  project,
  split,
  merge,
  issues,
  edit,
  srt,
  applyScript,
} from "../public/model.mjs";
test("单版编辑不影响其他版本，同步后锁定被尊重", () => {
  const p = project();
  edit(p, "B", 1, { title: "新片" });
  assert.notEqual(view(p, "A")[1].title, "新片");
  edit(p, "B", 1, {}, true);
  for (const k of variants) assert.equal(view(p, k)[1].title, "新片");
  edit(p, "C", 1, { locked: true });
  assert.throws(() => edit(p, "B", 1, { title: "覆盖" }, true));
});
test("拆分和合并保留分支与原片时间码", () => {
  let p = project();
  edit(p, "B", 3, { title: "新收尾" });
  split(p, 1, 7);
  assert.equal(view(p, "B")[4].title, "新收尾");
  assert.equal(p.shots[2].start, 7);
  merge(p, 1);
  assert.equal(p.shots[1].end, 10);
  assert.equal(view(p, "B")[3].title, "新收尾");
  assert.throws(() => split(p, 0, 6));
});
test("剧本校验和锁定", () => {
  let p = project();
  edit(p, "A", 0, { locked: true });
  let data = p.shots.map(() => ({ title: "改写", action: "测试", line: "" }));
  assert.throws(() => applyScript(p, "A", "[]"));
  applyScript(p, "A", JSON.stringify(data));
  assert.notEqual(view(p, "A")[0].title, "改写");
  assert.equal(view(p, "A")[1].title, "改写");
  assert.notEqual(view(p, "B")[1].title, "改写");
});
test("字幕跳过空白并保留时间", () => {
  assert.match(srt(view(project(), "A")), /3\n00:00:16,000 --> 00:00:20,000/);
});
test("商品证据、静态图与音频时长", () => {
  let s = { ...project().shots[0], approved: true, clip: { duration: 0 } };
  assert.deepEqual(issues(s, true), []);
  assert.equal(issues(s, false).length, 1);
  assert.ok(
    issues({ ...s, voice: { duration: 6 } }, true).includes("配音超时"),
  );
});
test("上传参考片不携带示例商品或新片媒体", () => {
  let p = project({ cuts: [0, 2], name: "test", duration: 3 });
  assert.equal(p.brief, "");
  assert.equal(view(p, "A")[1].seconds, 1);
  assert.equal(view(p, "C")[0].clip, null);
});
