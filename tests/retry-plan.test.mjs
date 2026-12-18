import test from "node:test";
import assert from "node:assert/strict";
import { chains, retryPlan } from "../continuity.mjs";

function job(frames) {
  return {
    videoModel: "muse-video-2.0",
    shots: frames.map((frames, i) => ({
      frames, failed: !i, flow: { link: i ? "continue" : "scene", start:"", end:"" },
    })),
    plan: { shots: frames.map(() => ({ action: "开瓶" })) },
  };
}

test("只拆明确失败段，不动后续已付费组，镜头和帧数守恒", () => {
  const j = job([210,210,225,225,210]);
  j.shots[4].clip = { id:"ok" };
  const plan = retryPlan(j);
  assert.deepEqual(plan, {cuts:[2], failed:4, seconds:[29]});
  assert.deepEqual(chains(j.shots,j).flat().map(g=>g.frames),[870,210]);
  j.retryCuts = plan.cuts;
  assert.deepEqual(chains(j.shots,j).flat().map(g=>[g.index,g.frames]),[[0,420],[2,450],[4,210]]);
  assert.deepEqual(retryPlan(j).cuts,[]);
});

test("不增加取整秒数，不拆过短段、已有短片、未知或旧版任务", () => {
  for (const frames of [[435,435],[149,600],[300]]) assert.deepEqual(retryPlan(job(frames)).cuts,[]);
  const j=job([300,300]);
  j.shots[0].shortClip={id:"short"};
  assert.deepEqual(retryPlan(j).cuts,[]);
  delete j.shots[0].shortClip;
  j.shots[0].remote="remote";
  j.shots[0].failed=false;
  assert.deepEqual(retryPlan(j),{cuts:[],failed:0,seconds:[]});
  j.shots[0].failed=true;
  delete j.videoModel;
  assert.deepEqual(retryPlan(j).cuts,[]);
});

test("另一窗口已更新任务，拒绝旧确认且不改文件", async (t) => {
  const { mkdir, writeFile, readFile, unlink } = await import("node:fs/promises");
  const { randomUUID } = await import("node:crypto");
  const { match } = await import("../match.mjs");
  const id = randomUUID();
  const path = ".data/match-" + id + ".json";
  await mkdir(".data", { recursive: true });
  const j = { id, ...job([150, 150]), state: "partial" };
  await writeFile(path, JSON.stringify(j), { flag: "wx" });
  t.after(() => unlink(path));
  const { retryPlan: plan } = await match({ op: "status", id }, {});
  assert.ok(plan.revision);
  j.shots[0].token = randomUUID();
  const newer = JSON.stringify(j);
  await writeFile(path, newer);
  await assert.rejects(match({ op: "retry", id, revision: plan.revision }, {}), /任务已变化/);
  assert.equal(await readFile(path, "utf8"), newer);
});
