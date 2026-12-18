import { dub } from "./dub.mjs";
import { summary, chunks } from "./public/pace.mjs";
import { randomUUID, createHash } from "node:crypto";
import { readFile, writeFile, rename, rm, stat } from "node:fs/promises";
import { timing, presenter } from "./public/alien.mjs";
import { museConfig, videoTask } from "./muse.mjs";
import { speech } from "./ai.mjs";

const running = new Set();
const file = (id) => ".data/film-" + id + ".json";
export function validateFilm(input) {
  const pace = input.pace;
  if (pace !== undefined && typeof pace !== "string")
    throw Error("未知口播模式");
  const validPNG = (v) =>
    typeof v === "string" &&
    v.length < 1500000 &&
    /^data:image\/png;base64,[a-z0-9+/=]+$/i.test(v);

  if (
    !Array.isArray(input.shots) ||
    input.shots.length !== 8 ||
    !input.shots.every(
      (s, i) =>
        s &&
        (pace && input.timed
          ? Number.isFinite(s.seconds) && s.seconds >= 1 && s.seconds <= 10
          : s.seconds === timing[i]) &&
        typeof s.line === "string" &&
        s.line.trim() &&
        s.line.length <= (pace ? 120 : 42) &&
        typeof s.action === "string" &&
        s.action.trim() &&
        s.action.length <= 500 &&
        (pace
          ? Array.isArray(s.layers) && s.layers.every(validPNG)
          : validPNG(s.overlay)) &&
        /^[a-f0-9-]{36}\.(jpg|jpeg|png|webp)$/.test(s.image),
    )
  )
    throw Error("需要 8 个完整分镜、参考图和对白，合计 30 秒");
  if (pace) {
    const { parts } = summary(input.shots, input.host, pace);
    for (const [i, turns] of parts.entries())
      if (
        input.shots[i].layers.length !==
        turns.flatMap((t) => chunks(t.text)).length
      )
        throw Error("字幕分段与对白不匹配");
  }
  if (
    typeof input.product !== "string" ||
    !input.product.trim() ||
    input.product.length > 600
  )
    throw Error("缺少商品资料");
}
export function audioPlan(actual, seconds, tone) {
  if (!Number.isFinite(actual) || actual < 0.25)
    throw Error("未检测到有效语音");
  const delay = tone ? 0.43 : 0.14;
  const speed = Math.max(1, actual / (seconds - delay - 0.16));
  if (speed > 1.55) throw Error("配音超时，请缩短本镜台词");
  return { delay, speed };
}
async function voice(s, i, tone, h, host) {
  const key = createHash("sha256")
    .update(
      JSON.stringify([
        s.line,
        i,
        tone,
        s.seconds,
        i % 2 && host && host !== "cafe" ? host : "v1",
      ]),
    )
    .digest("hex")
    .slice(0, 32);
  const id =
    key.slice(0, 8) +
    "-" +
    key.slice(8, 12) +
    "-" +
    key.slice(12, 16) +
    "-" +
    key.slice(16, 20) +
    "-" +
    key.slice(20) +
    ".wav";
  const target = h.media(id);
  if (await stat(target).catch(() => null)) return id;
  const tmp = ".data/" + randomUUID(),
    raw = tmp + ".wav",
    clean = tmp + "c.wav",
    out = tmp + "o.wav";
  try {
    await writeFile(raw, await speech(s.line, i % 2, host));
    await h.run("ffmpeg", [
      "-v",
      "error",
      "-i",
      raw,
      "-af",
      "silenceremove=start_periods=1:start_threshold=-48dB:start_silence=0.04,areverse,silenceremove=start_periods=1:start_threshold=-48dB:start_silence=0.08,areverse",
      clean,
    ]);
    const { delay, speed } = audioPlan(
      +(await h.probe(clean)).format.duration,
      s.seconds,
      tone,
    );
    const fx =
      "atempo=" +
      speed +
      ",loudnorm=I=-17:TP=-2:LRA=9,aresample=48000,adelay=" +
      Math.round(delay * 1000) +
      ":all=1,apad";
    await h.run("ffmpeg", [
      "-v",
      "error",
      "-i",
      clean,
      ...(tone
        ? [
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=" + tone + ":sample_rate=48000:duration=0.32",
            "-filter_complex",
            "[0:a]" +
              fx +
              "[spoken];[1:a]afade=t=out:st=0.09:d=0.23[bell];[spoken][bell]amix=inputs=2:duration=first:normalize=0",
          ]
        : ["-af", fx]),
      "-ac",
      "1",
      "-ar",
      "48000",
      "-t",
      String(s.seconds),
      out,
    ]);
    await rename(out, target);
    return id;
  } finally {
    await Promise.all([raw, clean, out].map((f) => rm(f, { force: true })));
  }
}
const status = (j) => ({
  id: j.id,
  host: presenter(j.host ?? "cafe").key,
  pace: j.pace,
  local: j.local,
  status: j.status,
  error: j.error,
  output: j.output,
  preview: j.preview,
  failed: j.shots.filter((s) => s.failed).length,
  shots: j.shots.map(
    ({ clip, voice, stage, image, line, seconds, starts }) => ({
      seconds,
      starts,
      clip,
      voice,
      stage,
      image,
      line,
    }),
  ),
});
const jobs = new Map();
async function execute(j, h, mode) {
  const preview = mode === "preview";
  running.add(j.id);
  jobs.set(j.id, j);
  let chain = Promise.resolve();
  const save = () =>
    (chain = chain.then(async () => {
      const path = file(j.id);
      await writeFile(path + ".tmp", JSON.stringify(j), { mode: 0o600 });
      await rename(path + ".tmp", path);
    }));
  let current = 0;
  try {
    if (!preview && j.preview) {
      j.previousPreview = j.preview;
      delete j.preview;
    }
    j.status = preview ? "补齐配音" : "制作中";
    delete j.error;
    await save();
    if (j.pace && !j.timed) await dub(j, h, save);
    async function worker() {
      while (!j.error && current < 8) {
        const i = current++,
          s = j.shots[i];
        if (s.clip && s.voice) continue;
        try {
          if (!s.voice) {
            s.stage = "生成配音";
            s.voice = await voice(
              s,
              i,
              j.bells && i === 0 ? 980 : j.bells && i === 2 ? 490 : 0,
              h,
              j.host,
            );
            await save();
          }
          if (j.error) break;
          if (preview || s.failed) {
            s.stage = "参考图";
            await save();
            continue;
          }
          s.stage = "生成画面";
          await save();
          const until = Date.now() + 1200000;
          while (!s.clip) {
            const result = await videoTask(
              {
                op: s.remote ? "poll" : "create",
                token: s.token,
                confirmPlain: j.confirmPlain,
                scene: true,
                image: s.image,
                seconds: s.seconds,
                brief:
                  "此图是本镜首帧。严格保持画面人物的五官、发型、服饰、光线及背景，不得变装。不要切镜，不要静帧，不要插入白底图。只表现指定动作，不增加其他人物或文字。" +
                  (i >= 5 ? "商品外观：" + j.product : ""),
                action: s.action,
              },
              {
                picture: h.frame,
                normalize: (temp, sec) => h.normalize(temp, sec, true),
              },
            );
            if (result.status === "failed") {
              s.failed = true;
              throw Error(
                result.limit === "weekly"
                  ? "Muse 本周视频额度不足"
                  : result.limit
                    ? "Muse 当日额度不足"
                    : "Muse 任务失败，未自动重建",
              );
            }
            if (result.id && !s.remote) {
              s.remote = result.id;
              await save();
            }
            if (result.clip) {
              s.clip = result.clip.id;
              s.stage = "已完成";
              await save();
              break;
            }
            if (Date.now() > until) throw Error("等待超时，可继续查询原任务");
            await new Promise((resolve) => setTimeout(resolve, 5000));
          }
        } catch (e) {
          s.stage = "暂停";
          j.error = "镜头 " + (i + 1) + " · " + e.message;
          await save();
        }
      }
    }
    await Promise.all([worker(), worker()]);
    if (j.error) throw Error(j.error);
    j.status = "合成中";
    await save();
    if (j.shots.some((x) => !x.clip)) {
      const result = await h.render(
        j.shots.map((s) => ({ ...s, clip: s.clip || s.image })),
        true,
      );
      j.preview = result.id;
      j.status = "预览就绪";
    } else {
      const result = await h.render(j.shots, true);
      j.output = result.id;
      j.status = "已完成";
    }
  } catch (e) {
    j.status = "暂停";
    j.error = e.message;
  } finally {
    try {
      await save();
    } finally {
      jobs.delete(j.id);
      running.delete(j.id);
    }
  }
}
export async function film(input, h) {
  const { id, op } = input;
  if (
    !/^[a-f0-9-]{36}$/.test(id) ||
    ![
      "audition",
      "start",
      "status",
      "resume",
      "preview",
      "retry",
      "recaption",
    ].includes(op)
  )
    throw Error("无效的制片请求");
  if (jobs.has(id)) return status(jobs.get(id));
  let j;
  try {
    j = JSON.parse(await readFile(file(id), "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  if (j && !j.output) {
    for (const s of j.shots)
      if (!s.clip && s.remote && !s.failed) {
        try {
          const prior = JSON.parse(
            await readFile(".data/muse-" + s.token + ".json", "utf8"),
          );
          if (prior.failed) s.failed = true;
        } catch (e) {
          if (e.code !== "ENOENT") throw e;
        }
      }
  }
  if (op === "recaption") {
    if (
      !j ||
      (!j.output && !j.preview) ||
      !j.shots.every((s) => s.voice) ||
      !Array.isArray(input.overlays) ||
      input.overlays.length !== 8
    )
      throw Error("需要已有成片和八张字幕层");
    if (jobs.has(id) || running.size) throw Error("请等当前制作结束");
    j.shots.forEach((s, i) => {
      if (j.pace) s.layers = input.overlays[i];
      else s.overlay = input.overlays[i];
    });
    validateFilm(j);
    running.add(id);
    try {
      const result = await h.render(
        j.shots.map((s) => ({ ...s, clip: s.clip || s.image })),
        true,
      );
      if (j.output) j.output = result.id;
      else j.preview = result.id;
      const path = file(id);
      await writeFile(path + ".tmp", JSON.stringify(j), { mode: 0o600 });
      await rename(path + ".tmp", path);
      return status(j);
    } finally {
      running.delete(id);
    }
  }
  if (!j) {
    if (op !== "start" && op !== "audition") throw Error("未找到任务");
    if (op === "audition" && !input.pace) throw Error("请先选择口播模式");
    delete input.timed;
    validateFilm(input);
    for (const s of input.shots) await stat(h.media(s.image));
    j = {
      id,
      product: input.product,
      pace: input.pace,
      local: op === "audition",
      host: presenter(input.host ?? "cafe").key,
      bells: input.bells === true,
      confirmPlain: input.confirmPlain === true,
      shots: input.shots.map(
        ({ action, line, overlay, layers, image, seconds }) => ({
          ...(input.pace ? { layers } : { overlay }),
          action,
          line,
          image,
          seconds,
          token: randomUUID(),
          stage: "排队中",
        }),
      ),
    };
  } else if (
    op === "audition" ||
    j.local ||
    j.output ||
    op === "status" ||
    op === "start" ||
    (op === "preview" && j.preview)
  ) {
    return status({
      ...j,
      status: j.output ? "已完成" : j.status === "预览就绪" ? j.status : "暂停",
    });
  }
  if (op === "retry") {
    if (input.confirmRetry !== true) throw Error("请确认重建失败镜头的费用");
    for (const s of j.shots)
      if (s.failed && !s.clip) {
        s.token = randomUUID();
        delete s.failed;
        delete s.remote;
      }
  }
  if (jobs.has(id)) return status(jobs.get(id));
  const cfg = museConfig();
  if (
    op !== "audition" &&
    op !== "preview" &&
    !cfg.enabled &&
    !(cfg.plain && j.confirmPlain)
  )
    throw Error("请先确认 Muse 传输设置");
  if (running.size) throw Error("已有一条成片正在制作");
  execute(j, h, j.local ? "preview" : op).catch(() =>
    console.error("制片任务保存失败"),
  );
  return status(j);
}
