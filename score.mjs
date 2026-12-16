import { beat } from "./beat.mjs";
import { writeFile } from "node:fs/promises";

// Fit an instrumental pulse to the existing cut times without moving any cuts.
export function tempoForCuts(shots) {
  const cuts = shots
    .slice(1)
    .map((s) => s.from / 30)
    .filter(Number.isFinite);
  if (cuts.length < 2) return { bpm: 112, phase: 0 };
  let best = Infinity,
    chosen;
  for (let bpm = 88; bpm <= 138; bpm++) {
    const step = 60 / bpm;
    for (let i = 0; i < 32; i++) {
      const phase = (i * step) / 32;
      const error =
        cuts.reduce((loss, t) => {
          const x = (t - phase) / step;
          return loss + Math.abs(x - Math.round(x));
        }, 0) / cuts.length;
      if (error < best) {
        best = error;
        chosen = { bpm, phase };
      }
    }
  }
  return chosen;
}
export async function soundtrack(j, h, dir, frames) {
  const duration = frames / 30;
  if (j.sound === "source") {
    const src = h.media(j.video);
    if (!(await h.probe(src)).streams.some((s) => s.codec_type === "audio"))
      throw Error("原片没有音轨");
    return [
      ...h.input(src),
      "-map",
      "0:v:0",
      "-map",
      "1:a:0",
      "-af",
      "aresample=48000,apad,atrim=end_sample=" + frames * 1600,
    ];
  }
  if (j.sound !== "beat") return [];
  const { bpm, phase } = tempoForCuts(j.shots);
  await writeFile(dir + "/score.pcm", beat(duration, bpm, phase));
  const gain = j.shots.some((s) => s.clip?.audio) ? 0.34 : 0.82;
  return [
    "-f",
    "s16le",
    "-ar",
    "48000",
    "-ac",
    "2",
    "-i",
    dir + "/score.pcm",
    "-filter_complex",
    "[1:a]volume=" +
      gain +
      ",afade=t=out:st=" +
      Math.max(0, duration - 0.45) +
      ":d=0.45[bed];[0:a][bed]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.94:latency=1,apad,atrim=end_sample=" +
      frames * 1600 +
      "[mix]",
    "-map",
    "0:v:0",
    "-map",
    "[mix]",
  ];
}
