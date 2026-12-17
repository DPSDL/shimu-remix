import test from "node:test";
import assert from "node:assert/strict";
import { repairShots, bounds } from "../repair.mjs";
const job = () => ({
  shots: Array.from({ length: 11 }, (_, i) => ({ anchor: "old-" + (i + 1) })),
  review: {
    warnings: [5, 9, 11, 5].map((index) => ({ index, reason: "差异" + index })),
    dynamic: false,
  },
  preview: { id: "old" },
});
const save = async () => {};
test("只修复被标记的镜头，复审通过后才替换，第二轮仅处理未通过的镜头", async () => {
  const j = job(),
    calls = [];
  const before = structuredClone(j.shots);
  let count = 0;
  await repairShots(j, {}, save, {
    edit: async (j, i) => {
      calls.push(i);
      return "new-" + i;
    },
    check: async (trial, dynamic, frame, focus) => {
      assert.equal(dynamic, false);
      assert.equal(j.shots[10].anchor, "old-11");
      assert.equal(trial.shots[10].anchor, "new-11");
      assert.deepEqual(
        focus.map((x) => x.index),
        count ? [11] : [5, 9, 11],
      );
      return count++ ? [] : [{ index: 11, reason: "倒影仍是旧商品" }];
    },
  });
  assert.deepEqual(calls, [5, 9, 11, 11]);
  assert.deepEqual(j.review.warnings, []);
  assert.equal(j.preview, undefined);
  for (const [i, s] of before.entries())
    if (!calls.includes(i + 1)) assert.deepEqual(j.shots[i], s);
  assert.equal(j.repairs.filter((a) => a.status === "passed").length, 3);
});
test("复审异常从候选继续，已发出的请求不重发", async () => {
  const j = job();
  let calls = 0;
  const edit = async () => String(++calls);
  await assert.rejects(
    repairShots(j, {}, save, {
      edit,
      check: async () => [{ index: 1, reason: "越界" }],
    }),
  );
  assert.deepEqual(j.shots, job().shots);
  await repairShots(j, {}, save, { edit, check: async () => [] });
  assert.equal(calls, 3);
  assert.deepEqual(j.review.warnings, []);
});
test("失败上限跨任务恢复保留，不自动放行或覆盖原图", async () => {
  const j = job();
  let calls = 0;
  const deps = {
    edit: async () => String(++calls),
    check: async (j, d, h, focus) => focus,
  };
  await repairShots(j, {}, save, deps);
  await repairShots(j, {}, save, deps);
  assert.equal(calls, 6);
  assert.equal(j.review.warnings.length, 3);
  assert.deepEqual(j.shots, job().shots);
});
test("暂停后不继续提交，恢复不会重复生成候选", async () => {
  const j = job();
  let calls = 0;
  const edit = async () => {
    if (!calls) j.pause = true;
    return String(++calls);
  };
  await repairShots(j, {}, save, { edit, check: async () => [] });
  assert.equal(calls, 1);
  j.pause = false;
  await repairShots(j, {}, save, { edit, check: async () => [] });
  assert.equal(calls, 3);
});
test("不改已交付的视频，动态复查不重复发起视频请求", async () => {
  const j = job();
  j.shots[0].remote = "abc";
  await assert.rejects(repairShots(j, {}, save), /已有视频/);
  j.review.dynamic = true;
  await repairShots(j, {}, save, {
    edit: async () => assert.fail(),
    check: async (j, d) => {
      assert.equal(d, true);
      return [];
    },
  });
  assert.equal(j.shots[0].remote, "abc");
  assert.deepEqual(j.review.warnings, []);
});
test("画中画区域限制在画面内，像素取偶数", () => {
  assert.deepEqual(
    bounds({ left: 30, top: 210, right: 560, bottom: 735 }, 432, 768),
    { x: 12, y: 162, width: 230, height: 402 },
  );
  assert.throws(() =>
    bounds({ left: -1, top: 0, right: 1200, bottom: 800 }, 432, 768),
  );
});
test("部署后只取回已提交任务，不创建同组或下一组视频", async () => {
  const { animate } = await import("../match.mjs");
  const j = {
    shots: [0, 1, 2].map((i) => ({
      anchor: "a" + i,
      token: String(i),
      frames: 120,
    })),
    brief: "商品",
    ratio: 0.6,
    plan: { shots: [0, 1, 2].map(() => ({ action: "抬手", line: "你好" })) },
  };
  j.shots[0].remote = "remote";
  const calls = [];
  await animate(
    j,
    {},
    async (task) => {
      calls.push([task.op, task.token]);
      return { status: "succeeded", clip: { id: "saved", duration: 5 } };
    },
    save,
    true,
  );
  assert.deepEqual(calls, [["poll", "0"]]);
  assert.equal(j.shots[0].clip.id, "saved");
  assert.equal(j.shots[1].clip, undefined);
});
test("连续长段动态复审抽查镜内四分点，镜号偏移保留", async (t) => {
  const { checkContinuity } = await import("../ai.mjs");
  const { mkdtemp, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const cwd = process.cwd(),
    old = global.fetch;
  const dir = await mkdtemp(tmpdir() + "/shimu-qa-");
  t.after(async () => {
    process.chdir(cwd);
    global.fetch = old;
    await rm(dir, { recursive: true, force: true });
  });
  process.chdir(dir);
  await writeFile(".env", "OPENAI_API_KEY=test\nSHIMU_MODEL=gpt-test\n");
  global.fetch = async (url, o) => {
    const b = JSON.parse(o.body);
    assert.match(b.instructions, /实际视频使用连续长段/);
    assert.doesNotMatch(b.input[0].content.at(-1).text, /检查原片画中画版式/);
    return Response.json({
      status: "completed",
      output: [{ content: [{ type: "output_text", text: '{"warnings":[]}' }] }],
    });
  };
  const frames = [];
  const j = {
    model: "gpt-test",
    intent: { lead: 0, products: [], style: "story" },
    photos: [],
    shots: [
      {
        frames: 120,
        anchor: "a",
        clip: {
          id: "v",
          offset: 120,
          groupFrames: 300,
          duration: 10,
          realtime: true,
        },
      },
    ],
  };
  await checkContinuity(
    j,
    true,
    async (id, t) => {
      if (id === "v") frames.push(t);
      return "image";
    },
    [{ index: 1, reason: "核对动作" }],
  );
  assert.equal(frames.length, 5);
  assert.equal(frames[0], 4);
  assert.ok(frames[2] > 5.9 && frames[2] < 6);
  assert.ok(frames.at(-1) < 8);
});
