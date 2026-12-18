import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { beats } from "../orbit.mjs";
import { cleanShots, orbitFilm, planSegments } from "../orbit-film.mjs";

const mediaId = () => randomUUID() + ".jpg";
function orbitJob(id, extra = {}) {
  const clean = beats.map(mediaId);
  return {
    id,
    phase: "done",
    issues: [],
    panels: clean.slice(),
    clean,
    play: {
      layout: "inset",
      panels: beats.map((b) => ({ ...b, action: "动作" + b.index, camera: "中景" })),
      dialogue: [],
    },
    ...extra,
  };
}
async function setup(t, send, extra = {}) {
  const root = await mkdtemp(join(tmpdir(), "orbit-film-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const sourceDir = join(root, "orbit"),
    dir = join(root, "film");
  await mkdir(sourceDir, { recursive: true });
  const source = randomUUID();
  const j = orbitJob(source, extra.job || {});
  await writeFile(join(sourceDir, source + ".json"), JSON.stringify(j));
  for (const p of j.clean) await writeFile(join(root, p), "img");
  const work = orbitFilm(
    dir,
    {
      sourceDir,
      media: (id) => join(root, id),
      frame: async () => "data:image/jpeg;base64,x",
      normalize: async () => ({ id: randomUUID() + ".mp4" }),
    },
    {
      send,
      sleep: async () => {},
      // Offline stub for the final cut; real ffmpeg mixing is covered in
      // tests/orbit-cut.test.mjs.
      readDialogue: async () => ({ title: "测试", dialogue: [] }),
      lastFrame: async () => mediaId(),
      slice: async (clip, offset, seconds) => ({
        id: randomUUID() + ".mp4",
        originalAudio: true,
        from: clip,
        offset,
        seconds,
      }),
      cut: async (job) => ({
        id: randomUUID() + ".mp4",
        name: "测试.mp4",
        missing: job.shots.filter((s) => !s.clip).length,
        sound: "dub",
        saved: true,
      }),
      ...extra.deps,
    },
  );
  async function finish(id) {
    for (let k = 0; k < 400; k++) {
      const v = await work({ op: "status", id });
      if (["done", "paused"].includes(v.phase)) {
        await wait(10);
        return JSON.parse(await readFile(join(dir, id + ".json"), "utf8"));
      }
      await wait(5);
    }
    assert.fail("job timed out");
  }
  return { root, dir, source, sourceDir, work, finish, job: j };
}
const okSend = (calls) => async (input) => {
  calls.push(input);
  return input.op === "create"
    ? { status: "queued", id: "remote-" + input.token }
    : { status: "succeeded", clip: { id: randomUUID() + ".mp4" } };
};

test("按已通过任务取22镜干净分镜与时间轴", async (t) => {
  const { sourceDir, source, job } = await setup(t, okSend([]));
  const shots = await cleanShots(sourceDir, source);
  assert.equal(shots.length, 22);
  assert.equal(shots[0].image, job.clean[0]);
  assert.equal(shots[10].seconds, (736 - 723) / 30);
  assert.ok(Math.abs(shots.reduce((s, x) => s + x.seconds, 0) - 51) < 1e-9);
  await assert.rejects(cleanShots(sourceDir, "../" + source), /任务编号错误/);
  await assert.rejects(cleanShots(sourceDir, randomUUID()), /未找到分镜任务/);
  const bad = randomUUID();
  await writeFile(
    join(sourceDir, bad + ".json"),
    JSON.stringify(orbitJob(bad, { phase: "inspect", issues: [{ index: 3 }] })),
  );
  await assert.rejects(cleanShots(sourceDir, bad), /尚未通过检查/);
  const noClean = randomUUID();
  const j = orbitJob(noClean);
  delete j.clean;
  await writeFile(join(sourceDir, noClean + ".json"), JSON.stringify(j));
  await assert.rejects(cleanShots(sourceDir, noClean), /干净分镜/);
});

test("并发上限2逐镜生成51秒素材，重复提交不重复计费", async (t) => {
  const calls = [];
  let active = 0,
    peak = 0;
  const send = async (input) => {
    if (input.op === "create") {
      active++;
      peak = Math.max(peak, active);
      await wait(10);
      active--;
    }
    return okSend(calls)(input);
  };
  const s = await setup(t, send);
  const id = randomUUID();
  await Promise.all([
    s.work({ op: "create", id, source: s.source }),
    s.work({ op: "create", id, source: s.source }),
  ]);
  assert.equal(calls.length, 0, "创建即落盘，不自动付费");
  await Promise.all([
    s.work({ op: "generate", id }),
    s.work({ op: "generate", id }),
  ]);
  const j = await s.finish(id);
  assert.equal(j.phase, "done");
  assert.equal(j.shots.length, 22);
  assert.ok(j.shots.every((x) => x.clip && x.remote));
  assert.equal(calls.filter((c) => c.op === "create").length, 22);
  assert.ok(peak <= 2, "并发不得超过2");
  assert.equal(
    new Set(calls.map((c) => c.token)).size,
    22,
    "每镜独立计费token",
  );
  assert.ok(calls.every((c) => c.scene === true && c.frameMode === "9:16"));
  assert.ok(j.shots.every((x, i) => x.image === s.job.clean[i]));
  const again = await s.work({ op: "generate", id }).catch((e) => e);
  assert.ok(again instanceof Error, "全部完成后不再重复提交");
  assert.equal(calls.filter((c) => c.op === "create").length, 22);
});

test("暂停后停止提交与轮询，恢复只续未完成镜头", async (t) => {
  const calls = [];
  let release,
    started,
    hold = new Promise((r) => (release = r));
  const first = new Promise((r) => (started = r));
  const send = async (input) => {
    calls.push(input);
    if (calls.length === 1) {
      started();
      await hold;
    }
    return okSend([])(input);
  };
  const s = await setup(t, send);
  const id = randomUUID();
  await s.work({ op: "create", id, source: s.source });
  await s.work({ op: "generate", id });
  await first;
  await s.work({ op: "pause", id });
  release();
  const j = await s.finish(id);
  assert.equal(j.phase, "paused");
  const creates = calls.filter((c) => c.op === "create").length;
  assert.ok(creates <= 2, "暂停后不再提交新镜头");
  const doneShots = j.shots.filter((x) => x.clip).length;
  await s.work({ op: "resume", id });
  const k = await s.finish(id);
  assert.equal(k.phase, "done");
  assert.equal(k.shots.filter((x) => x.clip).length, 22);
  assert.deepEqual(
    k.shots.map((x) => x.token),
    j.shots.map((x) => x.token),
    "恢复不更换token，不重复计费",
  );
  assert.equal(
    calls.filter((c) => c.op === "create").length,
    22,
    "恢复沿用已提交镜头，仅补未提交部分",
  );
});

test("单次提交失败即暂停，不自动重新付费；额度失败停止后续提交", async (t) => {
  const calls = [];
  const send = async (input) => {
    calls.push(input);
    if (input.op === "create") throw Error("创建结果未知，请先在 Muse 核对任务，勿重复提交");
    return { status: "succeeded", clip: { id: randomUUID() + ".mp4" } };
  };
  const s = await setup(t, send);
  const id = randomUUID();
  // 先持久化任务但不启动，再手动暂停，隔离并发在途提交
  const path = join(s.dir, id + ".json");
  await mkdir(s.dir, { recursive: true });
  const { cleanShots: cs } = await import("../orbit-film.mjs");
  const shots = await cs(s.sourceDir, s.source);
  await writeFile(
    path,
    JSON.stringify({
      id,
      source: s.source,
      confirmPlain: false,
      created: Date.now(),
      phase: "paused",
      pause: true,
      shots: shots.map((x) => ({ ...x, token: randomUUID(), stage: "排队中" })),
    }),
  );
  await s.work({ op: "resume", id });
  const j = await s.finish(id);
  assert.equal(j.phase, "paused");
  assert.match(j.error, /勿重复提交/);
  assert.equal(calls.length, 1, "失败后不自动重试");
  assert.ok(j.shots.some((x) => x.blocked), "结果未知的提交被锁定");
  await s.work({ op: "resume", id });
  const k = await s.finish(id);
  const resent = calls.filter(
    (c) => c.op === "create" && c.token === j.shots[0].token,
  );
  assert.equal(resent.length, 1, "恢复也不重发结果未知的提交");
  assert.equal(k.phase, "paused");
  assert.ok(k.shots[0].blocked, "被锁定的镜头保持锁定");

  const sent = [];
  const failSend = async (input) => {
    sent.push(input);
    if (input.op === "create") return { status: "queued", id: "r" };
    return { status: "failed", limit: true };
  };
  const b = await setup(t, failSend);
  const id2 = randomUUID();
  await b.work({ op: "create", id: id2, source: b.source });
  await b.work({ op: "generate", id: id2 });
  const m = await b.finish(id2);
  assert.equal(m.phase, "paused");
  assert.ok(
    sent.filter((c) => c.op === "create").length <= 2,
    "额度不足即停，至多并发在途2次",
  );
  assert.ok(m.shots.some((x) => x.failed));
  assert.match(m.error, /未自动重建/);
  await b.work({ op: "resume", id: id2 });
  const n = await b.finish(id2);
  assert.ok(n.shots.some((x) => x.failed), "默认恢复不重建失败镜头");
  await b.work({ op: "resume", id: id2, retryFailed: true });
  const p = await b.finish(id2);
  assert.ok(
    sent.filter((c) => c.op === "create").length >= 2,
    "用户确认后才重新付费",
  );
});

test("明文网关必须用户确认才透传；token先落盘防重复计费", async (t) => {
  const calls = [];
  const s = await setup(t, okSend(calls));
  const id = randomUUID();
  await s.work({ op: "create", id, source: s.source });
  await s.work({ op: "generate", id, confirmPlain: true });
  await s.finish(id);
  assert.ok(calls.every((c) => c.confirmPlain === true));

  const sent = [];
  const b = await setup(t, okSend(sent));
  const id2 = randomUUID();
  await b.work({ op: "create", id: id2, source: b.source });
  await b.work({ op: "generate", id: id2 });
  await b.finish(id2);
  const raw = JSON.parse(await readFile(join(b.dir, id2 + ".json"), "utf8"));
  assert.ok(raw.shots.every((x) => x.token && x.clip), "token与成片均已落盘");
  assert.ok(sent.every((c) => c.confirmPlain === false));
});

test("任务id只接受UUID，拒绝任意路径", async (t) => {
  const s = await setup(t, okSend([]));
  for (const id of ["../../etc/passwd", "a.json", "/tmp/x", 123])
    await assert.rejects(s.work({ op: "status", id }), /任务编号错误/);
  await assert.rejects(
    s.work({ op: "create", id: randomUUID(), source: "../secret" }),
    /分镜任务编号错误/,
  );
});

test("preview全程send=0；已预览仍可显式开始付费生成", async (t) => {
  const calls = [];
  const s = await setup(t, okSend(calls));
  const id = randomUUID();
  await s.work({ op: "create", id, source: s.source });
  assert.equal(calls.length, 0, "create仅落盘");
  await s.work({ op: "preview", id });
  const j = await s.finish(id);
  assert.equal(j.phase, "done");
  assert.ok(j.preview, "静帧配音预览完成");
  assert.equal(calls.length, 0, "preview零付费调用");
  const g = await s.work({ op: "generate", id, confirmPlain: true });
  assert.equal(g.mode, "generate");
  const k = await s.finish(id);
  assert.equal(k.phase, "done");
  assert.equal(calls.filter((c) => c.op === "create").length, 22);
  assert.ok(calls.every((c) => c.confirmPlain === true));
});

const dialogue17 = [1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 14, 15, 17, 18, 20, 22].map(
  (shot, i) => ({ shot, role: i % 2 ? "岚博士" : "阿禾", line: "台词" + shot }),
);
const realShots = async (s) =>
  (await cleanShots(s.sourceDir, s.source)).map((x, i, arr) => ({
    ...x,
    from: arr.slice(0, i).reduce((n, y) => n + y.seconds, 0),
  }));

test("planSegments：51秒22镜取2段，切点在21–30秒且不拆对白", async (t) => {
  const s = await setup(t, okSend([]));
  const shots = await realShots(s);
  const segs = planSegments(shots, dialogue17);
  assert.equal(segs.length, 2);
  assert.ok(Math.abs(segs[0].end - segs[1].start) < 1e-9);
  assert.ok(segs[0].seconds >= 21 && segs[0].seconds <= 30);
  assert.ok(segs.every((g) => g.seconds <= 30));
  assert.ok(Math.abs(segs.at(-1).end - 51) < 1e-9);
  const cut = segs[0].toShot;
  assert.ok(
    dialogue17.some((x) => x.shot === cut + 1) ||
      !dialogue17.some((x) => x.shot === cut),
    "切点不拆散同一句对白",
  );
  assert.deepEqual(
    segs.map((g) => [g.fromShot, g.toShot]),
    [[1, cut], [cut + 1, 22]],
  );
  // ≤30秒可1段
  const one = planSegments(shots.slice(0, 12), dialogue17);
  assert.equal(one.length, 1);
  assert.ok(one[0].seconds <= 30);
});

test("videoModel=2.0：按段串行生成，首段用已选首帧、后段用上段结尾画面", async (t) => {
  const calls = [];
  const s = await setup(t, okSend(calls), {
    deps: { readDialogue: async () => ({ title: "测试", dialogue: dialogue17 }) },
  });
  const id = randomUUID();
  const created = await s.work({
    op: "create", id, source: s.source, videoModel: "muse-video-2.0",
  });
  assert.equal(created.videoModel, "muse-video-2.0");
  assert.equal(created.segments.length, 2);
  assert.ok(created.segments.every((g) => g.stage === "排队中"));
  assert.equal(calls.length, 0, "创建不付费");
  await s.work({ op: "generate", id });
  const j = await s.finish(id);
  assert.equal(j.phase, "done");
  const creates = calls.filter((c) => c.op === "create");
  assert.equal(creates.length, 2, "22镜只付2段");
  assert.ok(creates.every((c) => c.videoModel === "muse-video-2.0" && c.scene));
  assert.equal(creates[0].image, j.shots[0].image, "首段用已选首帧");
  assert.match(
    creates[1].image,
    /^[a-f0-9-]{36}\.jpg$/,
    "后段首帧是上段结尾画面的本机媒体ID，非URL",
  );
  assert.notEqual(creates[1].image, j.shots[0].image);
  assert.ok(Math.abs(creates[0].seconds - j.segments[0].seconds) < 1e-9);
  assert.ok(j.shots.every((x) => x.clip && x.stage === "已完成"));
  assert.ok(j.segments.every((g) => g.token && g.remote && g.clip && g.stage === "已完成"));
  assert.ok(j.output, "复用既有合成");
});

test("2.0段失败停下不重付；恢复续查原任务；retryFailed才换token重付", async (t) => {
  const calls = [];
  let failSecond = true;
  const send = async (input) => {
    calls.push(input);
    if (input.op === "create")
      return { status: "queued", id: "remote-" + input.token };
    if (failSecond && calls.filter((c) => c.op === "create").length === 2)
      return { status: "failed", limit: true };
    return { status: "succeeded", clip: { id: randomUUID() + ".mp4" } };
  };
  const s = await setup(t, send, {
    deps: { readDialogue: async () => ({ title: "测试", dialogue: dialogue17 }) },
  });
  const id = randomUUID();
  await s.work({ op: "create", id, source: s.source, videoModel: "muse-video-2.0" });
  await s.work({ op: "generate", id });
  const j = await s.finish(id);
  assert.equal(j.phase, "paused");
  assert.ok(j.segments[0].clip && j.segments[1].failed);
  assert.equal(calls.filter((c) => c.op === "create").length, 2);
  assert.ok(j.shots.slice(0, j.segments[0].toShot).every((x) => x.clip));
  // 静帧补位不发新请求
  await s.work({ op: "preview", id });
  const p = await s.finish(id);
  assert.equal(p.phase, "done");
  assert.ok(p.preview);
  assert.equal(calls.filter((c) => c.op === "create").length, 2, "补位零付费");
  // 预览完成后默认generate直接拒绝：失败段不静默重建。
  // 回到暂停态后默认resume同样不重建（不更换token、不付费）。
  await assert.rejects(s.work({ op: "generate", id }), /没有可生成的镜头/);
  const back = JSON.parse(await readFile(join(s.dir, id + ".json"), "utf8"));
  back.phase = "paused";
  back.mode = "generate";
  await writeFile(join(s.dir, id + ".json"), JSON.stringify(back));
  await s.work({ op: "resume", id });
  const k = await s.finish(id);
  assert.equal(k.phase, "paused");
  assert.equal(calls.filter((c) => c.op === "create").length, 2);
  // 用户确认后才重付，且仅失败段换token
  failSecond = false;
  const firstToken = j.segments[0].token;
  await s.work({ op: "resume", id, retryFailed: true });
  const m = await s.finish(id);
  assert.equal(m.phase, "done");
  assert.equal(m.segments[0].token, firstToken, "成功段token不变");
  assert.notEqual(m.segments[1].token, j.segments[1].token);
  assert.equal(calls.filter((c) => c.op === "create").length, 3);
});

test("2.0重启续查：已提交段只poll不重发，未知创建结果锁定不重付", async (t) => {
  const calls = [];
  const s = await setup(t, okSend(calls), {
    deps: { readDialogue: async () => ({ title: "测试", dialogue: dialogue17 }) },
  });
  const id = randomUUID();
  await s.work({ op: "create", id, source: s.source, videoModel: "muse-video-2.0" });
  const path = join(s.dir, id + ".json");
  const raw = JSON.parse(await readFile(path, "utf8"));
  raw.phase = "queued";
  raw.mode = "generate";
  raw.segments[0].remote = "remote-existing";
  await writeFile(path, JSON.stringify(raw));
  const v = await s.work({ op: "status", id });
  assert.equal(v.phase, "paused", "重启读盘即暂停");
  await s.work({ op: "resume", id });
  const k = await s.finish(id);
  assert.equal(k.phase, "done");
  const first = calls.find((c) => c.token === raw.segments[0].token);
  assert.equal(first.op, "poll", "已提交段续查而非重新create");
  assert.equal(calls.filter((c) => c.op === "create").length, 1, "仅第二段付费");

  // 创建结果未知：锁定该段，恢复也不重发
  const sent = [];
  const b = await setup(t, async (input) => {
    sent.push(input);
    throw Error("创建结果未知，请先在 Muse 核对任务，勿重复提交");
  }, {
    deps: { readDialogue: async () => ({ title: "测试", dialogue: dialogue17 }) },
  });
  const id2 = randomUUID();
  await b.work({ op: "create", id: id2, source: b.source, videoModel: "muse-video-2.0" });
  await b.work({ op: "generate", id: id2 });
  const m = await b.finish(id2);
  assert.equal(m.phase, "paused");
  assert.ok(m.segments[0].blocked);
  assert.match(m.error, /勿重复提交/);
  await b.work({ op: "resume", id: id2 });
  const n = await b.finish(id2);
  assert.equal(n.phase, "paused");
  assert.equal(sent.length, 1, "锁定段不自动重发");
});

test("旧任务不静默升级：省略videoModel仍22镜旧版；非法模型拒绝", async (t) => {
  const calls = [];
  const s = await setup(t, okSend(calls));
  const id = randomUUID();
  const v = await s.work({ op: "create", id, source: s.source });
  assert.equal(v.videoModel, undefined);
  assert.equal(v.segments, undefined);
  await s.work({ op: "generate", id });
  const j = await s.finish(id);
  assert.equal(j.phase, "done");
  assert.equal(calls.filter((c) => c.op === "create").length, 22);
  assert.ok(calls.every((c) => c.videoModel === undefined));
  await assert.rejects(
    s.work({ op: "create", id: randomUUID(), source: s.source, videoModel: "muse-video" }),
    /videoModel/,
  );
});

test("readDialogue抛错任务暂停不挂死；重启后续查原任务不重复提交", async (t) => {
  const calls = [];
  let failRead = true;
  const s = await setup(t, okSend(calls), {
    deps: {
      readDialogue: async () => {
        if (failRead) throw Error("对白文件损坏");
        return { title: "t", dialogue: [] };
      },
    },
  });
  const id = randomUUID();
  await s.work({ op: "create", id, source: s.source });
  await s.work({ op: "generate", id });
  const j = await s.finish(id);
  assert.equal(j.phase, "paused");
  assert.match(j.error, /对白读取/);
  assert.equal(calls.length, 0, "读取失败不提交任何付费请求");
  // 模拟服务重启：盘上留有 running 态与已提交 remote 的任务
  failRead = false;
  const path = join(s.dir, id + ".json");
  const raw = JSON.parse(await readFile(path, "utf8"));
  raw.phase = "queued";
  raw.mode = "generate";
  raw.shots[0].remote = "remote-existing";
  delete raw.error;
  await writeFile(path, JSON.stringify(raw));
  const v = await s.work({ op: "status", id });
  assert.equal(v.phase, "paused", "重启读盘即暂停");
  await s.work({ op: "resume", id });
  const k = await s.finish(id);
  assert.equal(k.phase, "done");
  const first = calls.find((c) => c.token === raw.shots[0].token);
  assert.equal(first.op, "poll", "已提交镜头续查而非重新create");
  assert.equal(
    calls.filter((c) => c.op === "create").length,
    21,
    "仅未提交的21镜付费",
  );
});