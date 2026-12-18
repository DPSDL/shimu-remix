import test from "node:test";
import assert from "node:assert/strict";
import { cast, timing, example } from "../public/alien.mjs";
import scripts from "../public/episode.mjs";
import { review, markdown } from "../public/outline.mjs";
import { batchScripts, validateBatch } from "../ai.mjs";
const check = (s) => review(s, 30, example.claims, example.ban, "alien", "cafe");
test("三版外星人样稿的角色、时长、台词与依据", () => {
  assert.equal(
    timing.reduce((a, b) => a + b),
    30,
  );
  assert.equal(cast.length, 8);
  validateBatch(
    { scripts },
    scripts.map((s) => s.angle),
    timing,
  );
  for (const s of scripts) assert.deepEqual(check(s), []);
});
test("科普不能用作商品演示依据", () => {
  const s = structuredClone(scripts[0]);
  s.shots[5].evidence = "科普资料";
  s.shots[5].line = "保证吸水";
  const flags = check(s).join();
  for (const t of ["演示需摘录商品依据", "禁用", "待核实"])
    assert.ok(flags.includes(t));
});
test("导出保留来源、选购时码及双人台词", () => {
  const md = markdown({ spec: { ...example, host: "cafe" }, scripts });
  for (const t of [example.source, "26–30 秒 · 选购", "阿禾　", "咕探　"])
    assert.ok(md.includes(t));
  assert.ok(!md.includes(scripts[1].title));
});
test("无商品依据、缺少科普来源或时长与栏目不符时拒绝写稿", async () => {
  for (const options of [
    { seconds: 20 },
    { knowledge: " " },
    { claims: "" },
    { source: "" },
    { directions: ["无声叙事"] },
  ])
    await assert.rejects(
      batchScripts({ ...example, ...options }),
      /外星人栏目/,
    );
});
