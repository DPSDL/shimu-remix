import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm, readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { assemble, heldTurns, orbitQueue } from "../orbit.mjs";
import { focus, heldStage, direct } from "../staging.mjs";
import { beats } from "../orbit.mjs";

const info = focus({
  name: "薄荷牙膏",
  claims: "白管",
  topics: [{ fact: "纸巾吸水" }],
});
// 线上任务 93d40502 的最新 revise 稿对白（与 reports/qw-1217-live/timing.md 实测一致）。
const realLines = [
  "牙膏起泡越多，是不是刷得越干净？",
  "你给泡沫打分，牙齿可不同意。",
  "泡多还不干净？",
  "不服就试试！",
  "泡里是卷进水的空气，不是污垢。",
  "刷毛来回搅动，把空气卷进唾液和牙膏里。",
  "有些牙膏加了表面活性剂帮忙起泡。",
  "它能降低水的表面张力，让泡膜更稳。",
  "泡膜越稳就刷得越净？",
  "泡膜稳不等于清洁力强，小泡聚起来就是泡沫。",
  "光看泡量可看不出刷没刷净。",
  "这讲的是起泡的通用原理，可不是这支牙膏的实测结果。",
  "泡沫就像抢答的同学，抢得快不代表答得对。",
  "行了，放下牙刷吧。给牙齿打分，得看每个面刷到没有。",
  "泡多不加分！咋选？",
  "看包装上的成分表，别靠泡沫多少猜。",
  "不数泡泡了，去看看商品详情！",
];
const realPlay = () =>
  assemble(
    {
      title: "牙膏泡沫多就刷得干净？牙齿不同意",
      setting: "浴室",
      experiment: "亲手刷牙",
      topic: 1,
      panels: direct(beats, true, true),
      dialogue: heldTurns.map((t, i) => ({ shot: t.shot, line: realLines[i] })),
    },
    info,
    true,
  );
const active = (play, n) =>
  play.dialogue.findLast((t) => t.shot <= n);

test("全部22镜cue为中性画面短语，动作不预写台词主题，hands只记录左右手", () => {
  const play = realPlay();
  const neutral = [
    "刷毛气泡示意", "俯身看台面", "博士挑眉", "阿禾鼓腮", "拿起牙膏牙刷",
    "翻开盖", "挤膏", "膏体落定", "扣回翻盖", "放回牙膏", "举刷到唇边",
    "牙刷入口", "刷牙颊边起泡", "博士近景讲解", "博士手势比划", "刷牙收尾",
    "收刷吐泡沫", "漱口放刷", "两人对视", "博士回答", "阿禾看向台面", "双人正面收尾",
  ];
  for (const [i, p] of play.panels.entries()) {
    assert.equal(p.cue, neutral[i], "第" + (i + 1) + "镜cue须为中性画面短语");
    // 动作不引用同期台词内容，避免主题重复编写
    const t = active(play, i + 1);
    const core = t.line.replace(/[\p{P}\p{Z}\s]/gu, "").slice(0, 6);
    if (core.length >= 4) assert.ok(!p.action.includes(core), "动作引用了台词主题");
    // hands 只记录左右手与持物，不含说话状态
    assert.doesNotMatch(p.props.hands, /闭口|开口|讲解|回应|追问|静听|刷牙|吐|擦/);
    assert.match(p.props.hands, /左手|双手空/);
  }
  // 旧错位主题不得残留
  const s = play.panels.map((p) => p.action + p.cue).join("");
  assert.doesNotMatch(s, /追问泡从哪来|外星人反问|举刷入口|泡量不算数|抢答比喻|博士答选购|听答看膏|纸巾/);
});

test("13/14/15镜博士开口阿禾含刷闭口，动作只写可见行为", () => {
  const play = realPlay();
  for (const i of [12, 13, 14]) {
    const p = play.panels[i];
    assert.match(p.action, /岚博士开口说话/);
    assert.match(p.action, /阿禾含刷闭口/);
    assert.doesNotMatch(p.action, /光看泡量|通用原理|实测|抢答|表面活性剂|表面张力/);
  }
  assert.match(play.panels[12].action, /颊边出现少量泡沫/);
  assert.match(play.panels[14].action, /泡沫渐多/);
});

test("11镜举到唇边尚未入口，12镜才入口；17镜吐时短暂张口吐完再闭口", () => {
  const play = realPlay();
  const p11 = play.panels[10],
    p12 = play.panels[11],
    p17 = play.panels[16];
  assert.match(p11.action, /举到唇边，尚未入口/);
  assert.match(p11.action, /阿禾闭口不说话/);
  assert.doesNotMatch(p11.action, /含刷/);
  assert.doesNotMatch(p11.cue, /入口/);
  assert.match(p11.props.brush, /举到唇边/);
  assert.match(p12.action, /起始牙刷在唇边/);
  assert.match(p12.action, /送入口中开始轻缓刷牙/);
  assert.match(p17.action, /吐时短暂张口、吐完再闭口/);
  assert.match(p17.action, /全程不说话/);
  assert.match(p17.action, /岚博士开口说话/);
  assert.match(p17.props.hands, /左手持刷/);
});

test("18镜去掉纸巾：右手捧清水漱口抿净后放刷，19镜才开口，同手贯穿", () => {
  const play = realPlay();
  const p18 = play.panels[17],
    p19 = play.panels[18];
  assert.doesNotMatch(JSON.stringify(play.panels), /纸巾/);
  assert.match(p18.action, /右手捧清水漱口/);
  assert.match(p18.action, /吐掉余泡后抿净嘴角/);
  assert.match(p18.action, /左手把同一把牙刷放回台面原位/);
  assert.match(p18.action, /抿净嘴角再闭口/);
  assert.match(p18.action, /接水吐水时短暂张口，全程不说话/);
  assert.equal(p18.props.hands, "阿禾双手空，博士双手空");
  assert.match(p19.action, /阿禾开口说话，岚博士闭口听/);
  // 同手：牙膏右手、牙刷左手贯穿
  assert.match(play.panels[9].action, /右手把同一支牙膏盖朝下稳定立放/);
  assert.match(play.panels[10].action, /左手把带膏牙刷/);
});

test("20镜说话人是博士，阿禾闭口；props与动作不再相反", () => {
  const play = realPlay();
  assert.equal(active(play, 20).role, "岚博士");
  const p20 = play.panels[19];
  assert.match(p20.action, /岚博士开口说话，阿禾闭口听/);
  assert.doesNotMatch(p20.action, /阿禾开口|阿禾追问/);
  assert.doesNotMatch(p20.props.hands, /追问|静听/);
  assert.equal(p20.props.hands, "阿禾双手空，博士双手空");
  assert.match(play.panels[20].action, /阿禾闭口听完/);
});

test("heldStage 幂等且逐镜说话人与同期台词一致，道具状态不被改写", () => {
  const play = realPlay();
  const again = heldStage(play);
  assert.deepEqual(again, play.panels, "重排已重排的剧本应稳定");
  for (const [i, p] of play.panels.entries()) {
    const t = active(play, i + 1);
    if (i < 9 || i === 21) continue;
    if (t.role === "岚博士") {
      assert.match(p.action, /岚博士(开口说话|继续把话说完|把话说完)/);
      assert.doesNotMatch(p.action, /阿禾开口|阿禾追问|阿禾回应/);
    } else {
      assert.match(p.action, /阿禾.*开口说话/);
      assert.doesNotMatch(p.action, /岚博士开口|岚博士继续/);
    }
    assert.deepEqual(p.props, direct(beats, true, true)[i].props);
  }
});

async function setupHeld(t, extra = {}) {
  const dir = await mkdtemp(join(tmpdir(), "orbit-reboard-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const photo = randomUUID() + ".jpg";
  await writeFile(join(dir, photo), "img");
  const id = randomUUID();
  const play = realPlay();
  const job = {
    id,
    model: "test",
    photo,
    created: Date.now(),
    castVersion: 2,
    info,
    play,
    phase: "revise",
    scriptIssues: [
      { index: 13, reason: "讲解内容与台词不一致" },
      { index: 17, reason: "未交代吐出泡沫" },
      { index: 20, reason: "说话人与口型错位" },
    ],
    sheets: [],
    panels: [],
  };
  await writeFile(join(dir, id + ".json"), JSON.stringify(job));
  const calls = { write: 0, review: [], sheet: [] };
  const work = orbitQueue(
    dir,
    { media: (x) => join(dir, x), frame: async () => "f" },
    {
      models: () => ["test"],
      research: async () => info,
      write: async () => {
        calls.write++;
        return play;
      },
      review: async (j, h, dynamic) => {
        calls.review.push(dynamic);
        return [];
      },
      sheet: async (j, h, k) => {
        calls.sheet.push(k);
        return "sheet" + k;
      },
      split: async (id, k) =>
        Array(k === 5 ? 2 : 4)
          .fill(0)
          .map(() => randomUUID() + ".jpg"),
      ...extra,
    },
  );
  async function finish() {
    for (let k = 0; k < 300; k++) {
      const j = await work({ op: "status", id });
      if (["done", "paused", "inspect", "revise"].includes(j.phase)) {
        await wait(12);
        return JSON.parse(await readFile(join(dir, id + ".json"), "utf8"));
      }
      await wait(8);
    }
    assert.fail("job timed out");
  }
  return { dir, id, work, calls, finish, job };
}

test("reboard：revise且0图时保留对白只重排动作，走原剧本复核后才画图", async (t) => {
  const { id, work, calls, finish } = await setupHeld(t);
  // 本片第19镜精简为"那咋选？"，其余16句原样
  const expected = realLines.map((l, i) => (i === 14 ? "那咋选？" : l));
  await work({ op: "reboard", id });
  const j = await finish();
  assert.equal(j.phase, "done", j.error);
  assert.equal(calls.write, 0, "不得重写对白");
  assert.equal(calls.review[0], false, "先走原剧本复核");
  assert.ok(calls.review.includes(true), "再走原画面复核");
  assert.deepEqual(calls.sheet, [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(
    j.play.dialogue.map((d) => d.line),
    expected,
    "仅第19镜精简，其余16句合格对白原样保留",
  );
  assert.equal(j.scriptOK, true);
  assert.deepEqual(j.scriptIssues, []);
  assert.match(j.play.panels[12].action, /阿禾含刷闭口；岚博士开口说话/);
  assert.match(j.play.panels[16].action, /吐出泡沫/);
  assert.equal(j.panels.length, 22);
});

test("第19镜超窗句自然精简：仅本片改'那咋选？'，其他16句与其他稿不动", () => {
  const play = realPlay();
  assert.equal(play.dialogue[14].line, "那咋选？");
  assert.equal(play.dialogue[14].shot, 19);
  for (const [i, t] of play.dialogue.entries())
    if (i !== 14) assert.equal(t.line, realLines[i]);
  // 19镜窗口40帧=1.33s，max=ceil(1.333*6.5)=9；精简后3字余量充足
  assert.equal(heldTurns[14].to - heldTurns[14].from, 40);
  assert.ok("那咋选".length <= heldTurns[14].max);
  // 非本片的第19镜台词不被改写
  const other = realLines.map((l, i) => (i === 14 ? "那怎么挑牙膏呢？" : l));
  const p2 = assemble(
    {
      title: "牙膏泡沫多就刷得干净？牙齿不同意",
      setting: "浴室",
      experiment: "亲手刷牙",
      topic: 1,
      panels: direct(beats, true, true),
      dialogue: heldTurns.map((t, i) => ({ shot: t.shot, line: other[i] })),
    },
    info,
    true,
  );
  assert.equal(p2.dialogue[14].line, "那怎么挑牙膏呢？");
  // 1.6上限未放宽：speechPlan 仍按原守卫
  const src = readFileSync(new URL("../orbit-cut.mjs", import.meta.url), "utf8");
  assert.match(src, /speed <= 1\.6/);
});

test("reboard 守卫：非revise、已画图或非held任务一律拒绝", async (t) => {
  const { dir, id, work } = await setupHeld(t);
  const file = join(dir, id + ".json");
  const base = JSON.parse(await readFile(file, "utf8"));
  // 已画图
  await writeFile(
    file,
    JSON.stringify({ ...base, panels: [randomUUID() + ".jpg"] }),
  );
  await assert.rejects(work({ op: "reboard", id }), /未画图/);
  // 非 revise
  await writeFile(file, JSON.stringify({ ...base, phase: "done" }));
  await assert.rejects(work({ op: "reboard", id }), /待改写/);
  // 旧 inset 任务
  await writeFile(
    file,
    JSON.stringify({ ...base, play: { ...base.play, layout: "inset" } }),
  );
  await assert.rejects(work({ op: "reboard", id }), /新版实拍牙膏/);
  // 拒绝后任务文件未被改动流程状态
  const after = JSON.parse(await readFile(file, "utf8"));
  assert.equal(after.phase, "revise");
});
