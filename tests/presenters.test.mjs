import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { hostSample, presenter, hostBrief, example } from "../public/alien.mjs";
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
