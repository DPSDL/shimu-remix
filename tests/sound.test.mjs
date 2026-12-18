import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { renderMatch } from "../match.mjs";
const run = promisify(execFile);
const ffmpeg = (...args) => run("ffmpeg", ["-v", "error", "-y", ...args]);
const input = (p) => ["-i", p];
const probe = async (p) =>
  JSON.parse(
    (
      await run("ffprobe", [
        "-v",
        "error",
        "-show_entries",
        "stream=codec_type:format=duration",
        "-of",
        "json",
        "-i",
        p,
      ])
    ).stdout,
  );
// Real decoded loudness of the final mix, not just stream presence.
async function meanVolumeDb(path) {
  const { stderr } = await run("ffmpeg", [
    "-hide_banner",
    "-i",
    path,
    "-vn",
    "-af",
    "volumedetect",
    "-f",
    "null",
    "-",
  ]);
  return Number(/mean_volume: (-?[\d.]+) dB/.exec(stderr)[1]);
}
test(
  "批量静帧成片实测纯静音并标无声；带原声镜头保留人声且配乐不冒充",
  { timeout: 120000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "shimu-sound-")),
      cwd = process.cwd();
    t.after(async () => {
      process.chdir(cwd);
      await rm(dir, { recursive: true, force: true });
    });
    process.chdir(dir);
    await mkdir(".data");
    const uid = (ext) => randomUUID() + "." + ext;
    const h = {
      media: (id) => ".data/" + id,
      input,
      probe,
      run: async (bin, args) => (await run(bin, args)).stdout,
      works: { publish: async (x) => ({ ...x, saved: true }) },
    };
    // 1s still anchor, 2s voiced clip (440Hz tone stands in for Muse dialogue audio).
    const anchor = uid("jpg"),
      video = uid("mp4"),
      voiced = uid("mp4");
    await ffmpeg(
      "-f",
      "lavfi",
      "-i",
      "color=c=gray:s=360x640:d=0.1",
      "-frames:v",
      "1",
      h.media(anchor),
    );
    await ffmpeg(
      "-f",
      "lavfi",
      "-i",
      "color=c=blue:s=360x640:d=2:r=30",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=2",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-shortest",
      h.media(video),
    );
    await rename(h.media(video), h.media(voiced));
    const base = {
      id: randomUUID(),
      video,
      photos: [],
      ratio: 0.5625,
      duration: 2,
      name: "测试",
      shots: [
        { from: 0, frames: 30, anchor },
        { from: 30, frames: 30, anchor },
      ],
    };
    // Batch still-frame preview: no clips, no sound field.
    const silent = await renderMatch({ ...base }, h);
    assert.equal(silent.sound, "natural");
    assert.equal(silent.voice, false);
    assert.equal(silent.silent, true);
    assert.match(silent.name, /无声/);
    assert.ok((await probe(h.media(silent.id))).streams.some((s) => s.codec_type === "audio"));
    assert.ok((await meanVolumeDb(h.media(silent.id))) < -80);
    // Natural mode with a real voiced clip keeps its audio track audible.
    const natural = await renderMatch(
      {
        ...base,
        sound: "natural",
        shots: [
          { from: 0, frames: 30, anchor, clip: { id: voiced, duration: 2, audio: true } },
          { from: 30, frames: 30, anchor },
        ],
      },
      h,
    );
    assert.equal(natural.voice, true);
    assert.equal(natural.silent, false);
    assert.doesNotMatch(natural.name, /无声/);
    assert.ok((await meanVolumeDb(h.media(natural.id))) > -30);
    // Beat mode without any voiced clip is labelled music-only, never voiced.
    const beat = await renderMatch({ ...base, sound: "beat" }, h);
    assert.equal(beat.voice, false);
    assert.equal(beat.silent, false);
    assert.match(beat.name, /配乐无人声/);
    assert.ok((await meanVolumeDb(h.media(beat.id))) > -40);
  },
);
