import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { assemble, writeOrbit, beats, orbitQueue } from "../orbit.mjs";
const info = {
  name: "白色短袖",
  claims: "白色，短袖圆领",
  topics: [{ fact: "模拟资料", url: "https://example.org" }],
};
const lines = [
  "这件白衣服明明在家里好好的，怎么一到窗边就看见里面的字了？",
  "你刚才是不是把灯光的方向给忘了？",
  "灯光也管？",
  "咱试试。",
  "先看这张有字的卡片。",
  "我把同一块布放在字卡前面，别动相机，咱们只挪灯。",
  "先把灯放到你的手边。",
  "我站的位置又没变，为什么还得换灯？",
  "你留意光是从哪边来的。",
  "现在换这件白色圆领短袖，还是刚才那张卡片。",
  "让我来，现在挪到窗边呢？",
  "先别急着下结论，衣服和卡片的位置得保持一样。",
  "这次只看这一件，不能代表所有白衣服。",
  "原来我光顾着照镜子，压根没注意背后的光。",
  "那我挑的时候先看什么呢？",
  "看上身图，再看自然光下的细节。",
  "想看看这件圆领短袖，点开详情瞧瞧。",
];
async function example() {
  return writeOrbit(
    { info },
    { frame: async () => "sample" },
    async (model, name, instructions, { turns }) => ({
      title: "窗边的字",
      setting: "窗边",
      experiment: "固定机位移动灯光",
      topic: 1,
      dialogue: turns.map(({ shot }, i) => ({ shot, line: lines[i] })),
      panels: beats.map(({ index, cue }) => ({
        index,
        action: cue,
        sfx: "室内声",
        camera: "特写",
      })),
    }),
  );
}
test("51秒剪辑时间轴完整，24.1秒首次展示商品，台词可跨镜", async () => {
  const play = await example();
  assert.equal(play.panels.length, 22);
  assert.equal(play.panels[10].from, 723);
  assert.equal(play.dialogue.at(-1).to, 1530);
  assert.equal(play.dialogue[0].to, play.panels[1].to);
  assert.equal(play.source.url, info.topics[0].url);
  for (const [i, p] of play.panels.entries())
    if (i) assert.equal(play.panels[i - 1].to, p.from);
  assert.throws(() => assemble({ ...play, topic: 2 }, info));
  play.dialogue[0].line = "活动价格只要80元，买一送一还有优惠，快来看看";
  assert.throws(() => assemble(play, info), /无凭据/);
});
async function setup(t, extra = {}) {
  const dir = await mkdtemp(join(tmpdir(), "orbit-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const photo = randomUUID() + ".jpg";
  await writeFile(join(dir, photo), "test");
  const calls = [];
  const work = orbitQueue(
    dir,
    { media: (id) => join(dir, id) },
    {
      models: () => ["test"],
      research: async () => info,
      write: example,
      review: async () => [],
      sheet: async (j, h, k) => {
        calls.push(k);
        return "sheet" + k;
      },
      split: async (id, k) => Array(k === 5 ? 2 : 4).fill(id),
      ...extra,
    },
  );
  const data = { id: randomUUID(), op: "create", model: "test", photo };
  async function finish() {
    for (let k = 0; k < 250; k++) {
      const j = await work({ op: "status", id: data.id });
      if (["done", "paused", "inspect", "revise"].includes(j.phase)) {
        await wait(12);
        return JSON.parse(await readFile(join(dir, data.id + ".json"), "utf8"));
      }
      await wait(8);
    }
    assert.fail("job timed out");
  }
  return { data, work, calls, finish };
}
test("重复提交只制作一次；六张拼版产出22格；画面异常逐镜保留", async (t) => {
  const { data, work, calls, finish } = await setup(t, {
    review: async (j, h, images) =>
      images ? [{ index: 6, reason: "场景偏差" }] : [],
  });
  await Promise.all([work(data), work(data)]);
  const j = await finish();
  assert.equal(j.phase, "inspect");
  assert.equal(j.panels.length, 22);
  assert.deepEqual(calls, [0, 1, 2, 3, 4, 5]);
  assert.equal(j.issues[0].index, 6);
  assert.equal((await work(data)).phase, "inspect");
});
test("缺乏来源停止写稿，剧本被标记则不花图片额度", async (t) => {
  const a = await setup(t, {
    research: async () => {
      throw Error("资料不足");
    },
  });
  await a.work(a.data);
  assert.equal((await a.finish()).error, "资料不足");
  const b = await setup(t, {
    review: async () => [{ index: 8, reason: "功效无依据" }],
  });
  await b.work(b.data);
  assert.equal((await b.finish()).phase, "revise");
  assert.equal(a.calls.length + b.calls.length, 0);
});
test("暂停后只续作未完成的画面，裁图失败时复用已保存的拼版", async (t) => {
  let fail = true;
  const a = await setup(t, {
    split: async (id, k) => {
      if (k === 2 && fail) {
        fail = false;
        throw Error("切图异常");
      }
      return Array(k === 5 ? 2 : 4).fill(id);
    },
  });
  await a.work(a.data);
  const j = await a.finish();
  assert.equal(j.phase, "paused");
  assert.equal(j.panels.length, 8);
  await a.work({ id: j.id, op: "resume" });
  assert.equal((await a.finish()).phase, "done");
  assert.deepEqual(a.calls, [0, 1, 2, 3, 4, 5]);
});
test("在途请求暂停后不再提交下一张，用户确认后才续作", async (t) => {
  let release, first;
  const started = new Promise((resolve) => {
    first = resolve;
  });
  const hold = new Promise((resolve) => {
    release = resolve;
  });
  const sent = [];
  const a = await setup(t, {
    sheet: async (j, h, k) => {
      sent.push(k);
      first();
      await hold;
      return "sample";
    },
  });
  await a.work(a.data);
  await started;
  await a.work({ op: "pause", id: a.data.id });
  release();
  const j = await a.finish();
  assert.equal(j.phase, "paused");
  assert.deepEqual(sent, [0]);
  assert.equal(j.panels.length, 4);
  await a.work({ op: "resume", id: j.id });
  assert.equal((await a.finish()).phase, "done");
  assert.deepEqual(sent, [0, 1, 2, 3, 4, 5]);
});
test("新建51秒任务用写实银发岚博士参考图，旧任务续跑仍用旧版不改历史", async (t) => {
  const { castRef } = await import("../orbit.mjs");
  const a = await setup(t);
  await a.work(a.data);
  const j = await a.finish();
  assert.equal(j.castVersion, 2);
  const fresh = castRef(j);
  assert.equal(fresh.image, "public/orbit-lan.png");
  assert.match(fresh.identity, /银白短发向后梳/);
  assert.match(fresh.identity, /尖长耳/);
  assert.ok(!fresh.identity.includes("无发"));
  // 旧任务无 castVersion：参考图与身份描述保持旧版
  const legacy = castRef({ id: j.id });
  assert.equal(legacy.image, "public/orbit.png");
  assert.match(legacy.identity, /无发/);
  // 旧任务续跑不被升级
  const dir = await mkdtemp(join(tmpdir(), "orbit-legacy-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const photo = randomUUID() + ".jpg";
  await writeFile(join(dir, photo), "test");
  const oldId = randomUUID();
  const oldJob = {
    id: oldId,
    model: "test",
    photo,
    created: Date.now() - 86400000,
    phase: "paused",
    sheets: [],
    panels: [],
  };
  const before = JSON.stringify(oldJob);
  await writeFile(join(dir, oldId + ".json"), before);
  const work = orbitQueue(
    dir,
    { media: (id) => join(dir, id) },
    {
      models: () => ["test"],
      research: async () => info,
      write: async (job) => {
        assert.equal(castRef(job).image, "public/orbit.png");
        return example();
      },
      review: async (job) => {
        assert.match(castRef(job).identity, /无发/);
        return [];
      },
      sheet: async (job, h, k) => {
        assert.equal(castRef(job).image, "public/orbit.png");
        return "sheet" + k;
      },
      split: async (id, k) => Array(k === 5 ? 2 : 4).fill(id),
    },
  );
  await work({ op: "resume", id: oldId });
  for (let k = 0; k < 500; k++) {
    const s = await work({ op: "status", id: oldId });
    if (s.phase === "done") break;
    await wait(8);
  }
  const after = JSON.parse(await readFile(join(dir, oldId + ".json"), "utf8"));
  assert.equal(after.phase, "done");
  assert.equal(after.castVersion, undefined);
  assert.equal(after.created, oldJob.created);
});
test("新版牙膏任务：分镜页带商品图与干净末帧，clean即首帧，无商品窗字卡", async (t) => {
  const { heldFoam } = await import("../orbit.mjs");
  const { focus, direct } = await import("../staging.mjs");
  const foamInfo = focus({
    name: "薄荷牙膏",
    claims: "白管",
    topics: [{ fact: "纸巾吸水" }],
  });
  assert.equal(heldFoam({ castVersion: 2, info: foamInfo }), true);
  assert.equal(heldFoam({ info: foamInfo }), false);
  assert.equal(heldFoam({ castVersion: 2, info }), false);
  const dir = await mkdtemp(join(tmpdir(), "orbit-held-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const photo = randomUUID() + ".jpg";
  await writeFile(join(dir, photo), "img");
  const sheetRefs = [];
  const splitNative = [];
  const play = {
    layout: "held",
    setting: "浴室",
    panels: direct(beats, true, true),
    dialogue: [],
  };
  const work = orbitQueue(
    dir,
    { media: (id) => join(dir, id) },
    {
      models: () => ["test"],
      research: async () => foamInfo,
      write: async () => play,
      review: async () => [],
      sheet: async (j, h, k) => {
        assert.equal(j.play.layout, "held");
        // 页间干净末帧：k>1 时 clean 已含前页全部帧
        if (k > 1) assert.equal(j.clean.length, k * 4);
        sheetRefs.push(k);
        return "sheet" + k;
      },
      split: async (id, k, h, native) => {
        splitNative.push(native);
        return Array(k === 5 ? 2 : 4)
          .fill(0)
          .map(() => randomUUID() + ".jpg");
      },
    },
  );
  const id = randomUUID();
  await work({ op: "create", id, model: "test", photo });
  let j;
  for (let k = 0; k < 250; k++) {
    j = await work({ op: "status", id });
    if (["done", "paused"].includes(j.phase)) break;
    await wait(8);
  }
  await wait(12);
  j = JSON.parse(await readFile(join(dir, id + ".json"), "utf8"));
  assert.equal(j.phase, "done", j.error);
  assert.deepEqual(sheetRefs, [0, 1, 2, 3, 4, 5]);
  assert.ok(splitNative.every((n) => n === true), "held 用原比例干净切帧");
  assert.equal(j.panels.length, 22);
  assert.deepEqual(j.clean, j.panels, "clean 与最终分镜一致，可直接作视频首帧");
  assert.ok(j.play.panels.every((p) => p.props), "逐镜物品状态已持久化");
});
test("held 每页参考图含商品原图与前页干净末帧；旧inset页不带商品图", async () => {
  const { sheetRefs } = await import("../orbit.mjs");
  const { direct } = await import("../staging.mjs");
  const h = { media: (x) => "M:" + x };
  const panels = direct(beats, true, true);
  const clean = Array.from({ length: 12 }, (_, i) => "c" + i + ".jpg");
  const held = {
    castVersion: 2,
    photo: "sku.jpg",
    clean,
    panels: clean.slice(),
    play: { layout: "held", panels },
  };
  for (const k of [0, 1, 2, 3]) {
    // clean 只含已完成页，模拟真实进度
    const j = { ...held, clean: clean.slice(0, k * 4), panels: clean.slice(0, k * 4) };
    const files = sheetRefs(j, k, h);
    assert.equal(files[0], "public/orbit-lan.png");
    assert.equal(files[1], "M:sku.jpg", "held 每页都传同一商品图");
    if (k > 1)
      assert.equal(files.at(-1), "M:" + clean[k * 4 - 1], "末参考=前页干净末帧");
  }
  // 旧 inset：无商品图，右下留给后期
  const inset = {
    castVersion: 2,
    photo: "sku.jpg",
    clean,
    panels: clean.slice(),
    play: { layout: "inset", panels: direct(beats, true) },
  };
  for (const k of [0, 2])
    assert.ok(!sheetRefs(inset, k, h).includes("M:sku.jpg"));
  // 旧任务（无 castVersion）用旧参考图
  const legacy = { ...held, castVersion: undefined };
  assert.equal(sheetRefs(legacy, 0, h)[0], "public/orbit.png");
});
