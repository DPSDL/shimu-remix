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
