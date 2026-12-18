import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { queue } from "../queue.mjs";
import { produce } from "../background.mjs";
async function temp(t) {
  const dir = await mkdtemp(join(tmpdir(), "shimu-queue-"));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}
async function until(fn) {
  for (let i = 0; i < 150; i++) {
    if (await fn()) return;
    await delay(10);
  }
  assert.fail("任务状态未按预期改变");
}
test("3 个并发槽，重复请求不重复执行，暂停等待项和恢复", async (t) => {
  const dir = await temp(t);
  const gate = Promise.withResolvers(),
    calls = [];
  const run = await queue(dir, async (j) => {
    calls.push(j.id);
    await gate.promise;
    return { id: j.id };
  });
  const ids = Array.from({ length: 5 }, () => randomUUID());
  for (const id of [...ids, ids[0]])
    await run({ op: "submit", input: { name: "a" }, id });
  await until(() => calls.length === 3);
  const list = () => run({ op: "list", ids });
  assert.deepEqual(
    (await list()).map((j) => j.state),
    ["running", "running", "running", "queued", "queued"],
  );
  await run({ op: "pause", id: ids[3] });
  gate.resolve();
  await until(async () => (await list()).filter((j) => j.output).length === 4);
  assert.equal(calls.includes(ids[3]), false);
  await run({ op: "resume", id: ids[3] });
  await until(async () => (await list()).every((j) => j.output));
  assert.equal(calls.length, 5);
});
test("重启仅自动恢复排队任务，运行中的计费任务需手动继续", async (t) => {
  const dir = await temp(t),
    ids = [randomUUID(), randomUUID()];
  for (const [i, id] of ids.entries())
    await writeFile(
      join(dir, id + ".json"),
      JSON.stringify({ id, state: i ? "queued" : "running" }),
    );
  const run = await queue(dir, async (j) => ({ id: j.id }));
  await until(async () => (await run({ op: "list", ids }))[1].output);
  assert.equal((await run({ op: "list", ids }))[0].state, "paused");
});
test("模拟 Muse 中途暂停后沿用令牌，从断点继续，已生成镜头不重新提交", async () => {
  const calls = [];
  const j = {
    name: "测试",
    input: {
      mode: "muse-video",
      source: { id: "a", name: "a", duration: 6, cuts: [0, 3] },
      pics: [{ id: "b" }],
      title: "a",
      claims: "",
    },
    done: 0,
  };
  const h = {
    video: async (req) => {
      calls.push(req.token);
      if (calls.length === 1) j.pause = true;
      return { status: "succeeded", clip: { id: "z" } };
    },
    assemble: async (rows) => {
      assert.deepEqual(
        rows.map((r) => r.clip),
        ["z", "z"],
      );
      return { id: "film" };
    },
    works: {
      publish: (f) => {
        assert.equal(f.silent, true);
        assert.equal(f.voice, false);
        assert.equal(f.sound, "natural");
        return f;
      },
    },
  };
  await produce(j, async () => {}, h);
  assert.equal(j.done, 1);
  j.pause = false;
  assert.match((await produce(j, async () => {}, h)).name, /无声/);
  assert.deepEqual(calls, j.tokens);
});
import { genres } from "../public/genres.mjs";
import { makePayload } from "../muse.mjs";
import { readFile } from "node:fs/promises";
test("创作页没有阻塞进度弹窗，提交走后台", async () => {
  const html = await readFile("public/index.html", "utf8"),
    js = await readFile("public/home.mjs", "utf8");
  assert.doesNotMatch(html + js, /正在复刻|showModal\(|<dialog/);
  assert.match(js, /await submit\(/);
});
test("成片预览静音有提示且可点击开声；作品页与批量静帧标注无声", async () => {
  const home = await readFile("public/home.mjs", "utf8"),
    match = await readFile("public/match.mjs", "utf8"),
    series = await readFile("public/series.mjs", "utf8"),
    details = await readFile("public/details.mjs", "utf8");
  assert.match(home, /autoplay muted/);
  assert.match(home, /已静音自动播放/);
  assert.match(home, /本片没有可用原声/);
  assert.match(home, /v\.muted = false/);
  assert.match(home, /此成片无声/);
  assert.match(match, /data-replay/);
  assert.match(match, /v\.muted = false/);
  assert.match(match, /配乐不会替代台词/);
  assert.match(series, /静音静帧换品预览/);
  assert.match(details, /有声重播/);
  assert.match(details, /此成片无人声台词/);
});
test("全部影视题材传入实际视频请求，每镜独立推进剧情", async () => {
  const prompts = new Set();
  for (const [genre, , , setting] of genres) {
    const j = {
      name: genre,
      input: {
        genre,
        mode: "muse-video",
        source: { id: "a", name: "a", duration: 6, cuts: [0, 3] },
        pics: [{ id: "b" }],
        title: "a",
        claims: "",
      },
      done: 0,
    };
    const h = {
      video: async (req) => {
        const { prompt } = makePayload(req, "test");
        assert.ok(prompt.includes(setting));
        assert.ok(prompt.includes(j.done ? "收尾" : "疑问"));
        prompts.add(prompt);
        return { status: "succeeded", clip: { id: "x" } };
      },
      assemble: async () => ({ id: "film" }),
      works: { publish: (f) => f },
    };
    await produce(j, async () => {}, h);
  }
  assert.equal(prompts.size, 12);
});
