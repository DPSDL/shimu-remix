import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { runSheets } from "../match.mjs";
import { repairInputs, repairShots } from "../repair.mjs";

function job(n) {
  return {
    shots: Array.from({ length: n }, (_, i) => ({ anchor: "old" + i, keys: [i * 30] })),
    review: { warnings: Array.from({ length: n }, (_, i) => ({ index: i + 1, reason: "错配" })) },
  };
}

test("跨任务修复最多三路，乱序返回仍按原镜号复审", async () => {
  let active = 0, peak = 0;
  const run = async (j) => {
    await repairShots(j, {}, async () => {}, {
      edit: async (_, i) => {
        peak = Math.max(peak, ++active);
        await wait(i === 1 ? 20 : 2);
        active--;
        return "new" + i;
      },
      check: async (trial, d, frame, focus) => {
        assert.deepEqual(focus.map((w) => w.index), [1, 2, 3, 4]);
        assert.deepEqual(trial.shots.map((s) => s.anchor), ["new1", "new2", "new3", "new4"]);
        assert.equal(j.shots[0].anchor, "old0");
        return [];
      },
    });
    assert.equal(j.repairs.length, 4);
  };
  await Promise.all([run(job(4)), run(job(4))]);
  assert.equal(peak, 3);
});

test("修复失败停止派发，等待在途候选落盘，恢复不重复请求", async () => {
  const j = job(5), calls = [];
  const deps = {
    edit: async (_, i) => {
      calls.push(i);
      if (i === 1) throw Error("timeout");
      await wait(10);
      return String(i);
    },
    check: async () => [],
  };
  await assert.rejects(repairShots(j, {}, async () => {}, deps), /timeout/);
  assert.deepEqual(j.repairs.map((a) => a.status), ["sent", "candidate", "candidate"]);
  await repairShots(j, {}, async () => {}, deps);
  assert.deepEqual(calls, [1, 2, 3, 4, 5]);
  assert.equal(j.shots[0].anchor, "old0");
});

test("角色与场景都已有参考才并行编辑，部分恢复不会使用旧参考", async () => {
  const stages = ["ax", "ay", "bx", "by"].map(([scene, cast], i) => ({
    i, group: Array.from({length: 4}, () => ({ flow: { scene, cast } })),
  }));
  const j = { continuity: true, shots: stages.flatMap((x) => x.group) };
  j.shots[0].anchor = "partial";
  const finished = [];
  await runSheets(stages, j, async ({ i }) => {
    if (i === 1 || i === 2) assert.deepEqual(finished, [0]);
    if (i === 3) assert.deepEqual(finished, [0, 2, 1]);
    await wait(i === 1 ? 15 : 1);
    finished.push(i);
  });
  assert.equal(finished.length, 4);
});

test("乱序告警只解码一次，商品只缩放一次，不为看不清的镜头抽帧", async () => {
  const j = job(3), calls = [];
  j.review.warnings.reverse();
  j.review.warnings[1].kind = "unverified";
  j.photos = ["a", "b"];
  j.ratio = 0.6;
  const assets = await repairInputs(j, {
    run: async (_, args) => calls.push(args), input: (x) => [x], media: (x) => x,
  }, "tmp");
  assert.equal(calls.length, 3);
  assert.match(calls[0].join(" "), /eq\(n,0\)\+eq\(n,60\)/);
  assert.equal(assets.source(j.shots[2]), "tmp/source2.jpg");
});
