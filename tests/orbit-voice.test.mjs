import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { linuxVoice } from "../orbit-voice.mjs";

const run = promisify(execFile);
const ffmpeg = (...args) =>
  run("ffmpeg", ["-v", "error", "-y", ...args], { maxBuffer: 64 * 1024 ** 2 });
const input = (p) => ["-i", p];
const probe = async (p) =>
  JSON.parse(
    (
      await run("ffprobe", [
        "-v", "error",
        "-show_entries", "stream=codec_type:format=duration",
        "-of", "json", "-i", p,
      ])
    ).stdout,
  );

// Fake edge-tts: 记录收到的完整 argv，仅用 --text 的单句生成 1 秒正弦 mp3。
// 通过 FAKE_FAIL_TIMES 控制前 N 次失败，验证重试；绝不联网。
const fakeBin = join(tmpdir(), "qw-orbit-voice-fake-" + process.pid + ".mjs");
const logFile = join(tmpdir(), "qw-orbit-voice-argv-" + process.pid + ".jsonl");
await writeFile(
  fakeBin,
  `import { appendFileSync, writeFileSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(logFile)}, JSON.stringify(args) + "\\n");
const fails = Number(process.env.FAKE_FAIL_TIMES || 0);
const state = ${JSON.stringify(logFile)} + ".count";
let n = 0;
try { n = Number(readFileSync(state, "utf8")); } catch {}
writeFileSync(state, String(n + 1));
if (n < fails) { console.error("fake edge failure"); process.exit(1); }
const text = args[args.indexOf("--text") + 1];
if (!text || text.length > 120) process.exit(2);
const out = args[args.indexOf("--write-media") + 1];
execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i",
  "sine=frequency=440:duration=1", "-c:a", "libmp3lame", out]);
`,
);

async function harness(t, dir) {
  return {
    media: (id) => join(dir, id),
    input,
    probe,
    run: async (bin, args) =>
      (
        await run(bin === "ffmpeg" ? bin : process.execPath, bin === "ffmpeg" ? args : [fakeBin, ...args], {
          maxBuffer: 64 * 1024 ** 2,
        })
      ).stdout,
  };
}
async function fresh(t) {
  const dir = await mkdtemp(join(tmpdir(), "orbit-voice-"));
  await rm(logFile, { force: true });
  await rm(logFile + ".count", { force: true });
  delete process.env.FAKE_FAIL_TIMES;
  t.after(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(logFile, { force: true });
    await rm(logFile + ".count", { force: true });
  });
  return dir;
}
const turn = { shot: 1, role: "阿禾", line: "泡多，不代表刷得干净。" };
const readLog = async () =>
  (await readFile(logFile, "utf8")).trim().split("\n").map((l) => JSON.parse(l));

test("双角色声线正确、只上传单句台词、产出可探真wav且按哈希缓存", async (t) => {
  const dir = await fresh(t);
  const h = await harness(t, dir);
  const a = await linuxVoice(turn, h);
  const b = await linuxVoice({ ...turn, role: "岚博士" }, h);
  assert.match(a.id, /^[a-f0-9-]{36}\.wav$/);
  assert.notEqual(a.id, b.id);
  assert.ok(a.duration > 0.5 && a.duration <= 30);
  const info = await probe(h.media(a.id));
  assert.ok(info.streams.some((s) => s.codec_type === "audio"));
  const log = await readLog();
  assert.equal(log.length, 2);
  assert.equal(log[0][log[0].indexOf("--voice") + 1], "zh-CN-XiaoxiaoNeural");
  assert.equal(log[1][log[1].indexOf("--voice") + 1], "zh-CN-XiaoyiNeural");
  assert.ok(log[0].includes("--rate=+10%"));
  assert.equal(log[0][log[0].indexOf("--text") + 1], turn.line);
  // 除单句台词外无任何项目内容进入 argv
  assert.ok(log[0].every((s) => !/job|title|play|dialogue|sk-/.test(s)));
  // 缓存命中：同句第二次不再调用 edge
  const again = await linuxVoice(turn, h);
  assert.deepEqual(again, a);
  assert.equal((await readLog()).length, 2);
});

test("失败自动重试后成功，临时文件清理干净", async (t) => {
  const dir = await fresh(t);
  process.env.FAKE_FAIL_TIMES = "2";
  const h = await harness(t, dir);
  const a = await linuxVoice(turn, h);
  assert.ok(a.duration > 0);
  assert.equal((await readLog()).length, 3);
  const { readdir } = await import("node:fs/promises");
  const left = await readdir(dir);
  assert.deepEqual(left, [a.id]); // 无残留 mp3/临时 wav
});

test("三次全败则报错且不留半成品缓存", async (t) => {
  const dir = await fresh(t);
  process.env.FAKE_FAIL_TIMES = "3";
  const h = await harness(t, dir);
  await assert.rejects(() => linuxVoice(turn, h), /Edge 配音失败/);
  const { readdir } = await import("node:fs/promises");
  assert.deepEqual(await readdir(dir), []);
});

test("拒绝非法角色、空台词与超长台词，不发起任何调用", async (t) => {
  const dir = await fresh(t);
  const h = await harness(t, dir);
  await assert.rejects(() => linuxVoice({ ...turn, role: "旁白" }, h), /角色/);
  await assert.rejects(() => linuxVoice({ ...turn, line: " " }, h), /台词/);
  await assert.rejects(() => linuxVoice({ ...turn, line: "长".repeat(121) }, h), /台词/);
  assert.equal(await stat(logFile).catch(() => null), null);
  await rm(fakeBin, { force: true });
});