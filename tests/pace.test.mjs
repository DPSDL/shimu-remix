import test from "node:test";
import assert from "node:assert/strict";
import { fitFrames } from "../dub.mjs";
import { validateFilm } from "../film.mjs";
import { timing } from "../public/alien.mjs";
import { mint } from "../public/mint.mjs";
import {
  modes,
  summary,
  chunks,
  dialogue,
  writingGuide,
} from "../public/pace.mjs";

const shots = mint.scripts[0].shots;
test("四档口播共用字数目标，示例不统计角色与标点", () => {
  assert.equal(Object.keys(modes).length, 4);
  for (const [mode, [label, min, max]] of Object.entries(modes)) {
    const info = summary(shots, "yabao", mode);
    assert.equal(info.count, 189);
    assert.equal(info.turns, 14);
    assert.equal(info.label, label);
    assert.equal(info.rate, "6.3");
    assert.ok(writingGuide("yabao", mode).includes(min + "到" + max + "字"));
  }
  assert.throws(() => summary(shots, "yabao", "other"));
});
test("保留旧台词，支持抢答，拒绝串角色和空台词", () => {
  assert.equal(dialogue("怎么办？", 0, "yabao")[0].speaker, "阿禾");
  assert.deepEqual(
    dialogue("芽宝：看！|阿禾：好。", 1, "yabao").map((t) => t.text),
    ["看！", "好。"],
  );
  for (const s of ["歪歪：看", "阿禾：？", "芽宝：看 阿禾：好", "看|好"])
    assert.throws(() => dialogue(s, 1, "yabao"));
});
test("字幕换人分段且不丢字，验证图层数量", () => {
  const { parts } = summary(shots, "yabao", "dense");
  const input = {
    product: "样品",
    host: "yabao",
    pace: "dense",
    shots: shots.map((s, i) => ({
      ...s,
      seconds: timing[i],
      image: "a".repeat(36) + ".jpg",
      layers: parts[i].flatMap((t) => {
        const arr = chunks(t.text);
        assert.equal(arr.join(""), t.text);
        assert.ok(arr.every((c) => !/^\p{P}/u.test(c)));
        return arr.map(() => "data:image/png;base64,AAAA");
      }),
    })),
  };
  validateFilm(input);
  input.shots[0].layers.pop();
  assert.throws(() => validateFilm(input), /字幕/);
});
test("按配音时长分配750帧，最短片段保留一帧", () => {
  const frames = fitFrames([0.001, 1.2, 3, 5, 0.025, 3.5, 2.4, 2]);
  assert.equal(
    frames.reduce((a, b) => a + b),
    750,
  );
  assert.ok(frames.every((f) => Number.isInteger(f) && f > 0));
  assert.throws(() => fitFrames([1, 1, 1], 2));
  assert.throws(() => fitFrames([NaN]));
});
