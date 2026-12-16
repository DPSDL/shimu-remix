import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import {
  shotSources,
  hostSample,
  presenter,
  hostBrief,
  example,
} from "../public/alien.mjs";
import { markdown, review } from "../public/outline.mjs";
import { cafe } from "../public/cafe.mjs";
import episode from "../public/episode.mjs";
for (const [key, name, other] of [
  ["yabao", "芽宝", "歪歪"],
  ["waiwai", "歪歪", "芽宝"],
]) {
  test(name + "与阿禾单独搭档，耳机和杯垫稿、导出与提示词一致", () => {
    const p = presenter(key);
    assert.ok(existsSync("public" + p.image));
    assert.deepEqual(p.cast, Array(4).fill(["阿禾", name]).flat());
    for (const template of [cafe, { spec: example, scripts: episode }]) {
      const b = hostSample(template, key);
      const text = JSON.stringify(b) + markdown(b) + hostBrief(key);
      assert.ok(markdown(b).includes(name + "　"));
      assert.ok(
        !text.includes(other) &&
          !text.includes("咕探") &&
          !text.includes("黄夹克"),
      );
      assert.ok(
        hostBrief(key).includes("阿禾听讲") ||
          hostBrief(key).includes("听讲、追问"),
      );
      for (const script of b.scripts)
        assert.deepEqual(
          review(script, 30, b.spec.claims, b.spec.ban, "alien", key),
          [],
        );
    }
  });
}
test("旧稿及未知输入保留旧素材，不插入任意文件名", () => {
  assert.equal(presenter().cast[1], "咕探");
  assert.equal(presenter("../../foo").image, "/cafe.png");
  assert.match(markdown(cafe), /咕探/);
});

test("自有商品不混入导演版耳机，第三镜与真人同框，旧版保留原映射", () => {
  for (const key of ["yabao", "waiwai"]) {
    assert.deepEqual(shotSources(key, false), [
      0,
      1,
      2,
      1,
      0,
      null,
      null,
      null,
    ]);
    assert.deepEqual(shotSources(key, true), [0, 1, 2, 3, 4, 5, 6, 7]);
  }
  assert.deepEqual(shotSources(undefined, false), [
    0,
    1,
    0,
    1,
    4,
    null,
    null,
    null,
  ]);
});

test("两位讲解员的台词与动作有区分，保持八镜节奏", () => {
  const [a, b] = ["yabao", "waiwai"].map((k) => hostSample(cafe, k).scripts[0]);
  for (const i of [1, 3, 5, 7])
    assert.notEqual(a.shots[i].line, b.shots[i].line);
  assert.match(a.shots[1].action, /叶尖/);
  assert.match(b.shots[1].action, /另一只眼/);
});

test("歪歪样稿先试戴再解释，旧草稿仍按原顺序", () => {
  const script = hostSample(cafe, "waiwai").scripts[0];
  assert.match(script.shots[0].action, /戴着奶油白耳机/);
  assert.deepEqual(
    shotSources("waiwai", true, script.productFirst),
    [6, 1, 2, 3, 4, 5, 0, 7],
  );
  assert.equal(shotSources("waiwai", true)[0], 0);
});
