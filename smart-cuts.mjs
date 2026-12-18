import { readFile } from "node:fs/promises";
import { chooseCuts } from "./ai.mjs";

// Retain the input grid, including weak cuts, for inspection and retries.
// The model chooses boundaries, never durations or new frame positions.
export function mergeCuts(shots, keep) {
  if (
    !Array.isArray(keep) ||
    keep.some(
      (i, k) =>
        !Number.isInteger(i) ||
        i < 2 ||
        i > shots.length ||
        (k > 0 && i <= keep[k - 1]),
    )
  )
    throw Error("AI 切点编号无效，已暂停，请重新分析");
  const starts = new Set(keep);
  const groups = [];
  for (const [i, s] of shots.entries()) {
    const last = groups.at(-1);
    if (!last || starts.has(i + 1) || last.frames + s.frames > 150)
      groups.push({ ...s, detectedCut: starts.has(i + 1) });
    else last.frames += s.frames;
  }
  // adapt accepts 80 shots. If the model retained more, combine the
  // shortest adjacent pairs first, still never exceeding five seconds.
  while (groups.length > 80) {
    let at = 0,
      min = Infinity;
    for (let i = 1; i < groups.length; i++) {
      const span = groups[i - 1].frames + groups[i].frames;
      if (span < min) {
        at = i;
        min = span;
      }
    }
    if (min > 150) throw Error("分镜时间轴异常");
    groups[at - 1].frames = min;
    groups.splice(at, 1);
  }
  for (const s of groups)
    s.keys = [
      s.from + 1,
      s.from + Math.floor(s.frames / 2),
      s.from + s.frames - 2,
    ];
  return groups;
}

// One review per source video and model, including concurrent batch children.
// Cache only numeric decisions, never the original pictures.
const pending = new Map();
export async function reviewCuts(j, h, dir, decide = chooseCuts) {
  const audit = j.cutReview;
  if (!audit || audit.done || j.pause) return;
  const key = JSON.stringify([j.video, j.model, audit.starts]);
  async function analyze() {
    const picks = j.shots.flatMap((s) => [s.keys[0], s.keys[2]]);
    const select = picks.map((n) => "eq(n," + n + ")").join("+");
    await h.run("ffmpeg", [
      "-v",
      "error",
      "-y",
      ...h.input(h.media(j.video)),
      "-vf",
      "fps=30,select='" +
        select +
        "',scale=192:192:force_original_aspect_ratio=decrease,pad=192:192:(ow-iw)/2:(oh-ih)/2,setsar=1,tile=4x4",
      "-fps_mode",
      "passthrough",
      "-q:v",
      "3",
      dir + "/cuts%d.jpg",
    ]);
    const sheets = [];
    for (let i = 1; i <= Math.ceil(picks.length / 16); i++)
      sheets.push(
        "data:image/jpeg;base64," +
          (await readFile(dir + "/cuts" + i + ".jpg")).toString("base64"),
      );
    if (j.pause) throw Error("已暂停切点分析");
    const keep = await decide(j.model, j.shots, sheets);
    mergeCuts(j.shots, keep); // Validate before sharing with other jobs.
    return keep;
  }
  if (!pending.has(key)) {
    const promise = analyze().catch((error) => {
      pending.delete(key);
      throw error;
    });
    pending.set(key, promise);
    if (pending.size > 64) pending.delete(pending.keys().next().value);
  }
  const keep = await pending.get(key);
  j.shots = mergeCuts(j.shots, keep);
  audit.keep = keep;
  audit.done = true;
}
