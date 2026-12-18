import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { videoTask } from "../muse.mjs";
import { budgetSummary } from "../budget.mjs";

const realFetch = globalThis.fetch;
const helpers = {
  picture: async () => "data:image/jpeg;base64,aA==",
  normalize: async () => "clip-1",
};
const jsonRes = (obj) => ({ ok: true, status: 200, json: async () => obj });

async function setup(extra = "") {
  const dir = await mkdtemp(join(tmpdir(), "shimu-p0-7-"));
  const prevCwd = process.cwd();
  process.chdir(dir);
  await mkdir(".data", { recursive: true });
  await writeFile(
    ".env",
    "MUSE_BASE_URL=http://127.0.0.1:4000/v1\nMUSE2API_KEY=test\n" + extra,
  );
  const calls = [];
  const poll = { status: "pending", progress: 0 };
  let createFails = false;
  globalThis.fetch = async (u, opts = {}) => {
    const url = String(u);
    const method = opts.method || "GET";
    calls.push({ url, method });
    if (url.includes("/media/"))
      return {
        ok: true,
        status: 200,
        body: Readable.toWeb(Readable.from([Buffer.from("video")])),
      };
    if (method === "POST") {
      if (createFails) throw Error("offline");
      return jsonRes({ id: "muse-task-1" });
    }
    return jsonRes(poll);
  };
  return {
    calls,
    poll,
    failCreate: () => {
      createFails = true;
    },
    posts: () => calls.filter((c) => c.method === "POST").length,
    done: async () => {
      globalThis.fetch = realFetch;
      process.chdir(prevCwd);
      await rm(dir, { recursive: true, force: true });
    },
  };
}
const shot = { action: "展示商品", brief: "保持一致", seconds: 5, image: "x" };
const create = (token, budgetJob) =>
  videoTask({ ...shot, op: "create", token, budgetJob }, helpers);
const pollOp = (token, budgetJob) =>
  videoTask({ ...shot, op: "poll", token, budgetJob }, helpers);
const succeedPoll = (s) => {
  s.poll.status = "succeeded";
  s.poll.result = { url: "/v1/media/out.mp4" };
};

test("新建在网络前预占；poll 与成功定格不追加扣减", async () => {
  const s = await setup("MUSE_JOB_MAX_CREATES=1");
  const token = randomUUID();
  const job = randomUUID();
  try {
    assert.deepEqual(await create(token, job), {
      status: "queued",
      id: "muse-task-1",
    });
    assert.equal(s.posts(), 1);
    let l = await budgetSummary("job-" + job);
    assert.equal(l.limit, 1);
    assert.equal(l.used, 1);
    assert.equal(l.entries[0].status, "pending");
    assert.equal((await pollOp(token, job)).status, "pending");
    assert.equal(s.posts(), 1);
    succeedPoll(s);
    const ok = await pollOp(token);
    assert.equal(ok.status, "succeeded");
    assert.equal(ok.clip, "clip-1");
    l = await budgetSummary("job-" + job);
    assert.equal(l.used, 1);
    assert.equal(l.entries.length, 1);
    assert.equal(l.entries[0].status, "succeeded");
    assert.equal(s.posts(), 1);
  } finally {
    await s.done();
  }
});

test("达硬预算上限拒绝新建，且预占先于网络不发起请求", async () => {
  const s = await setup("MUSE_JOB_MAX_CREATES=1");
  const job = randomUUID();
  try {
    await create(randomUUID(), job);
    const blocked = randomUUID();
    await assert.rejects(create(blocked, job), /已达硬预算上限/);
    assert.equal(s.posts(), 1);
    const l = await budgetSummary("job-" + job);
    assert.equal(l.used, 1);
    await assert.rejects(readFile(".data/muse-" + blocked + ".json"), {
      code: "ENOENT",
    });
  } finally {
    await s.done();
  }
});

test("明确失败不退额度；回放返回失败不重发创建", async () => {
  const s = await setup("MUSE_JOB_MAX_CREATES=1");
  const token = randomUUID();
  const job = randomUUID();
  try {
    await create(token, job);
    s.poll.status = "failed";
    s.poll.error = "boom";
    assert.equal((await pollOp(token, job)).status, "failed");
    const l = await budgetSummary("job-" + job);
    assert.equal(l.used, 1);
    assert.equal(l.entries[0].status, "failed");
    await rm(".data/muse-" + token + ".json");
    assert.deepEqual(await create(token, job), {
      status: "failed",
      id: "muse-task-1",
    });
    assert.equal(s.posts(), 1);
    await assert.rejects(create(randomUUID(), job), /已达硬预算上限/);
    assert.equal(s.posts(), 1);
  } finally {
    await s.done();
  }
});

test("创建结果未知占额不退，本地或账本回放均不盲发", async () => {
  const s = await setup("MUSE_JOB_MAX_CREATES=1");
  const token = randomUUID();
  const job = randomUUID();
  try {
    s.failCreate();
    await assert.rejects(create(token, job), /创建结果未知/);
    assert.equal(s.posts(), 1);
    const l = await budgetSummary("job-" + job);
    assert.equal(l.used, 1);
    assert.equal(l.entries[0].status, "pending");
    await assert.rejects(create(token, job), /上次创建结果未知/);
    assert.equal(s.posts(), 1);
    await rm(".data/muse-" + token + ".json");
    await assert.rejects(create(token, job), /勿重复提交/);
    assert.equal(s.posts(), 1);
    assert.equal((await budgetSummary("job-" + job)).used, 1);
  } finally {
    await s.done();
  }
});

test("成功回放仅恢复记录走查询，绝不重复创建", async () => {
  const s = await setup("MUSE_JOB_MAX_CREATES=1");
  const token = randomUUID();
  const job = randomUUID();
  try {
    await create(token, job);
    succeedPoll(s);
    assert.equal((await pollOp(token, job)).status, "succeeded");
    await rm(".data/muse-" + token + ".json");
    const again = await create(token, job);
    assert.equal(again.status, "succeeded");
    assert.equal(again.clip, "clip-1");
    assert.equal(s.posts(), 1);
    assert.equal((await budgetSummary("job-" + job)).used, 1);
  } finally {
    await s.done();
  }
});

test("配置关闭或未传 budgetJob 时完全兼容，不建账本", async () => {
  const s = await setup();
  const job = randomUUID();
  try {
    assert.equal((await create(randomUUID(), job)).status, "queued");
    assert.equal((await create(randomUUID(), job)).status, "queued");
    assert.equal(s.posts(), 2);
    await assert.rejects(readFile(".data/budget/job-" + job + ".json"), {
      code: "ENOENT",
    });
  } finally {
    await s.done();
  }
  const s2 = await setup("MUSE_JOB_MAX_CREATES=1");
  try {
    assert.equal((await create(randomUUID(), undefined)).status, "queued");
    assert.equal((await create(randomUUID(), undefined)).status, "queued");
    assert.equal(s2.posts(), 2);
  } finally {
    await s2.done();
  }
});

test("非法 budgetJob 在网络前拒绝", async () => {
  const s = await setup("MUSE_JOB_MAX_CREATES=1");
  try {
    await assert.rejects(create(randomUUID(), "not-a-uuid"), /任务预算标识无效/);
    assert.equal(s.calls.length, 0);
  } finally {
    await s.done();
  }
});

test("并发新建同任务只预占一次；同 token 并发不双扣；异任务互不占用", async () => {
  const s = await setup("MUSE_JOB_MAX_CREATES=1");
  const job = randomUUID();
  try {
    const tokens = [randomUUID(), randomUUID(), randomUUID()];
    const out = await Promise.allSettled(tokens.map((t) => create(t, job)));
    const ok = out.filter((r) => r.status === "fulfilled");
    assert.equal(ok.length, 1);
    assert.equal(ok[0].value.status, "queued");
    for (const r of out.filter((r) => r.status === "rejected"))
      assert.match(r.reason.message, /已达硬预算上限/);
    assert.equal(s.posts(), 1);
    assert.equal((await budgetSummary("job-" + job)).used, 1);
    const other = randomUUID();
    assert.equal((await create(other, randomUUID())).status, "queued");
    assert.equal(s.posts(), 2);
  } finally {
    await s.done();
  }
  const s2 = await setup("MUSE_JOB_MAX_CREATES=1");
  const token = randomUUID();
  const job2 = randomUUID();
  try {
    const [a, b] = await Promise.all([
      create(token, job2),
      create(token, job2),
    ]);
    assert.deepEqual(
      [a.status, b.status].sort(),
      ["pending", "queued"],
    );
    assert.equal(s2.posts(), 1);
    assert.equal((await budgetSummary("job-" + job2)).used, 1);
  } finally {
    await s2.done();
  }
});

test("无预算创建的任务即使 poll 携带 budgetJob 也不建账不扣减", async () => {
  const s = await setup("MUSE_JOB_MAX_CREATES=1");
  const token = randomUUID();
  const job = randomUUID();
  try {
    assert.equal((await create(token, undefined)).status, "queued");
    succeedPoll(s);
    const ok = await pollOp(token, job);
    assert.equal(ok.status, "succeeded");
    assert.equal(ok.clip, "clip-1");
    await assert.rejects(readFile(".data/budget/job-" + job + ".json"), {
      code: "ENOENT",
    });
    assert.equal((await create(randomUUID(), job)).status, "queued");
  } finally {
    await s.done();
  }
});
