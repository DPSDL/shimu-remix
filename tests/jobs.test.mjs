import test from "node:test";
import assert from "node:assert/strict";
import {
  schedule,
  estimate,
  planFor,
  applyPlan,
  fileName,
} from "../public/jobs.mjs";
import { entryName } from "../factory.mjs";
const refs = Array.from({ length: 3 }, (_, i) => ({
  name: "参考" + i + ".mp4",
  duration: 10,
  rhythm: { anchors: [0, 2, 4], style: "palette" },
}));
const products = Array.from({ length: 10 }, (_, i) => ({
  id: i,
  title: "产品" + i,
  facts: "翻盖",
}));
const tasks = schedule(refs, products, 3);
const b = { refs, products, tasks, mode: "muse", model: "gpt", audit: true };
test("3×10×3 生成90个独立文件，每个镜头锁定同一商品", () => {
  assert.equal(tasks.length, 90);
  assert.equal(new Set(tasks.map((t) => entryName(fileName(b, t)))).size, 90);
  for (const task of tasks) {
    const p = planFor(b, task);
    assert.ok(p.shots.every((s) => s.clip.id === task.product));
  }
});
test("估算区分模型调用、视频任务和实际申请秒数，续做跳过成功步骤", () => {
  assert.deepEqual(estimate(b, tasks), {
    videos: 90,
    gpt: 180,
    muse: 270,
    seconds: 1440,
  });
  const t = { ...tasks[0], plan: {}, clips: [{ id: "done" }] };
  assert.deepEqual(estimate(b, [t]), {
    videos: 1,
    gpt: 1,
    muse: 2,
    seconds: 11,
  });
  assert.deepEqual(estimate(b, [{ ...t, audit: [], raw: "id" }]), {
    videos: 1,
    gpt: 0,
    muse: 0,
    seconds: 0,
  });
});
test("三个版本有独立开场和不同色卡方案", () => {
  const projects = tasks
    .filter((t) => !t.product && !t.ref)
    .map((t) => applyPlan(planFor(b, t)));
  assert.equal(new Set(projects.map((p) => p.shots[0].caption)).size, 3);
  assert.equal(new Set(projects.map((p) => p.shots[1].caption)).size, 3);
  assert.equal(new Set(projects.map((p) => p.shots[0].action)).size, 3);
});
test("压缩包只写入分组视频，拒绝越界路径", () => {
  for (const s of [
    "../a/b.mp4",
    "A/../x.mp4",
    "/x/y.mp4",
    "a/b/c.html",
    "foo/bar/x/qq.mp4",
  ])
    assert.throws(() => entryName(s));
  assert.throws(() => schedule([], products, 2));
  assert.throws(() => schedule(refs, products, 0));
});
