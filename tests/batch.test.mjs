import test from "node:test";
import assert from "node:assert/strict";
import { angles, beats, markdown, review } from "../public/outline.mjs";
import trials from "../public/trials.mjs";
import { validateBatch, batchScripts } from "../ai.mjs";
test("所有分镜时长等于总时长，开场固定三秒", () => {
  for (const n of [15, 20, 30, 45]) {
    assert.equal(beats(n)[0], 3);
    assert.equal(
      beats(n).reduce((x, y) => x + y),
      n,
    );
  }
});
test("四组试稿均符合顺序和镜头数量，拒绝错位或重复", () => {
  for (const plan of trials)
    assert.equal(validateBatch(plan, angles.slice(0, 3), beats(20)).length, 3);
  const plan = structuredClone(trials[0]);
  plan.scripts[0].title = plan.scripts[1].title;
  assert.throws(() => validateBatch(plan, angles.slice(0, 3), beats(20)));
  assert.throws(() => validateBatch(trials[0], angles.slice(1, 4), beats(20)));
});
test("禁用表达、缺乏依据及对白超时仅提示，不改写原稿", () => {
  const s = structuredClone(trials[0].scripts[0]);
  s.shots[0].line = "防水".repeat(10);
  const flags = review(s, 20, "", "防水").join(" ");
  for (const warn of ["禁用", "待核实", "对白偏长"])
    assert.ok(flags.includes(warn));
  assert.equal(s.shots[0].line.length, 20);
});
test("仅导出入选剧本，保留完整时码", () => {
  const scripts = structuredClone(trials[0].scripts);
  scripts[1].selected = true;
  const out = markdown({ spec: { seconds: 20, claims: "", ban: "" }, scripts });
  assert.ok(
    !out.includes(scripts[0].title) &&
      out.includes(scripts[1].title) &&
      out.includes("16–20 秒"),
  );
});
test("无商品不请求模型", async () => {
  await assert.rejects(
    batchScripts(
      {
        name: "",
        model: "gpt-6.2-sol",
        claims: "",
        ban: "",
        audience: "",
        seconds: 20,
        directions: ["误会反转"],
      },
      () => assert.fail(),
    ),
  );
});
