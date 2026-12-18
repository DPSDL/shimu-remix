// P0 声画审核（离线本地分析，无 Muse / 无付费 / 无真实 AI 调用）。
//
// 边界与诚实性：
// - 本模块只用 ffmpeg/ffprobe 做可测量的声学/画面分析。
// - "voiced" 仅表示在台词镜的期望窗口内实测到有效声音能量，
//   不做 ASR、不做口型比对，不能证明"说对了台词"（见 VERIFICATION_LIMITS）。
// - 无音轨、全静音、能量不足一律不冒充有人声；配乐轨在分镜层不参与检测。
//
// 集成契约（供 match.mjs 后续接入，本模块不改动 match.mjs）：
//   import { checkDelivery, analyzeAudio, analyzeFreeze, buildDeliveryPlan } from "./delivery.mjs";
//   const report = await checkDelivery(j, h);           // 纯分析，不写 j、不落盘任务、不发布
//   report.verdict: "pass" | "review" | "fail"
//   report.shots[i]: { index, dialogue, verdict, reasons[], audio{...}, video{...} }
//   report.plan: { mode: "full" | "degraded", keep[], stills[], faultGroups[], renderShots[] }
//   renderShots 可直接替换 j.shots 传给 renderMatch 生成"有声完整降级预览"
//   （下一轮接线；本轮只输出计划与本地验证）。
//   h 需要提供: media(id), input(path), run(bin, args) -> stdout（stderr 需并入
//   返回值或额外提供 runLog；本模块用 h.runLog ?? h.run 读取滤镜日志）。

const DEFAULTS = {
  silenceNoiseDb: -45, // silencedetect 噪声门限
  silenceMinSec: 0.25, // 小于该时长的停顿不算静音区间
  voicedMinDb: -40, // 期望窗口内 mean_volume 低于此值视为无声/能量不足
  voicedMinCoverage: 0.6, // 期望窗口内非静音覆盖率下限
  voicedMinSec: 0.25, // 单镜有效发声总时长下限
  freezeNoiseDb: -55, // freezedetect 噪声容差
  freezeMinSec: 0.8, // 连续静止超过该时长判定明显静帧
  tailPadFrames: 2, // 短尾片 tpad 克隆补帧容忍（与渲染端 stop 克隆一致）
  edgeToleranceSec: 0.12, // 窗口边缘对齐容差（编码取整）
};

export const VERIFICATION_LIMITS = Object.freeze({
  asr: "not_done", // 未做语音识别，台词内容未核对
  lipsync: "not_done", // 未做口型比对
  voiceIdentity: "not_done", // 未核对音色/说话人
  energyOnly:
    "voiced=期望窗口内实测到有效声音能量；纯配乐/环境声也可能触发，不能据此确认是人声台词",
  method: "ffmpeg silencedetect/volumedetect/freezedetect 本地实测",
});

function ensure(ok, reason) {
  if (!ok) throw Error(reason);
}
const round3 = (x) => Math.round(x * 1000) / 1000;

// 解析 silencedetect 输出为静音区间 [{start,end}]。
// silence_start 无配对 end（响到文件尾）时按 duration 收尾。
export function parseSilences(log, duration) {
  const out = [];
  let open = null;
  for (const m of log.matchAll(
    /silence_(start|end): (-?[\d.]+)(?:.*?silence_duration: (-?[\d.]+))?/g,
  )) {
    if (m[1] === "start") open = +m[2];
    else if (open !== null) {
      out.push({ start: Math.max(0, open), end: +m[2] });
      open = null;
    }
  }
  if (open !== null)
    out.push({ start: Math.max(0, open), end: duration });
  // apad 会在文件结尾之后补零并触发越界的 silence_end；按真实时长裁剪。
  return out
    .map((s) => ({ start: round3(s.start), end: round3(Math.min(s.end, duration)) }))
    .filter((s) => s.end > s.start);
}

// 求 [from,to) 窗口内静音总时长（区间裁剪求交）。
export function silenceWithin(silences, from, to) {
  let total = 0;
  for (const s of silences)
    total += Math.max(0, Math.min(s.end, to) - Math.max(s.start, from));
  return total;
}

// 非静音（有效声音）区间 = 窗口减去静音。
export function voicedSpans(silences, from, to) {
  const spans = [];
  let cursor = from;
  for (const s of silences) {
    const a = Math.max(s.start, from),
      b = Math.min(s.end, to);
    if (b <= a) continue;
    if (a > cursor) spans.push({ start: round3(cursor), end: round3(a) });
    cursor = Math.max(cursor, b);
  }
  if (cursor < to) spans.push({ start: round3(cursor), end: round3(to) });
  return spans.filter((s) => s.end - s.start >= 0.01);
}

// 解析 freezedetect 输出为静止区间；freeze_start 无配对 end 时按 duration 收尾。
export function parseFreezes(log, duration) {
  const out = [];
  let open = null;
  for (const m of log.matchAll(
    /lavfi\.freeze\.(start|end): (-?[\d.]+)/g,
  )) {
    if (m[1] === "start") open = +m[2];
    else if (open !== null) {
      out.push({ start: Math.max(0, open), end: +m[2] });
      open = null;
    }
  }
  if (open !== null) out.push({ start: Math.max(0, open), end: duration });
  return out
    .map((s) => ({ start: round3(s.start), end: round3(Math.min(s.end, duration)) }))
    .filter((s) => s.end > s.start);
}

// 与 renderMatch 完全一致的镜头播放参数（rate / 源内 seek 秒 / 镜头时长）。
// 不修改 match.mjs；此处按同一公式独立计算，保证检测窗口对齐实际成片。
export function shotWindow(s) {
  const clip = s.clip;
  const rate = clip
    ? Math.min(
        clip.realtime ? 1 : 1.25,
        Math.min(1.25, clip.duration / ((clip.groupFrames || s.frames) / 30)),
      )
    : 1;
  const time = s.frames / 30;
  const seek = clip?.offset ? (clip.offset / 30) * rate : 0;
  // 源片在 seek 之后可用的内容能覆盖镜头多少秒（超出部分渲染端 tpad 克隆补帧）。
  const covered = clip ? Math.min(time, (clip.duration - seek) / rate) : 0;
  return { rate, seek, time, covered, pad: Math.max(0, time - covered) };
}

// 单镜音频实测：整段 mean/max 电平 + 静音区间。返回原始测量，不做判定。
export async function analyzeAudio(path, h, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const meta = await h.probe(path);
  const duration = +meta.format.duration;
  const hasAudio = meta.streams.some((s) => s.codec_type === "audio");
  if (!hasAudio)
    return { hasAudio: false, duration, silences: [], meanDb: null, maxDb: null };
  const runLog = h.runLog ?? h.run;
  const silLog = await runLog("ffmpeg", [
    "-hide_banner",
    "-nostats",
    ...h.input(path),
    "-vn",
    // apad 保证尾部静音也会输出配对的 silence_end（时长截断在解析端做）。
    "-af",
    `silencedetect=noise=${o.silenceNoiseDb}dB:d=${o.silenceMinSec},apad=whole_dur=${Math.ceil(duration) + 2}`,
    "-f",
    "null",
    "-",
  ]);
  const volLog = await runLog("ffmpeg", [
    "-hide_banner",
    "-nostats",
    ...h.input(path),
    "-vn",
    "-af",
    "volumedetect",
    "-f",
    "null",
    "-",
  ]);
  const mean = /mean_volume: (-?[\d.]+|-?inf) dB/.exec(volLog);
  const max = /max_volume: (-?[\d.]+|-?inf) dB/.exec(volLog);
  // JSON 不支持 -Infinity；数字静音下限 -99dB 已远低于任何可闻阈值。
  const db = (m) =>
    m ? (/inf/.test(m[1]) ? -99 : +m[1]) : null;
  return {
    hasAudio: true,
    duration,
    silences: parseSilences(String(silLog), duration),
    meanDb: db(mean),
    maxDb: db(max),
  };
}

// 单镜画面静帧实测（降分辨率加速，不改时间轴）。
export async function analyzeFreeze(path, h, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const runLog = h.runLog ?? h.run;
  const log = await runLog("ffmpeg", [
    "-hide_banner",
    "-nostats",
    ...h.input(path),
    "-an",
    "-vf",
    `scale=160:-2,freezedetect=noise=${o.freezeNoiseDb}dB:d=${o.freezeMinSec}`,
    "-f",
    "null",
    "-",
  ]);
  const meta = await h.probe(path);
  return { freezes: parseFreezes(String(log), +meta.format.duration) };
}

// 共享 clip / 短尾片的期望台词窗口。
// 对白镜定义：natural/source 模式下所有镜头都应有台词（缺 clip 的镜头
// 同样按对白镜要求，判为缺镜）；beat 配乐模式没有台词镜。
// 非对白场景用 s.dialogue=false 或 opts.dialogueExpected 显式豁免。
function expectation(j, s, opts) {
  if (typeof s.dialogue === "boolean") return s.dialogue;
  if (typeof opts.dialogueExpected === "function")
    return !!opts.dialogueExpected(s);
  return (j.sound ?? "natural") !== "beat";
}

// 判定单镜声音。measured 为 analyzeAudio 的结果；w 为 shotWindow。
// levelDb 可选：期望窗口单独实测的 mean_volume（共享 clip 时整段均值
// 会被其他镜的声音抬高，须以窗口实测为准）。
export function judgeShotAudio({ dialogue, hasClip, measured, w, levelDb }, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  if (!hasClip)
    return {
      verdict: dialogue ? "silent" : "skipped",
      reasons: dialogue ? ["missing_clip"] : [],
      window: null,
      voicedSeconds: 0,
      coverage: 0,
      meanDb: null,
      silences: [],
    };
  if (!measured.hasAudio)
    return {
      verdict: dialogue ? "silent" : "no_track",
      reasons: dialogue ? ["no_audio_track"] : [],
      window: null,
      voicedSeconds: 0,
      coverage: 0,
      meanDb: null,
      silences: [],
    };
  // 期望窗口：源内 [seek, seek + covered*rate]，映射到镜头时间轴 [0, covered]。
  // 只按实际 offset 范围检测，短尾片不把 tpad 克隆补帧段算作应发声区间。
  const from = w.seek,
    to = Math.min(measured.duration, w.seek + w.covered * w.rate);
  const span = Math.max(0, to - from);
  if (!dialogue)
    return {
      window: { from: round3(from), to: round3(to), covered: round3(w.covered) },
      voicedSeconds: 0,
      coverage: 0,
      meanDb: measured.meanDb,
      silences: [],
      verdict: "not_required",
      reasons: [],
    };
  const silences = measured.silences;
  const voiced = voicedSpans(silences, from, to);
  const voicedSeconds = round3(voiced.reduce((t, v) => t + v.end - v.start, 0));
  const coverage = span > 0 ? voicedSeconds / span : 0;
  const localSilences = silences
    .map((s) => ({
      start: round3(Math.max(s.start, from) - from),
      end: round3(Math.min(s.end, to) - from),
    }))
    .filter((s) => s.end > s.start);
  const windowDb = levelDb ?? measured.meanDb;
  const base = {
    window: { from: round3(from), to: round3(to), covered: round3(w.covered) },
    voicedSeconds,
    coverage: round3(coverage),
    meanDb: windowDb,
    maxDb: measured.maxDb,
    voicedSpans: voiced.map((v) => ({
      start: round3(v.start - from),
      end: round3(v.end - from),
    })),
    silences: localSilences,
  };
  const reasons = [];
  if (span < o.voicedMinSec) reasons.push("window_too_short");
  if (windowDb !== null && windowDb !== undefined && windowDb < o.voicedMinDb)
    reasons.push("level_too_low");
  if (voicedSeconds < o.voicedMinSec) reasons.push("no_effective_voice");
  else if (coverage < o.voicedMinCoverage) reasons.push("low_coverage");
  if (w.pad * 30 > o.tailPadFrames + 0.5) reasons.push("short_tail");
  return {
    ...base,
    verdict: reasons.some((r) => r !== "short_tail")
      ? "silent"
      : reasons.length
        ? "weak"
        : "voiced",
    reasons,
  };
}

// 判定单镜画面静帧。freezes 为源内区间，映射到镜头时间轴后与阈值比较。
export function judgeShotVideo({ hasClip, freezes, w }, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  if (!hasClip)
    return { verdict: "still", reasons: ["missing_clip"], freezes: [] };
  const from = w.seek,
    to = w.seek + w.covered * w.rate;
  const local = freezes
    .map((f) => ({
      start: Math.max(f.start, from),
      end: Math.min(f.end, to),
    }))
    .filter((f) => f.end > f.start)
    .map((f) => ({
      start: round3((f.start - from) / w.rate),
      end: round3((f.end - from) / w.rate),
    }));
  const longest = local.reduce((m, f) => Math.max(m, f.end - f.start), 0);
  // 尾部补帧本身就是克隆静帧，超过容忍度也计入。
  const frozen = Math.max(longest, w.pad);
  const reasons = [];
  if (frozen >= o.freezeMinSec) reasons.push("frozen");
  if (w.pad * 30 > o.tailPadFrames + 0.5) reasons.push("short_tail");
  return {
    verdict: reasons.includes("frozen") ? "frozen" : "ok",
    frozenSeconds: round3(frozen),
    reasons,
    freezes: local,
  };
}

// 故障组：共享同一 clip id 的镜头归为一组；缺 clip 的镜头各自成组。
export function faultGroups(shots) {
  const groups = new Map();
  shots.forEach((s, i) => {
    const key = s.clip ? "clip:" + s.clip.id : "missing:" + i;
    if (!groups.has(key)) groups.set(key, { key, clip: s.clip?.id ?? null, shots: [] });
    groups.get(key).shots.push(i);
  });
  return [...groups.values()];
}

// 生成降级计划：保留可用镜头（含有声但画面可疑的镜头，交由复审），
// 故障镜头换 anchor 静帧但保留其配音轨（clip.audio 时 renderMatch 用
// anullsrc 替换音轨，因此降级镜如需保声，由调用方在下一轮提供 voice 通道；
// 本轮计划明确标注 keepVoice 意图，不假装 renderMatch 已支持）。
export function buildDeliveryPlan(j, shotReports, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const keep = [],
    stills = [];
  for (const r of shotReports) {
    const broken =
      r.audio.verdict === "silent" ||
      r.video.verdict === "frozen" ||
      r.video.verdict === "still" ||
      r.audio.reasons.includes("short_tail") ||
      r.video.reasons.includes("short_tail");
    (broken ? stills : keep).push(r.index);
  }
  const groups = faultGroups(j.shots).filter((g) =>
    g.shots.some((i) => stills.includes(i)),
  );
  const renderShots = j.shots.map((s, i) => {
    if (!stills.includes(i)) return s;
    // 静帧降级：去 clip 走 anchor；保留原 frames，不缩短总时长。
    const { clip, ...rest } = s;
    return { ...rest, degraded: true, keepVoice: !!clip?.audio };
  });
  return {
    mode: stills.length ? "degraded" : "full",
    keep,
    stills,
    faultGroups: groups,
    renderShots,
    voiceNote:
      "renderMatch 对无 clip 镜头使用 anullsrc；降级保声需下一轮接入 voice 通道",
  };
}

// 窗口单独实测电平（共享 clip 时整段均值会失真，须按 offset 窗口测）。
export async function windowLevelDb(path, from, to, h) {
  const runLog = h.runLog ?? h.run;
  const log = await runLog("ffmpeg", [
    "-hide_banner",
    "-nostats",
    "-ss",
    String(round3(from)),
    "-t",
    String(round3(to - from)),
    ...h.input(path),
    "-vn",
    "-af",
    "volumedetect",
    "-f",
    "null",
    "-",
  ]);
  const mean = /mean_volume: (-?[\d.]+|-?inf) dB/.exec(String(log));
  return mean ? (/inf/.test(mean[1]) ? -99 : +mean[1]) : null;
}

// 主入口：对整个任务做逐镜声画审核。纯分析，无副作用（不写 j、不发布）。
export async function checkDelivery(j, h, opts = {}) {
  ensure(j && Array.isArray(j.shots) && j.shots.length, "缺少分镜");
  const audioCache = new Map(),
    freezeCache = new Map(),
    levelCache = new Map();
  const clipUsers = new Map();
  for (const s of j.shots)
    if (s.clip) clipUsers.set(s.clip.id, (clipUsers.get(s.clip.id) ?? 0) + 1);
  const reports = [];
  for (const [i, s] of j.shots.entries()) {
    const dialogue = expectation(j, s, opts);
    const w = shotWindow(s);
    let audio, video;
    if (!s.clip) {
      audio = judgeShotAudio({ dialogue, hasClip: false, measured: null, w }, opts);
      video = judgeShotVideo({ hasClip: false, freezes: [], w }, opts);
    } else {
      const path = h.media(s.clip.id);
      if (!audioCache.has(s.clip.id))
        audioCache.set(s.clip.id, await analyzeAudio(path, h, opts));
      if (!freezeCache.has(s.clip.id))
        freezeCache.set(s.clip.id, await analyzeFreeze(path, h, opts));
      const measured = audioCache.get(s.clip.id);
      let levelDb;
      if (dialogue && clipUsers.get(s.clip.id) > 1) {
        const from = w.seek,
          to = Math.min(measured.duration, w.seek + w.covered * w.rate);
        const key = s.clip.id + ":" + round3(from) + ":" + round3(to);
        if (!levelCache.has(key))
          levelCache.set(key, await windowLevelDb(path, from, to, h));
        levelDb = levelCache.get(key);
      }
      audio = judgeShotAudio(
        { dialogue, hasClip: true, measured, w, levelDb },
        opts,
      );
      video = judgeShotVideo(
        { hasClip: true, freezes: freezeCache.get(s.clip.id).freezes, w },
        opts,
      );
    }
    const reasons = [...audio.reasons, ...video.reasons];
    const verdict =
      audio.verdict === "silent" || video.verdict === "frozen"
        ? "fail"
        : reasons.length
          ? "review"
          : "pass";
    reports.push({
      index: i,
      dialogue,
      clip: s.clip?.id ?? null,
      offsetFrames: s.clip?.offset ?? 0,
      verdict,
      reasons,
      audio,
      video,
    });
  }
  const verdict = reports.some((r) => r.verdict === "fail")
    ? "fail"
    : reports.some((r) => r.verdict === "review")
      ? "review"
      : "pass";
  return {
    verdict,
    shots: reports,
    plan: buildDeliveryPlan(j, reports, opts),
    limits: VERIFICATION_LIMITS,
  };
}