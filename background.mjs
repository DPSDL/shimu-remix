import { makePayload } from "./muse.mjs";
import { genreFor, direct } from "./public/genres.mjs";
import { styles } from "./public/styles.mjs";
import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";
import { randomUUID } from "node:crypto";
import { readFile, writeFile, stat } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { remix } from "./public/remix.mjs";
import { compose } from "./public/compose.mjs";
import { overlay } from "./public/art.mjs";
import { labelShots, renderKinetic } from "./public/kinetic.mjs";
import { adapt, modelList } from "./ai.mjs";
import { analyze } from "./rhythm.mjs";
import { limit } from "./queue.mjs";

if (process.platform === "linux")
  GlobalFonts.registerFromPath(
    "/usr/share/fonts/google-noto-cjk/NotoSansCJKsc-Regular.otf",
    "Noto Sans CJK SC",
  );
const graphics = limit(2);
export async function submission(data, media) {
  const { video, photos, title, claims, model, mode, confirmed, confirmPlain } =
    data;
  if (
    !["", "auto", "palette", "slide", "muse-video"].includes(mode) ||
    typeof model !== "string" ||
    (model && !modelList().models.includes(model)) ||
    ![title, claims, data.filename].every(
      (s) => typeof s === "string" && s.length <= 300,
    ) ||
    !Array.isArray(photos) ||
    !photos.length ||
    photos.length > 8
  )
    throw Error("素材或模型无效");
  const source = JSON.parse(await readFile(media(video) + ".cuts", "utf8"));
  source.name = data.filename;
  const pics = await Promise.all(
    photos.map(async (id) => {
      if (typeof id !== "string" || !/\.(png|jpe?g|webp)$/.test(id))
        throw Error("需要商品图");
      await stat(media(id));
      return { id, kind: "image" };
    }),
  );
  const p = remix(source, pics, title, claims);
  if (
    mode === "muse-video" &&
    p.shots.length > 5 &&
    confirmed !== p.shots.length
  )
    throw Error("请确认镜头数量");
  if (mode && mode !== "muse-video" && source.duration > 60)
    throw Error("卡点视频最长 60 秒");
  const genre = genreFor(data.genre);
  if (data.genre && (!genre || mode !== "muse-video" || data.theme))
    throw Error("影片风格无效");
  const theme = styles.find(([id]) => id === data.theme);
  if (
    data.theme &&
    (!theme || mode !== (data.theme === "palette" ? "palette" : "slide"))
  )
    throw Error("风格参数无效");
  return {
    source,
    pics,
    title,
    claims,
    model,
    mode,
    theme: theme?.[0],
    genre: genre?.[0],
    confirmPlain: confirmPlain === true,
    name: genre
      ? p.name + " · " + genre[1]
      : theme
        ? p.name + " · " + theme[1]
        : p.name,
  };
}
export async function produce(j, stage, h) {
  const { source, pics, title, claims, model, mode, confirmPlain } = j.input;
  const muse = mode === "muse-video";
  if (!j.project) {
    let rhythm;
    if (mode && !muse) {
      await stage("识别节奏");
      const file = h.media(source.id);
      rhythm = await analyze(file, await h.probe(file), mode, h.input);
    }
    const p = remix(
      rhythm ? { ...source, cuts: rhythm.anchors } : source,
      pics,
      title,
      claims,
    );
    p.ref = source;
    p.name = j.name;
    if (rhythm) rhythm.theme = j.input.theme;
    j.total = p.shots.length;
    if (j.pause) return;
    if (model) {
      await stage(model + " · 改编 " + j.total + " 个分镜");
      const plan = await adapt(
        {
          model,
          video: source.id,
          photos: pics.map((f) => f.id),
          brief: p.brief,
          originalSound: muse,
          genre: j.input.genre,
          segments: p.shots.map((s) => s.seconds),
        },
        h.frame,
      );
      p.adaptation = plan;
      plan.shots.forEach(({ source, title, action, line, product }, i) =>
        Object.assign(p.shots[i], {
          source,
          title,
          action,
          line,
          clip: pics[product - 1],
        }),
      );
    }
    p.shots.forEach(
      (s) => (s.productIndex = pics.findIndex((pic) => pic.id === s.clip.id)),
    );
    if (rhythm) {
      p.rhythm = rhythm;
      labelShots(p, title);
    }
    if (muse) {
      p.videoModel = mode;
      j.tokens = p.shots.map(() => randomUUID());
    }
    j.project = p;
    await stage("分镜已就绪");
  }
  const p = j.project;
  while (muse && j.done < j.total) {
    if (j.pause) return;
    const s = p.shots[j.done];

    const req = {
      op: "create",
      token: j.tokens[j.done],
      confirmPlain,
      image: pics[s.productIndex].id,
      action: direct(j.input.genre, j.done, j.total, s.action),
      line: s.line,
      brief: p.brief,
      seconds: s.seconds,
    };
    s.prompt = makePayload(req, "").prompt;
    await stage("Muse 原声 · 第 " + (j.done + 1) + " / " + j.total + " 镜");
    for (;;) {
      if (j.pause) return;
      const result = await h.video(req);
      if (result.status === "failed") {
        j.failed = true;
        throw Error("第 " + (j.done + 1) + " 镜失败，可重试或用商品图补齐");
      }
      if (result.status === "succeeded") {
        s.clip = result.clip;
        j.done++;
        await stage("已完成 " + j.done + " / " + j.total + " 镜");
        break;
      }
      req.op = "poll";
      await sleep(5000);
    }
  }
  if (j.pause) return;
  await stage("等待合成");
  const result = await graphics(async () => {
    if (j.pause) return;
    await stage("合成视频");
    const load = async (id) => loadImage(await readFile(h.media(id)));
    if (p.rhythm)
      return renderKinetic(p, {
        load,
        canvasFactory: () => createCanvas(1, 1),
        progress: async (n) => {
          if (j.pause)
            throw Object.assign(Error("渲染已停止"), { paused: true });
          await stage(n === 100 ? "合成配乐" : "绘制卡点画面 " + n + "%");
        },
        post: (path, parts) =>
          h.kinetic(parts, new URL(path, "http://localhost")),
      });
    const rows = [],
      cache = new Map();
    for (const [i, s] of p.shots.entries()) {
      if (j.pause) return;
      let clip = s.clip.id;
      if (!muse || s.filled) {
        const key = clip + ":" + (i % 3);
        if (!cache.has(key)) {
          const id = randomUUID() + ".jpg";
          const canvas = compose(await load(clip), i, createCanvas(720, 1280));
          await writeFile(h.media(id), await canvas.encode("jpeg", 95));
          cache.set(key, id);
        }
        clip = cache.get(key);
      }
      rows.push({
        seconds: s.seconds,
        clip,
        overlay: overlay(s, i, false, false, createCanvas(720, 1280)),
      });
    }
    return h.assemble(rows);
  });
  if (!result) return;
  const filledShots = p.shots.filter((s) => s.filled);
  const voice = muse && p.shots.some((s) => !s.filled && s.clip?.originalAudio);
  const name =
    p.name.slice(0, 135) +
    (filledShots.length
      ? "-补齐预览"
      : muse
        ? "-Muse视频"
        : "-复刻样片") +
    (muse && !voice ? "-无声" : "") +
    ".mp4";
  return {
    ...(await h.works.publish(
      {
        ...result,
        sound: muse ? "natural" : p.rhythm ? "beat" : "silent",
        voice,
        silent: !voice && !p.rhythm,
      },
      {
        "x-work-name": encodeURIComponent(name),
        "x-work-ref": source.id,
      },
    )),
    name,
  };
}
