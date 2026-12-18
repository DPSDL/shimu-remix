import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import {
  foamSection,
  frameBox,
  direct,
  focus,
  assertFocus,
  storyboardCard,
} from "../staging.mjs";
import { beats, writeOrbit } from "../orbit.mjs";
const info = focus({
  name: "薄荷牙膏",
  claims: "白管",
  topics: [{ fact: "纸巾吸水" }],
});
test("牙膏聚焦起泡，不将同场道具或牙膏架当成牙膏", () => {
  assert.equal(info.theme, "foam");
  assert.match(info.topics[0].fact, /牙膏为什么会起泡/);
  assert.throws(() =>
    focus({ name: "牙膏架", topics: [{ fact: "纸巾吸水" }] }),
  );
  assert.throws(() => focus({ name: "耳机", topics: [{ fact: "桌面反光" }] }));
  assert.throws(() =>
    assertFocus(
      {
        title: "牙膏为什么起泡",
        dialogue: [{ line: "牙膏架的纸巾吸水，表面活性剂空气表面张力" }],
      },
      info,
    ),
  );
});
test("牙膏模板固定动作线，商品只在11至22镜出现，不生成交接镜头", async () => {
  const panels = direct(beats, true);
  assert.match(panels[21].action, /并列原位/);
  assert.match(panels[16].action, /点头认同/);
  assert.match(panels[2].action, /视线移向右侧/);
  assert.equal(panels[10].from, 723);
  assert.equal(
    panels.filter((p) => p.position === "右下固定商品窗").length,
    12,
  );
  assert.doesNotMatch(JSON.stringify(panels), /握住|交接|纸巾|接住|传递/);
  assert.match(panels[4].action, /右手食指/);
  assert.match(panels[5].action, /右手食指/);
  assert.match(panels[6].action, /右手放回/);
  const play = await writeOrbit(
    { info },
    { frame: async () => "test" },
    async (_, name, instructions, { turns }) => ({
      title: "牙膏为什么起泡？",
      dialogue: turns.map((t, i) => ({
        shot: t.shot,
        line:
          i === 0
            ? "牙膏为什么起泡？空气、表面活性剂和表面张力。"
            : "看刷毛搅动的空气进入液体聚集成为泡沫的过程".slice(
                0,
                Math.floor(t.max * 0.75),
              ),
      })),
    }),
  );
  assert.equal(play.layout, "inset");
  assert.deepEqual(play.panels, panels);
});
test("同一商品在不同背景的竖屏上固定展示，左上区域保留", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "inset-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const product = join(dir, "product.png");
  async function fill(path, color) {
    const c = createCanvas(432, 768),
      ctx = c.getContext("2d");
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 432, 768);
    await writeFile(path, await c.encode("png"));
  }
  await fill(product, "#ff0000");
  for (const bg of ["#000", "#fff"]) {
    const pic = join(dir, "scene.jpg");
    await fill(pic, bg);
    await storyboardCard(
      { panels: beats, dialogue: [{ shot: 1, role: "阿禾", line: "问题" }] },
      10,
      pic,
      product,
      pic,
    );
    const c = createCanvas(432, 768),
      ctx = c.getContext("2d");
    ctx.drawImage(await loadImage(pic), 0, 0);
    const px = (x, y) => ctx.getImageData(x, y, 1, 1).data;
    assert.ok(px(352, 659)[0] > 235 && px(352, 659)[1] < 20);
    assert.equal(px(150, 350)[0] > 100, bg === "#fff");
  }
});

test("起泡时序与破裂相邻，清洁力和泡膜稳定性的依据均传入复审", () => {
  const p = direct(beats, true);
  assert.match(p[6].action, /搅动/);
  assert.match(p[7].action, /破裂/);
  assert.match(p[8].action, /还留有/);
  const evidence = focus({ ...info, support: [] })
    .support.map((x) => x.quote)
    .join(" ");
  assert.match(evidence, /last longer/);
  assert.match(evidence, /thorough cleaning/);
});

test("横向双人和竖向特写均保持源图比例，不截断任一边", () => {
  for (const [w, h] of [
    [1448, 1086],
    [941, 1672],
    [1024, 1536],
    [1024, 1024],
    [300, 1080],
  ]) {
    const box = frameBox(w, h);
    assert.ok(Math.abs(box.width / box.height - w / h) < 0.0001);
    assert.ok(
      box.x >= 0 &&
        box.y >= 0 &&
        box.x + box.width <= 432.01 &&
        box.y + box.height <= 548.01,
    );
  }
});

test("泡膜水层夹在两排亲水头之间，下栏不遮挡原理", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "diagram-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "diagram.jpg");
  await foamSection(path);
  const img = await loadImage(path),
    ctx = createCanvas(864, 972).getContext("2d");
  ctx.drawImage(img, 0, 0);
  const pixel = (y) => ctx.getImageData(36, y, 1, 1).data;
  for (const d of [-1, 1]) {
    const head = pixel(486 + d * 96),
      tail = pixel(486 + d * 120);
    assert.ok(head[1] > head[0] && tail[0] > tail[2]);
  }
  assert.ok(frameBox(864, 972).height < 550);
});

test("新版实拍牙膏：逐镜握持状态连贯，右手管膏左手持刷，博士全程空手", () => {
  const panels = direct(beats, true, true);
  assert.equal(panels.length, 22);
  for (const p of panels) {
    assert.ok(p.props && p.props.paste && p.props.brush && p.props.hands);
    assert.equal(p.position, "台面与手中同一支");
  }
  const s = JSON.stringify(panels);
  assert.doesNotMatch(s, /商品窗|右下固定/);
  // 关键动作节点
  assert.match(panels[4].action, /右手伸向台面握住同一支牙膏提起/);
  assert.match(panels[4].action, /左手随后拿起同一把蓝色牙刷/);
  assert.match(panels[5].action, /顶开牙膏连体翻盖/);
  assert.match(panels[5].action, /不拆离/);
  assert.match(panels[6].action, /管口朝下轻捏管身/);
  assert.match(panels[9].action, /盖朝下稳定立放/);
  assert.match(panels[10].action, /举到唇边/);
  assert.match(panels[10].action, /尚未入口/);
  assert.match(panels[11].action, /送入口中开始轻缓刷牙/);
  for (const i of [12, 13, 14]) assert.match(panels[i].props.hands, /左手持刷/);
  assert.match(panels[16].action, /从嘴边拿下/);
  assert.match(panels[16].action, /俯身向洗手池吐出泡沫/);
  assert.match(panels[16].action, /吐时短暂张口、吐完再闭口/);
  assert.match(panels[17].action, /右手捧清水漱口/);
  assert.match(panels[17].action, /抿净嘴角/);
  assert.match(panels[17].action, /放回台面原位/);
  assert.doesNotMatch(JSON.stringify(panels), /纸巾/);
  assert.match(panels[18].action, /空手/);
  assert.equal(panels[21].props.hands, "阿禾双手空，博士双手空");
  // 状态衔接：拿起后不再出现"台面原位"的牙膏直到放回；牙刷入口期间不得回到台面
  for (let i = 4; i <= 8; i++) assert.match(panels[i].props.paste, /右手/);
  assert.match(panels[9].props.paste, /盖朝下稳定立放在台面原位/);
  for (let i = 10; i <= 21; i++)
    assert.match(panels[i].props.paste, /台面原位/);
  for (let i = 11; i <= 15; i++) assert.match(panels[i].props.brush, /刷牙|入口/);
  // hands 只记录左右手，不写说话状态；博士不持物
  for (const p of panels)
    assert.doesNotMatch(p.props.hands, /闭口|开口|讲解|回应|追问|静听|刷牙|吐|擦/);
  for (const p of panels) assert.doesNotMatch(p.props.hands, /博士持|博士拿/);
});
test("新版held剧本走实拍模板与规则，旧版foam保持inset不受影响", async () => {
  const ask = async (_, name, instructions, { turns, beats: flow }) => {
    assert.match(instructions, /只允许阿禾操作/);
    assert.match(instructions, /禁止画面右下角商品窗/);
    assert.match(instructions, /第11镜入口至第18镜收刷吐泡漱口期间只有博士说话/);
    assert.match(instructions, /你给泡沫打分，牙齿可不同意/);
    assert.match(instructions, /合计210至250字/);
    assert.ok(flow[4].props);
    const lines = [
      "这支牙膏一刷就满嘴泡，泡沫越多是不是刷得越干净？",
      "你给泡沫打分，牙齿可不同意。",
      "泡多不干净？",
      "不服就刷一次。",
      "泡泡是空气被卷进水里，不是脏东西。",
      "刷毛来回搅，把空气卷进唾液和膏体的水里。",
      "一些牙膏加表面活性剂，专门帮泡泡形成。",
      "表活降低水的表面张力，泡膜才撑得住。",
      "泡膜撑得住，牙齿就白刷了？",
      "边刷边听：泡膜稳不等于清洁力强，小泡聚起来只是泡沫。",
      "泡多泡少，说明不了刷净与否。",
      "这是通用原理，不代表这一支的实测效果。",
      "泡沫像抢答的同学，举手快不代表题做对了。",
      "好啦，刷完这轮，牙齿自己知道，放下牙刷吧。",
      "原来泡多不加分。",
      "挑牙膏看成分表，别靠泡量猜配方。",
      "记住啦，牙齿不看泡沫表演，详情自己瞧。",
    ];
    return {
      title: "牙膏泡沫多就刷得干净？牙齿不同意",
      dialogue: turns.map((t, i) => ({ shot: t.shot, line: lines[i] })),
    };
  };
  const play = await writeOrbit(
    { info, castVersion: 2 },
    { frame: async () => "test" },
    ask,
  );
  assert.equal(play.layout, "held");
  assert.match(play.setting, /同一支牙膏和同一把蓝色牙刷/);
  assert.match(play.experiment, /亲手用同一支牙膏挤膏刷牙/);
  // panels 由同期对白重排，保留模板的道具状态与镜号时间轴
  const template = direct(beats, true, true);
  for (const [i, p] of play.panels.entries()) {
    assert.deepEqual(p.props, template[i].props);
    assert.equal(p.from, template[i].from);
    assert.equal(p.index, template[i].index);
  }
  // 动作只写可见动作与说话者，不引用台词主题
  assert.match(play.panels[12].action, /阿禾含刷闭口；岚博士开口说话/);
  assert.doesNotMatch(play.panels[12].action, /泡多泡少/);
  assert.match(play.panels[19].action, /岚博士开口说话，阿禾闭口听/);
  assert.doesNotMatch(play.panels[19].action, /成分表/);
  // 旧版（无 castVersion）仍走 inset 固定商品窗
  const legacy = await writeOrbit(
    { info },
    { frame: async () => "test" },
    async (_, name, instructions, { turns }) => {
      assert.match(instructions, /角色不持有、不转交目标商品/);
      return {
        title: "牙膏为什么起泡？",
        dialogue: turns.map((t, i) => ({
          shot: t.shot,
          line:
            i === 0
              ? "牙膏为什么起泡？空气、表面活性剂和表面张力。"
              : "看刷毛搅动的空气进入液体聚集成为泡沫的过程".slice(
                  0,
                  Math.floor(t.max * 0.75),
                ),
        })),
      };
    },
  );
  assert.equal(legacy.layout, "inset");
  assert.deepEqual(legacy.panels, direct(beats, true));
});

test("held声轨：入口到放下只博士说，210–250字门槛，翻盖不拆离盖朝下", async () => {
  const { heldTurns, assemble } = await import("../orbit.mjs");
  // 声轨角色：shot 11–17 全博士；阿禾在 1,4,10,19,22
  for (const t of heldTurns)
    if (t.shot >= 11 && t.shot < 19) assert.equal(t.role, "岚博士");
  assert.deepEqual(
    heldTurns.filter((t) => t.role === "阿禾").map((t) => t.shot),
    [1, 4, 10, 19, 22],
  );
  const panels = direct(beats, true, true);
  const base = {
    title: "牙膏泡沫多就刷得干净？牙齿不同意",
    setting: "浴室",
    experiment: "亲手刷牙",
    topic: 1,
    panels,
  };
  const lines = [
    "这支牙膏一刷就满嘴泡，泡沫越多是不是刷得越干净？",
    "你给泡沫打分，牙齿可不同意。",
    "泡多不干净？",
    "不服就刷一次。",
    "泡泡是空气被卷进水里，不是脏东西。",
    "刷毛来回搅，把空气卷进唾液和膏体的水里。",
    "一些牙膏加表面活性剂，专门帮泡泡形成。",
    "表活降低水的表面张力，泡膜才撑得住。",
    "泡膜撑得住，牙齿就白刷了？",
    "边刷边听：泡膜稳不等于清洁力强，小泡聚起来只是泡沫。",
    "泡多泡少，说明不了刷净与否。",
    "这是通用原理，不代表这一支的实测效果。",
    "泡沫像抢答的同学，举手快不代表题做对了。",
    "好啦，刷完这轮，牙齿自己知道，放下牙刷吧。",
    "原来泡多不加分。",
    "挑牙膏看成分表，别靠泡量猜配方。",
    "记住啦，牙齿不看泡沫表演，详情自己瞧。",
  ];
  const mk = (ls) => ({
    ...base,
    dialogue: heldTurns.map((t, i) => ({ shot: t.shot, line: ls[i] })),
  });
  const play = assemble(mk(lines), info, true);
  assert.ok(play.words >= 210 && play.words <= 250);
  assert.equal(play.dialogue.length, 17);
  // 字数不足/超限均拒绝
  const short = lines.map((l, i) => (i === 13 || i === 12 || i === 9 ? "好的。" : l));
  assert.throws(() => assemble(mk(short), info, true), /210至250/);
  // 刷牙期间换成阿禾说话：起点镜号错位即拒绝
  const bad = mk(lines);
  bad.dialogue[10].shot = 12;
  assert.throws(() => assemble(bad, info, true), /起始镜号错误/);
  // 翻盖与放置状态
  assert.match(panels[5].action, /连体翻盖/);
  assert.match(panels[5].action, /不拆离/);
  assert.match(panels[8].action, /压回管口扣紧/);
  assert.match(panels[9].action, /盖朝下稳定立放/);
  assert.doesNotMatch(JSON.stringify(panels), /拧开|拆下盖子|握在掌心/);
});

test("残余冲突守卫：舞台指示台词与原理后重复追问被拒；首帧为动作起点", async () => {
  const { assemble, heldTurns } = await import("../orbit.mjs");
  const panels = direct(beats, true, true);
  const lines = [
    "这支牙膏一刷就满嘴泡，泡沫越多是不是刷得越干净？",
    "你给泡沫打分，牙齿可不同意。",
    "泡多不干净？",
    "不服就刷一次。",
    "泡泡是空气被卷进水里，不是脏东西。",
    "刷毛来回搅，把空气卷进唾液和膏体的水里。",
    "一些牙膏加表面活性剂，专门帮泡泡形成。",
    "表活降低水的表面张力，泡膜才撑得住。",
    "泡膜撑得住，牙齿就白刷了？",
    "边刷边听：泡膜稳不等于清洁力强，小泡聚起来只是泡沫。",
    "泡多泡少，说明不了刷净与否。",
    "这是通用原理，不代表这一支的实测效果。",
    "泡沫像抢答的同学，举手快不代表题做对了。",
    "好啦，刷完这轮，牙齿自己知道，放下牙刷吧。",
    "原来泡多不加分。",
    "挑牙膏看成分表，别靠泡量猜配方。",
    "记住啦，牙齿不看泡沫表演，详情自己瞧。",
  ];
  const mk = (ls) => ({
    title: "牙膏泡沫多就刷得干净？牙齿不同意",
    setting: "浴室",
    experiment: "亲手刷牙",
    topic: 1,
    panels,
    dialogue: heldTurns.map((t, i) => ({ shot: t.shot, line: ls[i] })),
  });
  assemble(mk(lines), info, true);
  // 舞台指示念出来 → 拒绝
  const stage = [...lines];
  stage[4] = "右手拿膏左手拿刷，翻盖打开。";
  assert.throws(() => assemble(mk(stage), info, true), /舞台指示/);
  // 原理讲完后入口前再问"怎么来的" → 拒绝
  const loop = [...lines];
  loop[8] = "那泡泡到底怎么来的？";
  assert.throws(() => assemble(mk(loop), info, true), /承接原理/);
  // 首帧语义：关键动作镜带"起始"未完成态
  for (const i of [4, 5, 6, 8, 9, 10, 11, 16, 17])
    assert.match(panels[i].action, /^起始/);
  assert.match(panels[0].action, /原理示意/);
  assert.match(panels[0].action, /不是实物商品/);
  // 手部进出镜可理解；收刷后吐净、漱口抿净再放刷
  assert.match(panels[10].action, /右手垂下出画/);
  assert.match(panels[16].action, /从嘴边拿下移到胸前/);
  assert.match(panels[16].action, /吐出泡沫/);
  assert.match(panels[17].action, /漱口/);
  assert.match(panels[17].action, /抿净嘴角/);
});
