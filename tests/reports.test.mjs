import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { playbackRate } from "../match.mjs";
import { queue } from "../queue.mjs";
import { matchNotes } from "../public/reports.mjs";
test("快切按时长截取，限制加速，短素材可放慢", () => {
  assert.equal(playbackRate(5, 0.63), 1.25);
  assert.equal(playbackRate(5, 4.5), 5 / 4.5);
  assert.equal(playbackRate(4, 5), 0.8);
});
test("换品详情按原始帧定位，保留三帧、换品图与动作，去除任务凭证", () => {
  const n = matchNotes({
    video: "v",
    shots: [
      {
        strip: "abc",
        anchor: "a",
        from: 30,
        frames: 18,
        token: "secret",
        remote: "remoteId",
      },
    ],
    plan: { shots: [{ action: "取出", line: "" }] },
  });
  assert.equal(n.shots[0].start, 1);
  assert.equal(n.shots[0].end, 1.6);
  assert.equal(n.shots[0].strip, "abc");
  assert.equal(n.shots[0].action, "取出");
  assert.doesNotMatch(JSON.stringify(n), /secret|remoteId/);
});
test("成片后重启仍可按任务读取剧本和提示词，列表不含正文", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "shimu-notes-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const id = randomUUID();
  let run = await queue(dir, async (j) => {
    j.tokens = ["secret"];
    j.project = {
      adaptation: { summary: "展示细节", sampled: [1] },
      shots: [
        {
          start: 0,
          end: 2,
          source: "原片动作",
          action: "展示新品",
          line: "看这里",
          productIndex: 0,
          prompt: "实际提示词",
        },
      ],
    };
    return { id: "video.mp4", saved: true };
  });
  await run({
    op: "submit",
    id,
    input: {
      mode: "muse-video",
      model: "test",
      source: { id: "x", duration: 2, cuts: [0] },
      pics: [{ id: "p" }],
    },
  });
  for (let i = 0; i < 100; i++) {
    await delay(10);
    if (
      JSON.parse(await readFile(join(dir, id + ".json"), "utf8")).state ===
      "done"
    )
      break;
  }
  run = await queue(dir, () => assert.fail());
  const record = await run({ op: "notes", id });
  assert.equal(record.state, "done");
  assert.equal(record.notes.shots[0].line, "看这里");
  assert.equal(record.notes.shots[0].prompt, "实际提示词");
  assert.doesNotMatch(JSON.stringify(record), /secret/);
  assert.doesNotMatch(
    JSON.stringify(await run({ op: "list", ids: [id] })),
    /看这里/,
  );
});
