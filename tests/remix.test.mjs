import test from "node:test";
import assert from "node:assert/strict";
import { remix } from "../public/remix.mjs";
import { view } from "../public/model.mjs";
const ref = { cuts: [0, 1.5, 4], duration: 7, name: "sample.mp4" };
const goods = [{ id: "image1" }, { id: "image2" }];
test("按参考视频的时间点编排，保留原图顺序和商品事实", () => {
  const p = remix(ref, goods, "背包", "独立钥匙袋，蓝色");
  assert.deepEqual(
    p.shots.map((s) => s.seconds),
    [1.5, 2.5, 3],
  );
  assert.deepEqual(
    p.shots.map((s) => s.line),
    ["背包", "独立钥匙袋", "蓝色"],
  );
  assert.deepEqual(
    view(p, "A").map((s) => s.clip.id),
    ["image1", "image2", "image1"],
  );
  assert.ok(p.shots.every((s) => !s.approved));
});
test("单镜头按时长等分，保留原检测记录，不编造卖点", () => {
  const p = remix({ ...ref, cuts: [0], duration: 9 }, goods, "", "");
  assert.deepEqual(p.ref.cuts, [0]);
  assert.equal(
    p.shots.reduce((t, s) => t + s.seconds, 0),
    9,
  );
  assert.ok(p.shots.every((s) => !s.line));
});
test("拒绝缺少商品图和超量图片", () => {
  for (const images of [[], Array(9).fill(goods[0])])
    assert.throws(() => remix(ref, images, "", ""));
});
