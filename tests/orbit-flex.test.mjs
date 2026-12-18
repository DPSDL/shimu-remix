import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { orbitQueue } from "../orbit.mjs";
import { draft, scheduleDraft } from "../orbit-flex.mjs";
import { planSegments, cleanShots } from "../orbit-film.mjs";
import { readDialogue, turnPlan } from "../orbit-cut.mjs";
const info = {
  name: "洗发水",
  topics: [{ title: "原文", fact: "泡沫原理", quote: "示例" }],
};
const raw = () => ({
  seconds: 30,
  shots: Array.from({ length: 7 }, (_, i) => ({
    line: i === 2 ? "" : i % 2 ? "先看这张标签。" : "洗发水泡泡越多越好？",
    role: i % 2 ? "岚博士" : "阿禾",
    action: "指向瓶身" + i,
  })),
});
const h = { frame: async () => "photo" };
for (const duration of [15, 30, 60, "auto"])
  test("动态时间轴 " + duration, () => {
    const p = scheduleDraft(raw(), info, duration);
    const shots = p.panels.map((x) => ({
      ...x,
      seconds: (x.to - x.from) / 30,
      episodeSeconds: p.seconds,
    }));
    assert.equal(p.dialogue.length, 6);
    assert.equal(p.experiment, "");
    assert.equal(p.topic, 1);
    const windows = turnPlan(p.dialogue, shots);
    assert.equal(
      windows.reduce((n, t) => n + t.frames, 0),
      p.seconds * 30,
    );
    const segs = planSegments(shots, p.dialogue);
    assert.equal(segs.length, duration === 60 ? 2 : 1);
    assert.ok(segs.every((s) => s.seconds <= 30));
    if (duration === 60) assert.ok(p.dialogue.some((t) => t.from === 900));
  });
test("只修改问题镜，保护其余对白；来源不猜测", async () => {
  const j = {
    info,
    draft: raw(),
    scriptIssues: [{ index: 3, reason: "外观与对白不符" }],
    duration: 30,
  };
  const p = await draft(j, h, "", async (m, n, p, d) => {
    assert.deepEqual(d.targets, [3]);
    return { shots: [{ ...raw().shots[2], action: "展示品名" }] };
  });
  assert.equal(p.panels[2].action, "展示品名");
  assert.equal(p.panels[3].action, "指向瓶身3");
  assert.throws(
    () => scheduleDraft(raw(), { topics: [{}, {}] }, 15),
    /来源序号/,
  );
});
async function setup(t, overrides = {}) {
  const dir = await mkdtemp(join(tmpdir(), "flex-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const data = {
    op: "create",
    id: randomUUID(),
    photo: randomUUID() + ".png",
    duration: 30,
    model: "stub",
  };
  await writeFile(join(dir, data.photo), "image");
  const work = orbitQueue(
    dir,
    { media: (id) => join(dir, id) },
    {
      research: async () => info,
      models: () => ["stub"],
      draft: async () => scheduleDraft(raw(), info, 30),
      editor: async () => [],
      review: async () => [],
      sheet: async () => randomUUID() + ".jpg",
      split: async (id, k, h, n, count) =>
        Array.from({ length: count }, () => randomUUID() + ".jpg"),
      ...overrides,
    },
  );
  const run = async (opts = {}) => {
    await work({ ...data, ...opts });
    for (let i = 0; i < 200; i++) {
      await delay(10);
      let j = JSON.parse(await readFile(join(dir, data.id + ".json")));
      if (["done", "paused", "revise", "inspect", "blocked"].includes(j.phase))
        return j;
    }
    throw Error("timeout");
  };
  return { dir, run, data, work };
}
test("轻微问题保留建议，局部修正后动态镜数贯穿成片入口", async (t) => {
  let calls = 0;
  const { dir, run } = await setup(t, {
    review: async (j, h, visual) =>
      visual
        ? [{ kind: "minor", index: 4, reason: "构图略偏" }]
        : calls++
          ? []
          : [{ kind: "fact", index: 2, reason: "事实无依据" }],
  });
  const j = await run();
  assert.equal(j.phase, "done");
  assert.equal(j.repairs, 1);
  assert.equal(j.advice.length, 1);
  assert.equal(j.clean.length, 7);
  const list = await cleanShots(dir, j.id);
  assert.equal(list.length, 7);
  const { dialogue } = await readDialogue(dir, j.id);
  assert.equal(
    turnPlan(dialogue, list).at(-1).from +
      turnPlan(dialogue, list).at(-1).frames,
    900,
  );
});
test("三次修正上限，无据承诺即使标轻微也不出图", async (t) => {
  let calls = 0;
  const { run } = await setup(t, {
    review: async () => {
      calls++;
      return [{ index: 1, kind: "minor", reason: "虚构功效" }];
    },
  });
  const j = await run();
  assert.equal(j.phase, "revise");
  assert.equal(calls, 4);
  assert.equal(j.panels.length, 0);
});
test("结果未知不重发，旧任务可以复用资料切换自适应", async (t) => {
  let count = 0;
  const { run } = await setup(t, {
    write: async () => {
      throw Error("旧格式");
    },
    draft: async () => {
      if (!count++) throw Error("请求超时");
      return scheduleDraft(raw(), info, 30);
    },
  });
  assert.equal((await run({ duration: undefined })).phase, "paused");
  const j = await run({ op: "resume" });
  assert.equal(j.phase, "paused");
  assert.equal(count, 1);
  assert.equal((await run({ op: "resume" })).phase, "done");
});
test("有风险的画面不得从审片入口绕过", async (t) => {
  const { run, work, data } = await setup(t, {
    review: async (j, h, d) =>
      d ? [{ kind: "unsafe", index: 1, reason: "危险动作" }] : [],
  });
  const j = await run();
  assert.equal(j.phase, "blocked");
  await assert.rejects(
    work({ ...data, op: "auditConfirm", index: 1, confirmed: true }),
  );
});
test("自动科普不再接受15秒5镜51字", async () => {
  const input = raw();
  input.seconds = 15;
  input.shots = input.shots.slice(0, 5);
  [
    "洗头的泡沫，全靠手搓吧？",
    "你倒是把功劳全揽了。",
    "洗发水里的表面活性剂也帮忙起泡。",
    "那谁负责清洁？",
    "它也参与清洁，详情点开看。",
  ].forEach((line, i) => (input.shots[i].line = line));
  await assert.rejects(
    draft({ duration: "auto", info }, h, "", async () => input),
    /30.*60/,
  );
});
test("独立编剧连续退回则停止，未绘图", async (t) => {
  let reviews = 0;
  const { run } = await setup(t, {
    editor: async () => {
      reviews++;
      return [{ index: 0, reason: "缺少追问，结尾硬卖" }];
    },
  });
  const j = await run();
  assert.equal(j.phase, "revise");
  assert.equal(j.panels.length, 0);
  assert.equal(reviews, 4);
});
import { editorialReview } from "../orbit-flex.mjs";
test("独立审核单独请求、不带写稿自评、逐项返回；不完整不能通过", async () => {
  const j = { duration: "auto", info, model: "stub" };
  const p = {
    ...raw(),
    ideas: ["头发", "洗头", "瓶子"],
    choice: "头发",
    shots: Array.from({ length: 10 }, (_, i) => ({
      role: i % 2 ? "阿禾" : "岚博士",
      line: "洗发水的泡沫为什么能一直挂在手上？",
      action: "看向泡沫",
    })),
  };
  j.play = await draft(j, h, "", async () => p);
  const ask = async (m, name, prompt, data, schema) => {
    assert.equal(name, "orbit_editor");
    assert.equal(data.choice, undefined);
    const r = { summary: "没看到使用" };
    for (const k of schema.required.slice(1))
      r[k] = { pass: true, index: 0, reason: "有依据" };
    r.demo = { pass: false, index: 3, reason: "只有摆拍" };
    return r;
  };
  assert.deepEqual(await editorialReview(j, ask), [
    { index: 3, reason: "商品使用：只有摆拍" },
  ]);
  await assert.rejects(
    editorialReview(j, async () => ({ summary: "好" })),
    /不完整/,
  );
});
test("编剧服务超时后恢复不重做已通过的事实审核", async (t) => {
  let facts = 0,
    edits = 0;
  const { run } = await setup(t, {
    review: async (j, h, visual) => {
      if (!visual) facts++;
      return [];
    },
    editor: async () => {
      if (!edits++) throw Error("超时");
      return [];
    },
  });
  assert.equal((await run()).phase, "paused");
  assert.equal((await run({ op: "resume" })).phase, "done");
  assert.equal(facts, 1);
  assert.equal(edits, 2);
});
