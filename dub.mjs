import { createHash, randomUUID } from "node:crypto";
import { stat, rename, rm, writeFile } from "node:fs/promises";
import { speech } from "./ai.mjs";
import { presenter } from "./public/alien.mjs";
import { summary, chunks, lengthOf } from "./public/pace.mjs";

export function fitFrames(weights, total = 750) {
  if (
    weights.length > total ||
    !weights.length ||
    weights.some((x) => !(x > 0) || !Number.isFinite(x))
  )
    throw Error("无法分配配音时长");
  const sum = weights.reduce((a, b) => a + b, 0);
  let used = 0,
    elapsed = 0;
  return weights.map((w, i) => {
    elapsed += w;
    const end = Math.min(
      total - weights.length + i + 1,
      Math.max(used + 1, Math.round((total * elapsed) / sum)),
    );
    const n = end - used;
    used = end;
    return n;
  });
}

async function cleaned(turn, j, h) {
  const male = turn.speaker !== "阿禾",
    local = j.local,
    femaleHost = male && presenter(j.host).gender === "女声";
  const hash = createHash("sha256")
    .update(JSON.stringify(["dialog-v1", j.host, j.pace, local, turn]))
    .digest("hex")
    .slice(0, 32);
  const file = h.media(
    hash.replace(/^(.{8})(.{4})(.{4})(.{4})(.+)$/, "$1-$2-$3-$4-$5.wav"),
  );
  if (!(await stat(file).catch(() => false))) {
    const tmp = ".data/" + randomUUID(),
      raw = tmp + (local ? ".aiff" : ".wav"),
      dst = tmp + "-clean.wav";
    try {
      if (local) {
        if (process.platform !== "darwin")
          throw Error("本机试听需要 macOS 中文语音");
        await h.run("/usr/bin/say", [
          "-v",
          femaleHost ? "Flo (中文（中国大陆）)" : male ? "Eddy (中文（中国大陆）)" : "Tingting",
          "-r",
          String({ natural: 228, sales: 282, dense: 315, rapid: 350 }[j.pace]),
          "-o",
          raw,
          "--",
          turn.text,
        ]);
      } else
        await writeFile(raw, await speech(turn.text, male, j.host, j.pace));
      await h.run("ffmpeg", [
        "-v",
        "error",
        "-i",
        raw,
        "-af",
        "silenceremove=start_periods=1:start_threshold=-48dB:start_silence=0.025,areverse,silenceremove=start_periods=1:start_threshold=-48dB:start_silence=0.045,areverse,aresample=48000",
        "-ac",
        "1",
        dst,
      ]);
      await rename(dst, file);
    } finally {
      await Promise.all([raw, dst].map((f) => rm(f, { force: true })));
    }
  }
  const duration = Number((await h.probe(file)).format.duration);
  if (!Number.isFinite(duration) || duration <= 0)
    throw Error("配音为空，请检查台词");
  return { file, duration };
}
export async function dub(j, h, save) {
  const { parts } = summary(j.shots, j.host, j.pace);
  const sources = [],
    weights = [];
  for (const [i, turns] of parts.entries()) {
    j.shots[i].stage = j.local ? "本机配音" : "生成配音";
    await save();
    const audio = [];
    for (const turn of turns) audio.push(await cleaned(turn, j, h));
    sources.push(audio);
    weights.push(
      audio.reduce((n, a) => n + a.duration, 0) +
        (j.bells && (i === 0 || i === 2) ? 0.4 : 0),
    );
  }
  const frames = fitFrames(weights);
  for (const [i, shot] of j.shots.entries()) {
    const tone = j.bells && i === 0 ? 980 : j.bells && i === 2 ? 490 : 0;
    const seconds = frames[i] / 25,
      delay = tone ? 0.4 : 0;
    if (seconds < 1 || seconds > 10)
      throw Error("第 " + (i + 1) + " 镜时长失衡，请重新分配台词");
    const speed = (weights[i] - delay) / (seconds - delay - 0.03);
    if (speed > 1.7 || speed < 0.65)
      throw Error("配音与 30 秒相差过大，请调整稿件字数或语速");
    const args = ["-v", "error"],
      filters = [];
    const audio = sources[i];
    for (const [k, { file }] of audio.entries()) {
      args.push("-i", file);
      filters.push("[" + k + ":a]asetpts=PTS-STARTPTS[a" + k + "]");
    }
    if (tone)
      args.push(
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=" + tone + ":sample_rate=48000:duration=0.32",
      );
    filters.push(
      audio.map((_, k) => "[a" + k + "]").join("") +
        "concat=n=" +
        audio.length +
        ":v=0:a=1,atempo=" +
        speed +
        ",loudnorm=I=-17:TP=-2:LRA=9,aresample=48000,adelay=" +
        Math.round(delay * 1000) +
        ":all=1" +
        (tone ? "[speech]" : "[out]"),
    );
    if (tone)
      filters.push(
        "[speech][" +
          audio.length +
          ":a]amix=inputs=2:duration=first:normalize=0[out]",
      );
    const id = randomUUID() + ".wav";
    await h.run("ffmpeg", [
      ...args,
      "-filter_complex",
      filters.join(";"),
      "-map",
      "[out]",
      "-ar",
      "48000",
      "-ac",
      "1",
      h.media(id),
    ]);
    const actual = Number((await h.probe(h.media(id))).format.duration);
    if (actual > seconds + 0.04)
      throw Error("配音尾部超时，请检查第 " + (i + 1) + " 镜");
    shot.voice = id;
    shot.seconds = seconds;
    let start = 0;
    const lengths = parts[i].flatMap((turn, k) => {
      const words = chunks(turn.text),
        sum = words.reduce((a, b) => a + lengthOf(b), 0);
      return words.map((w) => (audio[k].duration * lengthOf(w)) / sum);
    });
    shot.starts = fitFrames(lengths, frames[i] - Math.round(delay * 25)).map(
      (n, k) => {
        const at = start;
        start += n + (k === 0 ? Math.round(delay * 25) : 0);
        return at;
      },
    );
    shot.stage = "配音完成";
  }
  j.timed = true;
  await save();
}
