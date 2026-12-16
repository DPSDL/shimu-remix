import test from "node:test";
import assert from "node:assert/strict";
import { editDirection, scriptDirection } from "../direction.mjs";
import { tempoForCuts, soundtrack } from "../score.mjs";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
test("换主角与保留原人物分别由剧本和图片编辑共同约束", () => {
  assert.match(scriptDirection("product"), /商品图1中的成年模特/);
  assert.match(editDirection("2×2", "product"), /SAME adult model/);
  assert.match(editDirection("2×2", "product"), /supporting actors distinct/);
  assert.doesNotMatch(
    editDirection("2×2", "product"),
    /Keep the original identities/,
  );
  assert.match(
    editDirection("2×2", "original"),
    /Keep the original identities/,
  );
  assert.match(scriptDirection("original"), /反应/);
});
test("配乐覆盖整条时间轴，规则快切落在节拍上，原声不混入合成音乐", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "shimu-score-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const shots = [0, 18, 36, 54, 72].map((from) => ({ from }));
  const grid = tempoForCuts(shots);
  assert.equal(grid.bpm, 100);
  const filters = await soundtrack({ sound: "beat", shots }, {}, dir, 90);
  assert.ok(filters.some((x) => x.includes("amix")));
  const pcm = await readFile(join(dir, "score.pcm"));
  assert.equal(pcm.length, 48000 * 3 * 4);
  assert.ok(pcm.some((x) => x));
  assert.deepEqual(await soundtrack({ sound: "natural" }, {}, dir, 90), []);
  const h = {
    media: (id) => id,
    input: (id) => ["-i", id],
    probe: async () => ({ streams: [{ codec_type: "audio" }] }),
  };
  const source = await soundtrack(
    { video: "ref", sound: "source" },
    h,
    dir,
    90,
  );
  assert.ok(source.includes("1:a:0"));
  assert.ok(!source.some((x) => x.includes("amix")));
});
