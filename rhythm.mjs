import { execFile } from "node:child_process";
import { promisify } from "node:util";
const exec = promisify(execFile);

// Compare 10 ms energy rises, ignoring sustained volume and weak noise.
export function pulse(pcm) {
  const peaks = [];
  let prev = 0;
  for (let i = 0; i + 80 <= pcm.length; i += 80) {
    let sum = 0;
    for (let k = i; k < i + 80; k++) sum += pcm[k] ** 2;
    const level = Math.sqrt(sum / 80);
    if (level > 140 && level > prev * 1.6) peaks.push([i / 8000, level - prev]);
    prev = 0.6 * level + 0.4 * prev;
  }
  const top = peaks.sort((a, b) => b[1] - a[1]).slice(0, 96);
  if (top.length < 4) return null;
  let best = 0,
    result = null;
  for (let bpm = 84; bpm <= 156; bpm++) {
    const period = 60 / bpm;
    for (const [t] of top.slice(0, 10)) {
      let score = 0,
        weight = 0;
      const hits = new Set();
      for (const [at, w] of top) {
        const n = Math.round((at - t) / period),
          delta = Math.abs(at - t - n * period);
        if (delta < 0.05) hits.add(n);
        score += w * Math.max(0, 1 - delta / 0.065);
        weight += w;
      }
      if (hits.size >= 4 && score / weight > best) {
        best = score / weight;
        result = { bpm, phase: +(t % period).toFixed(4) };
      }
    }
  }
  return best > 0.42 ? result : null;
}
export function visuals(rgb) {
  const size = 48 * 64 * 3;
  let bright = 0,
    color = 0,
    changes = [],
    frames = 0,
    prev = null;
  for (let i = 0; i + size <= rgb.length; i += size) {
    const bins = Array(12).fill(0);
    let white = 0,
      sat = 0,
      diff = 0;
    for (let j = i; j < i + size; j += 3) {
      const r = rgb[j],
        g = rgb[j + 1],
        b = rgb[j + 2];
      if (Math.min(r, g, b) > 220) white++;
      if (Math.max(r, g, b) - Math.min(r, g, b) > 55) {
        sat++;
        bins[
          Math.round(
            (6 * Math.atan2(1.732 * (g - b), 2 * r - g - b)) / Math.PI + 12,
          ) % 12
        ]++;
      }
      if (i)
        for (let k = 0; k < 3; k++)
          diff += Math.abs(rgb[j + k] - rgb[j + k - size]);
    }
    if (white > 650) bright++;
    if (sat > 235) color++;
    if (prev) {
      const hue = bins.reduce((n, x, k) => n + Math.abs(x - prev[k]), 0) / 3072;
      if (hue > 0.095 || diff / size > 18)
        changes.push({ at: frames / 8, score: hue + diff / size / 180, hue });
    }
    frames++;
    prev = bins;
  }
  const palette =
    bright > frames * 0.5 &&
    color > frames * 0.45 &&
    changes.filter((c) => c.hue > 0.095).length >= 2;
  return { palette, changes };
}
export function timing(duration, visual, audio, mode) {
  const { changes, palette } = visual;
  const style = mode === "auto" ? (palette ? "palette" : "slide") : mode;
  const { bpm, phase } = audio || { bpm: 120, phase: 0.25 };
  const step = 60 / bpm,
    snap = (t) =>
      Math.round((phase + Math.round((t - phase) / step) * step) * 25) / 25;
  const anchors = [0];
  const gap = style === "palette" ? 1.32 : 1;
  const max = Math.min(
    24,
    Math.max(2, Math.round(duration / (style === "palette" ? 1.9 : 1.6))),
  );
  function add(at) {
    const t = snap(at);
    if (
      t >= gap &&
      duration - t >= 0.72 &&
      anchors.every((x) => Math.abs(x - t) >= gap - 0.001)
    )
      anchors.push(t);
  }
  for (const c of [...changes].sort((a, b) => b.score - a.score)) {
    if (anchors.length >= max) break;
    add(c.at);
  }
  for (let t = phase + step * 4; t < duration; t += step * 4) {
    if (anchors.length >= max) break;
    if (anchors.every((x) => Math.abs(t - x) > 1.55)) add(t);
  }
  return {
    style,
    bpm,
    phase,
    detected: !!audio,
    changeCount: changes.length,
    anchors: anchors.sort((a, b) => a - b),
  };
}
export async function analyze(path, meta, mode, input) {
  const duration = Number(meta.format.duration);
  if (
    !(duration >= 1 && duration <= 60) ||
    !["auto", "slide", "palette"].includes(mode)
  )
    throw Error("卡点模式支持 1–60 秒，长视频请选图文或 Muse 模式");
  async function extract(args) {
    const { stdout } = await exec(
      "ffmpeg",
      ["-v", "error", ...input(path), "-t", "60", ...args, "pipe:1"],
      { encoding: "buffer", timeout: 45000, maxBuffer: 6000000 },
    );
    return stdout;
  }
  const rgb = await extract([
    "-an",
    "-vf",
    "fps=8,scale=48:64",
    "-pix_fmt",
    "rgb24",
    "-f",
    "rawvideo",
  ]);
  let audio = null;
  if (meta.streams.some((s) => s.codec_type === "audio")) {
    const buf = await extract([
      "-vn",
      "-ac",
      "1",
      "-ar",
      "8000",
      "-f",
      "s16le",
    ]);
    audio = pulse(new Int16Array(buf.buffer, buf.byteOffset, buf.length / 2));
  }
  return timing(duration, visuals(rgb), audio, mode);
}
