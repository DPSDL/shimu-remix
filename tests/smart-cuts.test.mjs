import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mergeCuts, reviewCuts } from "../smart-cuts.mjs";
import { inspect, timeline } from "../match.mjs";
import { videoEstimate } from "../public/estimate.mjs";

// Anonymous cut timestamps from the 40s upload. No original media required.
const points = [
  2.266667, 3.333333, 3.4, 3.566667, 3.666667, 5.066667, 5.333333, 7.266667,
  8.266667, 9.233333, 10.466667, 12.466667, 12.5, 12.633333, 12.8, 13.133333,
  13.3, 13.4, 13.966667, 14.133333, 15.533333, 16.233333, 16.633333, 16.833333,
  17, 17.166667, 17.5, 17.833333, 18.433333, 19.733333, 19.966667, 20.133333,
  20.333333, 20.466667, 20.533333, 20.866667, 21.566667, 21.633333, 21.733333,
  22.533333, 23.133333, 23.733333, 25.133333, 26.366667, 26.4, 26.466667,
  26.533333, 27.566667, 29.633333, 30.933333, 32.066667, 32.8, 33.633333,
  34.466667, 34.533333, 34.7, 34.866667, 35.066667,
];
const h = {
  media: (id) => id,
  input: (id) => ["-i", id],
  probe: async () => ({ format: { duration: 40.054422 } }),
  run: async (cmd) =>
    cmd === "ffprobe"
      ? '{"streams":[{"width":1080,"height":1920}]}'
      : points.map((t) => "lavfi.scd.time: " + t).join("\n"),
};
const job = () =>
  inspect(
    {
      video: randomUUID() + ".mp4",
      photos: ["test.png"],
      model: "stub",
      director: true,
    },
    h,
    false,
  );

test("线上40秒时间轴不再拦截，保留原始切点，AI仅选择已有边界", async () => {
  const j = await job();
  assert.deepEqual(j.cutReview.points, points);
  assert.equal(j.shots.length, 41);
  const keep = [3, 9, 13, 22, 33];
  const groups = mergeCuts(j.shots, keep);
  assert.ok(groups.length < 41);
  for (const n of keep)
    assert.ok(groups.some((g) => g.from === j.shots[n - 1].from));
  let end = 0;
  for (const g of groups) {
    assert.equal(g.from, end);
    end += g.frames;
    assert.ok(g.frames <= 150 && g.keys.every((k) => k >= g.from && k < end));
  }
  assert.equal(end, 1202);
  assert.equal(groups.filter((g) => g.detectedCut).length, keep.length);
  assert.equal(
    mergeCuts(
      j.shots,
      j.shots.slice(1).map((_, i) => i + 2),
    ).length,
    41,
  );
  for (const bad of [null, [0], [2, 2], [3, 2], ["3"], [1], [42]])
    assert.throws(() => mergeCuts(j.shots, bad), /编号无效/);
});

test("极端快切仍覆盖全片，适配剧本模型80镜输入上限", () => {
  const shots = timeline(
    60,
    Array.from({ length: 224 }, (_, i) => ((i + 1) * 8) / 30),
  );
  const out = mergeCuts(
    shots,
    shots.slice(1).map((_, i) => i + 2),
  );
  assert.equal(out.length, 80);
  assert.equal(
    out.reduce((sum, g) => sum + g.frames, 0),
    1800,
  );
  assert.ok(out.every((g) => g.frames <= 150));
});

test("真实ffmpeg抽取41镜首尾，批量复用同一个AI判断，断点恢复不再分析", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "cuts-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const j = await job(),
    other = await job();
  other.video = j.video;
  const run = promisify(execFile);
  const local = {
    ...h,
    input: () => ["-f", "lavfi", "-i", "testsrc2=s=96x160:r=30:d=40.054422"],
    run: (bin, args) => run(bin, args),
  };
  let calls = 0;
  const decide = async (model, shots, sheets) => {
    calls++;
    assert.equal(sheets.length, 6);
    assert.ok(sheets.every((s) => s.startsWith("data:image/jpeg;base64,/9j")));
    return [2, 5, 11, 21];
  };
  await Promise.all(
    [j, other].map((item) => reviewCuts(item, local, dir, decide)),
  );
  await reviewCuts(j, local, dir, decide);
  assert.equal(calls, 1);
  assert.ok(j.cutReview.done && j.shots.length < 41);
  assert.deepEqual(
    j.shots.map((s) => s.keys),
    other.shots.map((s) => s.keys),
  );
  assert.notEqual(j.shots[0].token, other.shots[0].token);
});

test("模型返回越界编号不改原任务，可在人工重试后继续", async (t) => {
  const j = await job(),
    before = structuredClone(j);
  const dir = await mkdtemp(join(tmpdir(), "cuts-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const local = {
    ...h,
    run: async () => {
      for (let i = 1; i <= 6; i++)
        await writeFile(dir + "/cuts" + i + ".jpg", "stub");
    },
  };
  await assert.rejects(
    reviewCuts(j, local, dir, async () => [99]),
    /编号无效/,
  );
  assert.deepEqual(j, before);
  await reviewCuts(j, local, dir, async () => [3, 9]);
  assert.ok(j.cutReview.done);
});

test("确认前按实际分组估算，缺少价格不显示虚假金额", () => {
  const j = { requests: 2, requestSeconds: [5, 9] };
  assert.match(videoEstimate([j]), /2 次 Muse 请求，共申请 14 秒.*未配置/);
  assert.match(
    videoEstimate([
      { ...j, unitPrice: 0.5 },
      { ...j, unitPrice: 1 },
    ]),
    /4 次.*28 秒.*21.00/,
  );
});
