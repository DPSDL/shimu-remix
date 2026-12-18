import { randomUUID, createHash } from "node:crypto";
import { rename, rm, stat } from "node:fs/promises";

// Linux dubbing for the orbit cut, matching turnVoice(t, h) in orbit-cut.mjs:
// same inputs, same { id, duration } result, cached mono 48kHz wav per turn.
// Two female zh-CN Edge voices: Xiaoxiao for 阿禾, Xiaoyi for 岚博士, natural
// fast pace (+10%). Only the single turn line is ever sent to the TTS binary;
// no titles, prompts, job JSON or other project content leave this function.
const EDGE_BIN = process.env.SHIMU_EDGE_TTS || "/opt/shimu/voice/bin/edge-tts";
const MAX_LINE = 120; // 单句台词上限，超出即拒绝，避免上传长文本
const MAX_SECONDS = 30; // 单句配音时长上限
const ATTEMPTS = 3; // 失败重试次数（含首次）

function ensure(v, msg) {
  if (!v) throw Error(msg);
}

export async function linuxVoice(t, h) {
  ensure(
    t && (t.role === "阿禾" || t.role === "岚博士"),
    "角色须为阿禾或岚博士",
  );
  ensure(
    typeof t.line === "string" && t.line.trim() && t.line.length <= MAX_LINE,
    "台词须为非空单句，且不超过" + MAX_LINE + "字",
  );
  const voice = t.role === "阿禾" ? "zh-CN-XiaoxiaoNeural" : "zh-CN-XiaoyiNeural";
  const key = createHash("sha256")
    .update(JSON.stringify(["orbit-voice-v1", voice, "+10%", t.line]))
    .digest("hex")
    .slice(0, 32);
  const id = key.replace(/^(.{8})(.{4})(.{4})(.{4})(.+)$/, "$1-$2-$3-$4-$5.wav");
  const file = h.media(id);
  if (!(await stat(file).catch(() => null))) {
    const tmp = h.media(randomUUID() + ".mp3"),
      dst = h.media(randomUUID() + ".wav");
    try {
      let last = "配音失败";
      for (let i = 0; i < ATTEMPTS; i++) {
        try {
          // execFile 语义：参数数组直达进程，不做 shell 拼接；"--" 后仅单句台词。
          await h.run(EDGE_BIN, [
            "--voice", voice,
            "--rate=+10%",
            "--text", t.line,
            "--write-media", tmp,
          ]);
          await h.run("ffmpeg", [
            "-v", "error", "-y",
            ...h.input(tmp),
            "-af",
            "silenceremove=start_periods=1:start_threshold=-48dB:start_silence=0.025,areverse,silenceremove=start_periods=1:start_threshold=-48dB:start_silence=0.045,areverse,aresample=48000",
            "-ac", "1",
            dst,
          ]);
          const probed = await h.probe(dst);
          const seconds = Number(probed.format.duration);
          ensure(
            Number.isFinite(seconds) && seconds > 0.05 && seconds <= MAX_SECONDS,
            "配音时长异常（空音频或超过" + MAX_SECONDS + "秒）",
          );
          ensure(
            probed.streams?.some((s) => s.codec_type === "audio"),
            "配音文件不含音频流",
          );
          await rename(dst, file);
          last = null;
          break;
        } catch (e) {
          last = e.message;
          await Promise.all([tmp, dst].map((f) => rm(f, { force: true })));
        }
      }
      ensure(!last, "Edge 配音失败：" + last);
    } finally {
      await Promise.all([tmp, dst].map((f) => rm(f, { force: true })));
    }
  }
  const duration = Number((await h.probe(file)).format.duration);
  ensure(Number.isFinite(duration) && duration > 0, "配音为空，请检查台词");
  return { id, duration };
}