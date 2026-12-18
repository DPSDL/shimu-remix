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
import { writingGuide, dialogue } from "../public/pace.mjs";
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
  assert.equal(presenter("cafe").cast[1], "咕探");
  assert.equal(presenter("../../foo").image, "/cafe.png");
  assert.equal(presenter("").cast[1], "咕探");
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
  assert.deepEqual(shotSources("cafe", false), [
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
test("新建单条与批量默认岚博士：写实银发尖耳、双人参考图、女声、不混旧博士", () => {
  const p = presenter();
  assert.equal(p.key, "lan");
  assert.equal(p.name, "岚博士");
  assert.equal(p.image, "/orbitlan.png");
  assert.equal(p.gender, "女声");
  assert.ok(existsSync("public" + p.image));
  assert.ok(existsSync("public/lan.png"));
  assert.deepEqual(p.cast, Array(4).fill(["阿禾", "岚博士"]).flat());
  assert.match(p.identity, /银白短发向后梳/);
  assert.match(p.identity, /尖长耳/);
  assert.match(p.identity, /黑色长直发中分/);
  assert.ok(!p.identity.includes("无发") && !p.identity.includes("短发、白衬衫"));
  const text = hostBrief("lan") + writingGuide("lan", "dense");
  assert.ok(text.includes("岚博士") && !text.includes("咕探") && !text.includes("黄夹克"));
  for (const template of [cafe, { spec: example, scripts: episode }]) {
    const b = hostSample(template, "lan");
    assert.equal(b.spec.host, "lan");
    const out = JSON.stringify(b) + markdown(b);
    assert.ok(!out.includes("咕探") && !out.includes("芽宝") && !out.includes("歪歪"));
    for (const script of b.scripts)
      assert.deepEqual(
        review(script, 30, b.spec.claims, b.spec.ban, "alien", "lan", b.spec.pace),
        [],
      );
  }
  // 旧值与显式旧主持人不受默认切换影响
  assert.equal(presenter("cafe").key, "cafe");
  assert.equal(presenter("yabao").name, "芽宝");
  assert.equal(presenter("waiwai").name, "歪歪");
  assert.equal(presenter("旧博士v1").key, "cafe");
});
test("岚博士对白解析与配音性别标记，历史咕探稿仍走旧解析", () => {
  assert.equal(dialogue("岚博士：看这里。", 1, "lan")[0].speaker, "岚博士");
  assert.deepEqual(
    dialogue("阿禾：真的？|岚博士：真的。", 3, "lan").map((t) => t.text),
    ["真的？", "真的。"],
  );
  assert.throws(() => dialogue("咕探：看", 1, "lan"));
  assert.throws(() => dialogue("阿禾：听岚博士：讲", 0, "lan"));
  assert.equal(dialogue("咕探：看", 1, "cafe")[0].speaker, "咕探");
});
