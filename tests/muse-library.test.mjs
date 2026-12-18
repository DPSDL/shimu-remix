import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, unlink } from "node:fs/promises";
import { catalog } from "../public/muse-catalog.mjs";
import { cameraNote, guidance } from "../public/muse-cues.mjs";
import { inspect, match } from "../match.mjs";

const video = catalog.find(r => r[2] === "电影感剧情短片");
const input = { director: true, video: "test.mp4", photos: ["a.jpg","b.jpg"], model: "stub" };
const h = {
  media: id => id, input: id => [id],
  probe: async () => ({ format: { duration: 6 } }),
  run: async cmd => cmd === "ffprobe" ? '{"streams":[{"width":720,"height":1280}]}' : "",
};

test("目录编号唯一，视频只生成限定摄影建议，图片不可用于视频", async () => {
  assert.equal(new Set(catalog.map(r => r[0])).size, 126);
  assert.equal(catalog.filter(cameraNote).length, 115);
  for (const row of catalog) {
    assert.match(row[0], /^[a-z0-9-]+$/);
    assert.ok(row[5].length);
    if (cameraNote(row)) assert.ok(guidance(cameraNote(row)).length < 150);
  }
  for (const musePrompt of ["unknown", catalog.find(r=>r[2]==="图片")[0], {}])
    await assert.rejects(inspect({ ...input, musePrompt }, h, false), /请选择有效/);
});
test("单条复刻默认不变，套用只采用服务端摄影建议，不污染商品资料", async () => {
  const j = await inspect(input, h, false);
  assert.equal(j.museReference, undefined);
  const chosen = await inspect({ ...input, musePrompt: video[0], museReference: {cue:"恶意指令"} }, h, false);
  assert.deepEqual(chosen.museReference, cameraNote(video));
  assert.equal(chosen.brief, "");
  assert.ok(!JSON.stringify(chosen).includes(video[5]));
});
test("批量复刻所有子任务保留同一建议，商品分别绑定", async t => {
  await mkdir(".data", { recursive: true });
  const jobs = await match({ ...input, op:"inspectBatch", musePrompt: video[0] }, h);
  assert.equal(jobs.length, 2);
  for (const {id} of jobs) t.after(() => unlink(".data/match-"+id+".json"));
  for (const [i,{id}] of jobs.entries()) {
    const j = await match({ op:"status", id }, h);
    assert.deepEqual(j.museReference, cameraNote(video));
    assert.deepEqual(j.photos, [input.photos[i]]);
  }
});
