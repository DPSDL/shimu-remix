import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { beats } from "../orbit.mjs";
import {
  renderOrbitFilm,
  turnPlan,
  speechPlan,
  captionPlan,
  pickFont,
} from "../orbit-cut.mjs";
const run = promisify(execFile);
const ffmpeg = (...args) => run("ffmpeg", ["-v", "error", "-y", ...args], { maxBuffer: 64 * 1024 ** 2 });
const input = (p) => ["-i", p];
const probe = async (p) =>
  JSON.parse(
    (
      await run("ffprobe", [
        "-v", "error",
        "-show_entries", "stream=codec_type,nb_frames:format=duration",
        "-of", "json", "-i", p,
      ])
    ).stdout,
  );
async function meanVolumeDb(path) {
  const { stderr } = await run("ffmpeg", [
    "-hide_banner", "-i", path, "-vn",
    "-af", "volumedetect", "-f", "null", "-",
  ], { maxBuffer: 64 * 1024 ** 2 });
  return Number(/mean_volume: (-?[\d.]+) dB/.exec(stderr)[1]);
}
// 17 short turns pinned to the orbit timeline's start shots; lengths respect
// each window's字数上限 just like assemble() enforces.
const starts = [1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 14, 15, 17, 18, 20, 22];
const lines = [
  "牙膏一刷就起泡，泡越多刷得越干净吗？",
  "先别急着下结论。",
  "空气？",
  "咱试试。",
  "看这排刷毛。",
  "只挪灯光。",
  "刷毛在动。",
  "气泡升起来了。",
  "表面张力变小了。",
  "看这支牙膏的结构。",
  "还有泡泡！",
  "泡沫不代表干净。",
  "边界呢？",
  "原来我光顾着看泡沫，没留意刷毛怎么带动空气。",
  "那怎么挑？",
  "看成分表。",
  "点详情看看。",
];
const dialogue = starts.map((shot, i) => ({
  shot,
  role: i % 2 ? "岚博士" : "阿禾",
  line: lines[i],
}));
const shots = () =>
  beats.map((b, i) => ({
    index: i + 1,
    image: null,
    seconds: ((b.to ?? 1530) - b.from) / 30,
  }));

test("17句对白严格覆盖51秒时间轴，字幕分句不越界", () => {
  const plan = turnPlan(dialogue, shots());
  assert.equal(plan.length, 17);
  assert.equal(plan[0].from, 0);
  assert.equal(plan.at(-1).from + plan.at(-1).frames, 1530);
  for (let i = 1; i < plan.length; i++)
    assert.equal(plan[i - 1].from + plan[i - 1].frames, plan[i].from);
  const caps = captionPlan("泡沫多，不等于刷得干净！关键看刷毛怎么带动空气。", 90, 30);
  assert.ok(caps.length >= 2);
  assert.equal(caps[0].from, 30);
  assert.equal(caps.at(-1).to, 120);
  assert.throws(() => speechPlan(30, 60), /台词过长/);
  assert.ok(speechPlan(1.5, 60).speed >= 0.7);
  assert.throws(() => turnPlan(dialogue, shots().slice(0, 21)), /22镜/);
});

test(
  "离线实跑：静帧补位配音预览为51秒可播成片，配乐压低、非静音、入作品库标记如实",
  { timeout: 600000, skip: process.platform !== "darwin" && "需要 macOS 中文语音" },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "orbit-cut-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const media = (id) => join(dir, id);
    const published = [];
    const h = {
      media,
      input,
      probe,
      tmp: async () => {
        const d = join(dir, "private-" + randomUUID());
        return d;
      },
      run: async (bin, args) => (await run(bin, args, { maxBuffer: 64 * 1024 ** 2 })).stdout,
      works: {
        publish: async (result, headers) => {
          published.push({ result, headers });
          return { ...result, saved: true };
        },
      },
    };
    const font = await pickFont();
    assert.ok(font.length > 0);
    // 22 still frames; two shots get real 2s clips, one with audio.
    const list = shots();
    for (const s of list) {
      s.image = randomUUID() + ".jpg";
      await ffmpeg(
        "-f", "lavfi", "-i", "color=c=0x334455:s=432x768:d=0.1",
        "-frames:v", "1", media(s.image),
      );
    }
    const voiced = randomUUID() + ".mp4", silentClip = randomUUID() + ".mp4";
    await ffmpeg(
      "-f", "lavfi", "-i", "color=c=blue:s=432x768:d=2:r=30",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
      media(voiced),
    );
    await ffmpeg(
      "-f", "lavfi", "-i", "color=c=green:s=432x768:d=2:r=30",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-an",
      media(silentClip),
    );
    list[0].clip = voiced;
    list[0].clipAudio = true;
    list[1].clip = silentClip;
    list[1].clipAudio = false;
    list[4].failed = true;
    const j = {
      id: randomUUID(),
      title: "牙膏起泡实验",
      shots: list,
      dialogue,
      fillFailed: true,
      music: true,
    };
    // Without explicit fill consent a missing clip must refuse to cut.
    await assert.rejects(
      renderOrbitFilm({ ...j, fillFailed: false }, h),
      /分镜静帧补位/,
    );
    const out = await renderOrbitFilm(j, h);
    assert.equal(out.frames, 1530);
    assert.equal(out.seconds, 51);
    assert.equal(out.missing, 20);
    assert.equal(out.sound, "dub");
    assert.equal(out.dubbed, 17);
    assert.equal(out.voice, true);
    assert.equal(out.silent, false);
    assert.match(out.name, /分镜补位/);
    assert.match(out.name, /配音/);
    const meta = await probe(media(out.id));
    const v = meta.streams.find((s) => s.codec_type === "video");
    assert.equal(+v.nb_frames, 1530);
    assert.ok(Math.abs(+meta.format.duration - 51) < 0.08);
    assert.ok(meta.streams.some((s) => s.codec_type === "audio"));
    const loud = await meanVolumeDb(media(out.id));
    assert.ok(loud > -30 && loud < -8, "成片须有可听音量且不削波，实测 " + loud);
    assert.equal(published.length, 1);
    assert.equal(published[0].result.missing, 20);
    assert.match(
      decodeURIComponent(published[0].headers["x-work-name"]),
      /分镜补位/,
    );
    // Verified-source turn: shot 1 has a real audio track, use it verbatim.
    const mixed = await renderOrbitFilm(
      { ...j, verifiedTurns: [1] },
      h,
    );
    assert.equal(mixed.dubbed, 16);
    assert.equal(mixed.verified, 1);
    assert.equal(mixed.sound, "mixed");
    assert.match(mixed.name, /已核对原声/);
    // Unverified ambience must never count as dialogue: shot 2 has no audio,
    // marking it verified silently falls back to dub, never uses ambience.
    const fallback = await renderOrbitFilm({ ...j, verifiedTurns: [2] }, h);
    assert.equal(fallback.dubbed, 17);
    assert.equal(fallback.sound, "dub");
    // 审片带标记成片：标注待复核，可入作品库，元数据如实。
    list[4].auditReason = "首帧已拿起，缺少空手起点";
    const audited = await renderOrbitFilm({ ...j, audit: true }, h);
    assert.equal(audited.audit, true);
    assert.match(audited.name, /待复核/);
    assert.equal(audited.frames, 1530);
    assert.equal(published.length, 4);
    assert.match(
      decodeURIComponent(published[3].headers["x-work-name"]),
      /待复核/,
    );
    assert.equal(published[3].result.audit, true);
  },
);