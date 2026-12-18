import { randomUUID, createHash } from "node:crypto";
import { mkdir, readFile, writeFile, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { chunks, lengthOf } from "./public/pace.mjs";
import { fitFrames } from "./dub.mjs";
import { beat } from "./beat.mjs";

// Final cut for the 51-second science film: 22 shots, 17 dialogue turns.
// Dialogue is dubbed locally with two macOS Chinese female voices by default;
// Muse ambience is only ever kept when a turn was explicitly verified to
// contain its complete spoken line (dialogueVerified), never by mere presence
// of an audio stream. Music is ducked under speech via sidechaincompress.
const uuid = /^[a-f0-9-]{36}$/;
const FPS = 30;
const TOTAL = 1530; // 51s at 30fps, matches the orbit timeline exactly.
function ensure(v, msg) {
  if (!v) throw Error(msg);
}
const shotFrames = (s) => Math.round(s.seconds * FPS);

// Load and strictly validate the 17-turn dialogue against the shot timeline.
export async function readDialogue(dir, id) {
  ensure(typeof id === "string" && uuid.test(id), "任务编号错误");
  const j = JSON.parse(await readFile(join(dir, id + ".json"), "utf8"));
  const lines = j.play?.dialogue;
  const flex = j.play?.layout === "flex",
    count = flex ? j.play.panels.length : 22;
  ensure(
    Array.isArray(lines) &&
      (flex
        ? lines.length >= 2 && lines.length <= count && lines[0].shot === 1
        : lines.length === 17) &&
      lines.every(
        (t, i) =>
          Number.isInteger(t.shot) &&
          t.shot >= 1 &&
          t.shot <= count &&
          (i ? t.shot > lines[i - 1].shot : true) &&
          typeof t.line === "string" &&
          t.line.trim() &&
          (t.role === "阿禾" || t.role === "岚博士"),
      ),
    "需要已通过的双人对白",
  );
  return { title: j.play.title || "科普成片", dialogue: lines };
}

// Assign each turn to the 30fps frames of its start shot through the next
// turn's start shot; the last turn ends at frame 1530.
export function turnPlan(dialogue, shots) {
  const flexible = shots[0]?.episodeSeconds;
  const frames = flexible ? flexible * FPS : TOTAL;
  ensure(
    flexible
      ? [15, 30, 60].includes(flexible) &&
          shots.every((s) => s.episodeSeconds === flexible)
      : shots.length === 22,
    "经典模式需要22镜，自适应模式须统一时长",
  );
  ensure(
    shots.reduce((n, s) => n + shotFrames(s), 0) === frames,
    "分镜总帧数与目标时长不符",
  );
  const startFrame = (shot) =>
    shots.slice(0, shot - 1).reduce((n, s) => n + shotFrames(s), 0);
  return dialogue.map((t, i) => {
    const from = startFrame(t.shot),
      to = i + 1 < dialogue.length ? startFrame(dialogue[i + 1].shot) : frames;
    ensure(to > from, "对白起始镜号重叠");
    return { ...t, from, frames: to - from };
  });
}

// One cleaned mono voice file per turn, cached by content hash. Two female
// zh_CN voices: Tingting for 阿禾, Flo for 岚博士 (cooler timbre) on macOS;
// on Linux the sibling module orbit-voice.mjs supplies the same contract.
export async function turnVoice(t, h, sayVoice) {
  if (process.platform !== "darwin") {
    const { linuxVoice } = await import("./orbit-voice.mjs");
    return linuxVoice(t, h);
  }
  const voice =
    sayVoice || (t.role === "阿禾" ? "Tingting" : "Flo (中文（中国大陆）)");
  const key = createHash("sha256")
    .update(JSON.stringify(["orbit-cut-v1", voice, t.line]))
    .digest("hex")
    .slice(0, 32);
  const id = key.replace(
    /^(.{8})(.{4})(.{4})(.{4})(.+)$/,
    "$1-$2-$3-$4-$5.wav",
  );
  const file = h.media(id);
  if (!(await stat(file).catch(() => null))) {
    // Raw AIFF stays in the server-private temp dir, never under public media.
    const work = await tempDir(h);
    const tmp = join(work, "say.aiff"),
      dst = join(work, "clean.wav");
    try {
      await h.run("/usr/bin/say", [
        "-v",
        voice,
        "-r",
        "230",
        "-o",
        tmp,
        "--",
        t.line,
      ]);
      await h.run("ffmpeg", [
        "-v",
        "error",
        "-y",
        ...safeInput(tmp),
        "-af",
        "silenceremove=start_periods=1:start_threshold=-48dB:start_silence=0.025,areverse,silenceremove=start_periods=1:start_threshold=-48dB:start_silence=0.045,areverse,aresample=48000",
        "-ac",
        "1",
        dst,
      ]);
      await rename(dst, file);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }
  const duration = Number((await h.probe(file)).format.duration);
  ensure(Number.isFinite(duration) && duration > 0, "配音为空，请检查台词");
  return { id, duration };
}
// Server-private working directory outside the public media namespace.
async function tempDir(h) {
  ensure(typeof h.tmp === "function", "缺少服务端私有临时目录");
  const dir = await h.tmp();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  return dir;
}
// Local AIFF/PCM inputs need explicit demuxer whitelisting; h.input only
// covers the public media formats.
const safeInput = (p) => [
  "-protocol_whitelist",
  "file",
  "-format_whitelist",
  "aiff,pcm_s16le,wav,mov,mp4",
  "-i",
  p,
];

// Fit a turn's speech into its frames; never silently truncate dialogue.
export function speechPlan(actual, frames) {
  const seconds = frames / FPS;
  const speed = actual / (seconds - 0.12);
  ensure(speed <= 1.6, "台词过长，超出本句时间窗，请精简对白");
  return { speed: Math.max(0.7, speed), delay: 0.06 };
}

const fontCandidates = [
  "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
  "/System/Library/Fonts/Hiragino Sans GB.ttc",
  "/System/Library/Fonts/STHeiti Medium.ttc",
  "/usr/share/fonts/google-noto-cjk/NotoSansCJKsc-Bold.otf",
];
export async function pickFont() {
  for (const f of fontCandidates) if (await stat(f).catch(() => null)) return f;
  throw Error("未找到中文字体，无法绘制字幕");
}
let fontReady;
async function captionFont() {
  fontReady ??= pickFont().then((f) => {
    GlobalFonts.registerFromPath(f, "OrbitCutCN");
    return "OrbitCutCN";
  });
  return fontReady;
}

// Transparent 720x1280 overlay: compliance labels plus one caption line.
// Rendered with @napi-rs/canvas because the local ffmpeg build has no
// drawtext filter; burned in via the overlay filter instead.
// 商品视频只烧正常"广告/AI生成"标签与字幕；审片问题与待复核只留在页面、
// 任务详情、作品名和元数据，不烧进画面。
async function overlayPng(path, caption) {
  const font = await captionFont();
  const canvas = createCanvas(720, 1280),
    ctx = canvas.getContext("2d");
  const label = (text, x, right = false) => {
    ctx.font = "bold 26px " + font;
    const w = ctx.measureText(text).width + 20;
    const left = right ? 720 - 24 - w : x;
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.fillRect(left, 20, w, 40);
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    ctx.fillText(text, left + 10, 49);
  };
  label("广告", 24);
  label("AI生成", 0, true);
  if (caption) {
    ctx.font = "bold 34px " + font;
    const w = Math.min(680, ctx.measureText(caption).width + 28);
    const x = (720 - w) / 2,
      y = 1280 - 200;
    ctx.fillStyle = "rgba(0,0,0,0.55)";
    ctx.fillRect(x, y, w, 54);
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.fillText(caption, 360, y + 39, 652);
    ctx.textAlign = "left";
  }
  await writeFile(path, await canvas.encode("png"));
}

// Subtitle chunks with per-frame windows inside one turn.
export function captionPlan(text, frames, offset) {
  const words = chunks(text);
  const sum = words.reduce((a, b) => a + lengthOf(b), 0);
  const sizes = fitFrames(
    words.map((w) => lengthOf(w) / sum),
    frames,
  );
  let at = offset;
  return words.map((w, k) => {
    const item = { text: w, from: at, to: at + sizes[k] };
    at += sizes[k];
    return item;
  });
}

// j: { id, title, shots:[{index,image,seconds,clip,clipAudio,failed,...}],
//      dialogue, fillFailed, music, verifiedTurns:[shot,...] }
// h: { media, input, probe, run, works }
export async function renderOrbitFilm(j, h) {
  ensure(
    j.shots[0]?.episodeSeconds
      ? j.shots.length >= 2 && j.dialogue.length >= 2
      : j.shots.length === 22 && j.dialogue.length === 17,
    "需要完整分镜和双人对白",
  );
  const totalFrames = (j.shots[0]?.episodeSeconds || 51) * FPS;
  const plan = turnPlan(j.dialogue, j.shots);
  const fill = j.fillFailed === true;
  const missing = j.shots.filter((s) => !s.clip).length;
  ensure(!missing || fill, "有镜头缺少动态素材；可明确选择用分镜静帧补位");
  const verified = new Set(j.verifiedTurns || []);
  const dir = await tempDir(h);
  const font = await pickFont();
  try {
    // ---- voice per turn: verified Muse source or local dub ----
    const turns = [];
    for (const t of plan) {
      const shot = j.shots[t.shot - 1];
      const useSource = verified.has(t.shot) && shot.clip && shot.clipAudio;
      if (useSource) {
        turns.push({
          ...t,
          source: "muse",
          file: h.media(shot.clip),
          fromAudio: true,
        });
        continue;
      }
      const v = await turnVoice(t, h);
      const { speed, delay } = speechPlan(v.duration, t.frames);
      const fitted = dir + "/turn-" + t.shot + ".wav";
      await h.run("ffmpeg", [
        "-v",
        "error",
        "-y",
        ...h.input(h.media(v.id)),
        "-af",
        "atempo=" +
          speed.toFixed(6) +
          ",loudnorm=I=-17:TP=-2:LRA=9,aresample=48000,adelay=" +
          Math.round(delay * 1000) +
          ":all=1,apad",
        "-ac",
        "1",
        "-ar",
        "48000",
        "-t",
        String(t.frames / FPS),
        fitted,
      ]);
      const actual = Number((await h.probe(fitted)).format.duration);
      ensure(
        actual + 0.04 >= Math.min(v.duration / speed + delay, t.frames / FPS),
        "配音被截断，请精简第" + t.shot + "镜起的台词",
      );
      turns.push({ ...t, source: "dub", file: fitted, speed, delay });
    }
    // ---- full-length speech bed with captions ----
    const captions = [];
    const args = ["-v", "error", "-y"];
    const filters = [];
    for (const [k, t] of turns.entries()) {
      if (t.fromAudio) {
        // Verified Muse audio: take the turn window from the clip's own track.
        args.push(
          "-ss",
          String(t.from / FPS - shotStart(j.shots, t.shot)),
          "-t",
          String(t.frames / FPS),
          ...h.input(t.file),
        );
        filters.push(
          "[" +
            k +
            ":a]aresample=48000,aformat=channel_layouts=mono,asetpts=PTS-STARTPTS,adelay=" +
            Math.round((t.from / FPS) * 1000) +
            ":all=1[v" +
            k +
            "]",
        );
      } else {
        args.push(...safeInput(t.file));
        filters.push(
          "[" +
            k +
            ":a]asetpts=PTS-STARTPTS,adelay=" +
            Math.round((t.from / FPS) * 1000) +
            ":all=1[v" +
            k +
            "]",
        );
        const words = captionPlan(
          t.line,
          t.frames - Math.round(t.delay * FPS),
          t.from + Math.round(t.delay * FPS),
        );
        captions.push(...words);
      }
      if (t.fromAudio) captions.push(...captionPlan(t.line, t.frames, t.from));
    }
    filters.push(
      turns.map((_, k) => "[v" + k + "]").join("") +
        "amix=inputs=" +
        turns.length +
        ":duration=longest:normalize=0,apad,atrim=end_sample=" +
        (totalFrames / FPS) * 48000 +
        ",aresample=48000[speech]",
    );
    const speechFile = dir + "/speech.wav";
    await h.run("ffmpeg", [
      ...args,
      "-filter_complex",
      filters.join(";"),
      "-map",
      "[speech]",
      "-ac",
      "1",
      "-ar",
      "48000",
      speechFile,
    ]);
    const speechDur = Number((await h.probe(speechFile)).format.duration);
    ensure(
      Math.abs(speechDur - totalFrames / FPS) < 0.06,
      "对白轨长度与目标不符",
    );

    // ---- per-shot video segments, captions + labels burned in ----
    // The local ffmpeg has no drawtext filter; captions and the persistent
    // 广告/AI生成 labels are pre-rendered PNG layers composited with overlay.
    const names = [];
    let frameAt = 0;
    for (const [i, s] of j.shots.entries()) {
      const frames = shotFrames(s);
      const clip = s.clip;
      const seg = dir + "/" + i + ".mov";
      const inArgs = clip
        ? h.input(h.media(clip))
        : [
            "-loop",
            "1",
            "-framerate",
            String(FPS),
            ...h.input(h.media(s.image)),
          ];
      const texts = captions.filter(
        (c) => c.from < frameAt + frames && c.to > frameAt,
      );
      // Sequential caption layers; the last one stays enabled to the end so
      // the 广告/AI生成 labels persist after the final caption window.
      const layers = [{ text: null, from: 0, to: frames }];
      for (const [k, c] of texts.entries())
        layers.push({
          text: c.text,
          from: Math.max(0, c.from - frameAt),
          to:
            k === texts.length - 1 ? frames : Math.min(frames, c.to - frameAt),
        });
      const args = ["-v", "error", "-y", ...inArgs];
      const filters = [
        "[0:v]scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280,setsar=1,fps=" +
          FPS +
          ",tpad=stop_mode=clone:stop_duration=1,trim=end_frame=" +
          frames +
          ",setpts=PTS-STARTPTS[base]",
      ];
      let prev = "base";
      for (const [k, layer] of layers.entries()) {
        const png = dir + "/" + i + "-" + k + ".png";
        await overlayPng(png, layer.text);
        args.push("-loop", "1", "-framerate", String(FPS), ...h.input(png));
        const tag = k === layers.length - 1 ? "vout" : "s" + k;
        filters.push(
          "[" +
            prev +
            "][" +
            (k + 1) +
            ":v]overlay=0:0:enable='between(n," +
            layer.from +
            "," +
            (layer.to - 1) +
            ")'[" +
            tag +
            "]",
        );
        prev = tag;
      }
      await h.run("ffmpeg", [
        ...args,
        "-filter_complex",
        filters.join(";"),
        "-map",
        "[vout]",
        "-an",
        "-t",
        String(frames / FPS),
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "18",
        "-pix_fmt",
        "yuv420p",
        seg,
      ]);
      const meta = await h.probe(seg);
      ensure(
        meta.streams?.some((x) => x.codec_type === "video"),
        "分镜段无视频流",
      );
      names.push("file " + i + ".mov");
      frameAt += frames;
    }
    ensure(frameAt === totalFrames, "分镜帧数累计错误");
    await writeFile(dir + "/list", names.join("\n") + "\n");
    const videoOnly = dir + "/video.mp4";
    await h.run("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-f",
      "concat",
      "-safe",
      "1",
      "-i",
      dir + "/list",
      "-c",
      "copy",
      videoOnly,
    ]);
    const vmeta = JSON.parse(
      await h.run("ffprobe", [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=nb_frames,duration",
        "-of",
        "json",
        ...safeInput(videoOnly),
      ]),
    );
    ensure(
      +vmeta.streams[0].nb_frames === totalFrames &&
        Math.abs(+vmeta.streams[0].duration - totalFrames / FPS) < 0.05,
      "成片帧数与时长不符，未发布",
    );

    // ---- music bed, ducked under speech ----
    const musicFile = dir + "/music.pcm";
    await writeFile(musicFile, beat(totalFrames / FPS, 112, 0.1));
    const out = dir + "/out.mp4";
    const useMusic = j.music !== false;
    const mixArgs = [
      "-v",
      "error",
      "-y",
      ...safeInput(videoOnly),
      ...safeInput(speechFile),
    ];
    let amap;
    if (useMusic) {
      mixArgs.push("-f", "s16le", "-ar", "48000", "-ac", "2", "-i", musicFile);
      amap =
        "[1:a]asplit=2[sc][sp];[2:a]volume=0.32[m];[m][sc]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=400[duck];[sp][duck]amix=inputs=2:duration=first:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=11[a]";
    } else {
      amap = "[1:a]loudnorm=I=-16:TP=-1.5:LRA=11[a]";
    }
    await h.run("ffmpeg", [
      ...mixArgs,
      "-filter_complex",
      amap,
      "-map",
      "0:v:0",
      "-map",
      "[a]",
      "-c:v",
      "copy",
      "-c:a",
      "aac",
      "-b:a",
      "160k",
      "-ar",
      "48000",
      "-ac",
      "2",
      "-t",
      String(totalFrames / FPS),
      "-movflags",
      "+faststart",
      out,
    ]);
    const id = randomUUID() + ".mp4";
    await rename(out, h.media(id));
    const dubbed = turns.filter((t) => t.source === "dub").length;
    const sound =
      dubbed === j.dialogue.length ? "dub" : dubbed ? "mixed" : "source";
    const name =
      (j.title || "科普成片") +
      " · " +
      totalFrames / FPS +
      "秒" +
      (sound === "dub"
        ? " · 配音"
        : sound === "mixed"
          ? " · 配音+已核对原声"
          : " · 已核对原声") +
      (missing ? " · " + missing + "镜分镜补位" : "") +
      (j.audit === true ? " · 待复核" : "") +
      ".mp4";
    const result = {
      id,
      name,
      frames: totalFrames,
      seconds: totalFrames / FPS,
      sound,
      voice: true,
      silent: false,
      missing,
      dubbed,
      verified: turns.length - dubbed,
      ...(j.audit === true
        ? {
            audit: true,
            auditIssues: (j.auditIssues || []).map((w) => ({
              index: w.index,
              reason: String(w.reason || ""),
            })),
          }
        : {}),
    };
    // works.record requires a video-format ref; an all-still preview has none,
    // so it is returned without a library record instead of a fabricated one.
    const ref = j.shots.find((s) => s.clip)?.clip;
    if (!ref) return { ...result, saved: false };
    return h.works.publish(result, {
      "x-work-name": encodeURIComponent(name),
      "x-work-ref": ref,
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
function shotStart(shots, shot) {
  return shots.slice(0, shot - 1).reduce((n, s) => n + shotFrames(s), 0) / FPS;
}
