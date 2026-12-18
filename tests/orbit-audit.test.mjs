import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { beats, orbitQueue, auditApply } from "../orbit.mjs";
import { cleanShots, orbitFilm } from "../orbit-film.mjs";

const mediaId = () => randomUUID() + ".jpg";
const reasons = [
  { index: 5, reason: "首帧已拿起，缺少空手起点" },
  { index: 6, reason: "盖已打开且有蓝色箭头" },
  { index: 9, reason: "盖已扣紧，缺少扣盖起点" },
];
function inspectJob(id) {
  const clean = beats.map(mediaId);
  return {
    id,
    phase: "inspect",
    scriptOK: true,
    scriptIssues: [],
    issues: reasons.map((w) => ({ ...w })),
    panels: clean.slice(),
    clean,
    play: {
      layout: "held",
      title: "牙膏起泡",
      panels: beats.map((b) => ({
        ...b,
        action: "动作" + b.index,
        camera: "中景",
      })),
      dialogue: [],
    },
  };
}
async function setup(t, job) {
  const root = await mkdtemp(join(tmpdir(), "orbit-audit-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, "orbit");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, job.id + ".json"), JSON.stringify(job));
  for (const p of job.clean) await writeFile(join(root, p), "img");
  const work = orbitQueue(
    dir,
    { media: (id) => join(root, id) },
    {
      // 审片全程离线：任何模型/绘图调用都直接失败。
      models: () => ["test"],
      research: async () => assert.fail("审片不得调用检索"),
      write: async () => assert.fail("审片不得写稿"),
      review: async () => assert.fail("审片不得调用核对模型"),
      sheet: async () => assert.fail("审片不得画图"),
      split: async () => assert.fail("审片不得切图"),
    },
  );
  const read = () =>
    readFile(join(dir, job.id + ".json"), "utf8").then(JSON.parse);
  return { root, dir, work, read };
}

test("审片门槛：仅剧本通过、22干净图、inspect且有问题的任务可进入", async () => {
  const j = inspectJob(randomUUID());
  auditApply(j, { op: "auditConfirm", index: 1, confirmed: true });
  assert.equal(j.audit.ready, true);
  assert.equal(j.phase, "inspect", "未全部确认不改变阶段");
  const bad = inspectJob(randomUUID());
  bad.scriptOK = false;
  assert.throws(
    () => auditApply(bad, { op: "auditConfirm", index: 1, confirmed: true }),
    /需剧本通过/,
  );
  const few = inspectJob(randomUUID());
  few.clean = few.clean.slice(0, 21);
  assert.throws(
    () => auditApply(few, { op: "auditConfirm", index: 1, confirmed: true }),
    /需剧本通过/,
  );
  const done = inspectJob(randomUUID());
  done.phase = "done";
  done.issues = [];
  assert.throws(
    () => auditApply(done, { op: "auditConfirm", index: 1, confirmed: true }),
    /仅画面待核对/,
  );
});

test("首帧只能来自本任务另一镜，选择与确认持久化，原件与问题全保留", async (t) => {
  const job = inspectJob(randomUUID());
  const { work, read } = await setup(t, job);
  await assert.rejects(
    work({ op: "auditPick", id: job.id, index: 5, from: 5 }),
    /另一镜/,
  );
  await assert.rejects(
    work({ op: "auditPick", id: job.id, index: 5, from: 23 }),
    /另一镜/,
  );
  await assert.rejects(
    work({ op: "auditPick", id: job.id, index: 0, from: 3 }),
    /镜号/,
  );
  await work({ op: "auditPick", id: job.id, index: 5, from: 3 });
  let j = await read();
  assert.equal(j.audit.shots[5].pick.from, 3);
  assert.equal(j.audit.shots[5].pick.image, job.clean[2]);
  assert.equal(j.audit.shots[5].confirmed, false, "换图后需重新确认");
  assert.deepEqual(j.clean, job.clean, "原干净图不变");
  assert.deepEqual(j.panels, job.panels, "原分镜不变");
  assert.deepEqual(j.issues, reasons, "问题记录不变");
  assert.equal(j.scriptOK, true);
  assert.equal(j.phase, "inspect");
  await work({ op: "auditConfirm", id: job.id, index: 5, confirmed: true });
  j = await read();
  assert.equal(j.audit.shots[5].confirmed, true);
  assert.ok(j.audit.shots[5].confirmedAt > 0);
  // 换图会撤销该镜确认
  await work({ op: "auditPick", id: job.id, index: 5, from: 4 });
  j = await read();
  assert.equal(j.audit.shots[5].confirmed, false);
  // 恢复原图同样撤销确认
  await work({ op: "auditKeep", id: job.id, index: 5 });
  j = await read();
  assert.equal(j.audit.shots[5].pick, undefined);
  assert.equal(j.audit.shots[5].confirmed, false);
  // 22镜全部明确确认后进入 audited；撤销一镜回到 inspect
  for (let i = 1; i <= 22; i++)
    await work({ op: "auditConfirm", id: job.id, index: i, confirmed: true });
  j = await read();
  assert.equal(j.phase, "audited");
  assert.ok(j.audit.completed > 0);
  assert.deepEqual(j.issues, reasons, "确认后问题仍保留，不伪造通过");
  // 刷新回读：status 必须保留 audited，不得误判为服务中断 paused
  const back = await work({ op: "status", id: job.id });
  assert.equal(back.phase, "audited");
  assert.equal(back.error, undefined);
  assert.equal((await read()).phase, "audited");
  const again = await work({ op: "status", id: job.id });
  assert.equal(again.phase, "audited", "重复回读稳定");
  await work({ op: "auditConfirm", id: job.id, index: 7, confirmed: false });
  j = await read();
  assert.equal(j.phase, "inspect");
  assert.equal(j.audit.completed, undefined);
  assert.equal(j.audit.shots[7].confirmedAt, undefined);
});

test("审片成片取换选首帧并带标记；未全部确认拒绝；done路径不变", async (t) => {
  const job = inspectJob(randomUUID());
  const { dir } = await setup(t, job);
  await assert.rejects(cleanShots(dir, job.id), /尚未通过检查/);
  auditApply(job, { op: "auditPick", index: 5, from: 3 });
  for (let i = 1; i <= 22; i++)
    auditApply(job, { op: "auditConfirm", index: i, confirmed: true });
  await writeFile(join(dir, job.id + ".json"), JSON.stringify(job));
  const shots = await cleanShots(dir, job.id);
  assert.equal(shots.length, 22);
  assert.equal(shots[4].image, job.clean[2], "第5镜换用第3镜首帧");
  assert.equal(shots[4].auditPickFrom, 3);
  assert.equal(shots[5].image, job.clean[5], "其余镜仍用原首帧");
  assert.equal(shots[4].auditReason, reasons[0].reason);
  assert.equal(shots[8].auditReason, reasons[2].reason);
  assert.equal(shots[0].auditReason, undefined);
  // 撤销一镜确认后拒绝出片
  auditApply(job, { op: "auditConfirm", index: 2, confirmed: false });
  await writeFile(join(dir, job.id + ".json"), JSON.stringify(job));
  await assert.rejects(cleanShots(dir, job.id), /22镜全部明确确认/);
});

test("orbit-film 审片任务：创建即带待复核标记，免费预览透传标记，付费仍需确认", async (t) => {
  const job = inspectJob(randomUUID());
  const { root, dir } = await setup(t, job);
  auditApply(job, { op: "auditPick", index: 5, from: 3 });
  auditApply(job, { op: "auditPick", index: 6, from: 5 });
  auditApply(job, { op: "auditPick", index: 9, from: 8 });
  for (let i = 1; i <= 22; i++)
    auditApply(job, { op: "auditConfirm", index: i, confirmed: true });
  await writeFile(join(dir, job.id + ".json"), JSON.stringify(job));
  const filmDir = join(root, "film");
  const cutCalls = [];
  const sendCalls = [];
  const work = orbitFilm(
    filmDir,
    {
      sourceDir: dir,
      media: (id) => join(root, id),
      frame: async () => "data:image/jpeg;base64,x",
      normalize: async () => ({ id: randomUUID() + ".mp4" }),
    },
    {
      send: async (input) => {
        sendCalls.push(input);
        return input.op === "create"
          ? { status: "queued", id: "remote-" + input.token }
          : { status: "succeeded", clip: { id: randomUUID() + ".mp4" } };
      },
      sleep: async () => {},
      readDialogue: async () => ({ title: "牙膏起泡", dialogue: [] }),
      cut: async (j2) => {
        cutCalls.push(j2);
        const missing = j2.shots.filter((s) => !s.clip).length;
        const result = {
          id: randomUUID() + ".mp4",
          name: "牙膏起泡 · 51秒 · 待复核.mp4",
          sound: "dub",
          missing,
          audit: j2.audit === true,
          auditIssues: j2.auditIssues,
          saved: true,
        };
        return missing ? result : { ...result };
      },
    },
  );
  const id = randomUUID();
  const created = await work({ op: "create", id, source: job.id });
  assert.equal(created.audit, true);
  assert.equal(created.phase, "paused", "创建不自动付费");
  assert.equal(sendCalls.length, 0);
  assert.equal(created.shots[4].image, job.clean[2]);
  assert.equal(created.shots[5].image, job.clean[4]);
  assert.equal(created.shots[8].image, job.clean[7]);
  assert.equal(created.shots[4].auditReason, reasons[0].reason);
  assert.deepEqual(
    created.auditIssues.map((w) => w.index),
    [5, 6, 9],
  );
  // 免费预览：零 Muse，透传审片标记
  await work({ op: "preview", id });
  for (let k = 0; k < 200; k++) {
    const v = await work({ op: "status", id });
    if (v.phase === "done") break;
    await new Promise((r) => setTimeout(r, 5));
  }
  const v = await work({ op: "status", id });
  assert.equal(v.phase, "done");
  assert.equal(sendCalls.length, 0, "预览零 Muse");
  assert.equal(cutCalls.length, 1);
  assert.equal(cutCalls[0].audit, true);
  assert.deepEqual(
    cutCalls[0].auditIssues.map((w) => w.index),
    [5, 6, 9],
    "核对意见随合成透传，供元数据保留",
  );
  assert.equal(v.preview.audit, true);
  assert.match(v.preview.name, /待复核/);
  // 动态审片：Muse 只用剧本正向动作，不带旧核对意见原文；提交仍走显式 generate
  await work({ op: "generate", id });
  for (let k = 0; k < 400; k++) {
    const s = await work({ op: "status", id });
    if (["done", "paused"].includes(s.phase)) break;
    await new Promise((r) => setTimeout(r, 5));
  }
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(sendCalls.filter((c) => c.op === "create").length, 22);
  for (const c of sendCalls.filter((x) => x.op === "create"))
    assert.ok(
      !/原核对意见|缺少|错位|蓝色箭头/.test(c.action),
      "旧核对意见不得进入 Muse 指令",
    );
  const brief5 = sendCalls.filter(
    (c) => c.op === "create" && c.image === job.clean[2],
  );
  assert.ok(
    brief5.some((c) => /动作5/.test(c.action)),
    "第5镜用换选后的第3镜首帧提交，正向动作来自剧本",
  );
  const persisted = JSON.parse(
    await readFile(join(filmDir, id + ".json"), "utf8"),
  );
  assert.equal(persisted.audit, true);
  assert.equal(persisted.output.audit, true);
});