import { parseEnv } from "node:util";
import { readFileSync } from "node:fs";
import { readFile, writeFile, rename, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { createWriteStream } from "node:fs";
import { Transform } from "node:stream";
import { budgetLimits, reserve, settle, setLimit } from "./budget.mjs";

function settings() {
  let e = {};
  try {
    e = parseEnv(readFileSync(".env", "utf8"));
  } catch (err) {
    if (err.code !== "ENOENT") throw Error("无法读取 Muse 配置");
  }
  const base = e.MUSE_BASE_URL?.replace(/\/+$/, "");
  const key = e.MUSE2API_KEY;
  if (!base || !key) return {};
  const u = new URL(base);
  if (
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    !["http:", "https:"].includes(u.protocol) ||
    !u.pathname.endsWith("/v1")
  )
    throw Error("请检查 MUSE_BASE_URL");
  const plain =
    u.protocol === "http:" &&
    !["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
  return {
    base,
    key,
    plain,
    enabled: !plain || e.MUSE_ALLOW_HTTP === "true",
    preferVideo: e.MUSE_DEFAULT_VIDEO === "true",
    unitPrice: Number(e.MUSE_PRICE_PER_SECOND_CNY),
  };
}
export function museConfig() {
  const { enabled, plain, preferVideo, unitPrice } = settings();
  return {
    enabled: !!enabled,
    plain: !!plain,
    defaultVideo: !!enabled && !!preferVideo,
    ...(Number.isFinite(unitPrice) && unitPrice > 0 ? { unitPrice } : {}),
  };
}
export function mediaUrl(base, path) {
  if (typeof path !== "string") throw Error("Muse 未返回视频地址");
  const url = new URL(path, base + "/");
  if (
    url.origin !== new URL(base).origin ||
    url.username ||
    url.password ||
    !url.pathname.startsWith(new URL(base).pathname + "/media/")
  )
    throw Error("Muse 返回的媒体地址不在配置的媒体目录内");
  return url;
}
export function makePayload(
  { action, brief, seconds, scene, line, frameMode, videoModel, director, timeline },
  image,
) {
  if (
    typeof action !== "string" ||
    !action.trim() ||
    action.length > 2000 ||
    typeof brief !== "string" ||
    brief.length > 2000 ||
    !Number.isFinite(seconds) ||
    seconds < 0.25 ||
    seconds > 360
  )
    throw Error("请检查分镜内容与时长");
  // 仅显式选择 muse-video-2.0 才切换模型；省略仍旧版 muse-video。
  if (videoModel !== undefined && videoModel !== "muse-video-2.0")
    throw Error("不支持的视频模型");
  return {
    model: videoModel === "muse-video-2.0" ? "muse-video-2.0" : "muse-video",
    size: ["16:9", "1:1"].includes(frameMode) ? frameMode : "9:16",
    duration: Math.max(5, Math.ceil(seconds)),
    image,
    prompt: [
      timeline === true && scene && videoModel === "muse-video-2.0"
        ? "首帧为第一镜起点。按秒数顺序完成各镜动作和运镜，只在标记的切镜或转场处剪切。中文对白口型同步，不朗读说明，禁止拼图、字幕、水印。"
        : director===true && scene && videoModel==="muse-video-2.0"
        ? "以附图作为剧情起点。自主安排同场景内的反打、人物反应与商品特写，保持空间关系、身份与连续动作，中文对白口型同步。禁止拼图、字幕、水印。"
        : scene && frameMode
        ? "使用附图作首帧，保持人物身份、服装、机位与构图，按指定动作幅度连贯表演一个完整镜头。禁止字幕、拼图、切镜或增加人物，保留动作原声。"
        : scene
          ? "严格用附图作第一帧。竖屏 9:16 写实电影单镜头，保持身份、服装、背景和物品一致，细微自然连续运动，禁止切换场景、添加字幕和文字。"
          : "请根据附图生成竖屏 9:16 电商短剧实拍风格视频，一个连续镜头。商品外观、颜色、形状、标识与参考图保持一致，不增添文字或字幕。主要动作在前" +
            seconds +
            "秒内完成。",
      brief,
      action,
      ...(!scene
        ? [
            typeof line === "string" && line.trim()
              ? "请生成同步原声，由同一个自然明快的年轻中文女声在画外用普通话清晰说出以下台词，开场即说，必须在前" +
                seconds +
                "秒完整说完。不要读出说明文字、不要音乐、不要添加文字或额外台词。台词：" +
                line.trim().slice(0, 120)
              : "保留与动作同步的环境音效，不加旁白或配乐。",
          ]
        : []),
    ].join("\n"),
  };
}
async function api(cfg, suffix, body) {
  let response;
  try {
    response = await fetch(cfg.base + "/videos" + suffix, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: "Bearer " + cfg.key,
        "Content-Type": "application/json",
      },
      body: body && JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(body ? 90000 : 20000),
    });
  } catch {
    throw Error(
      body
        ? "创建结果未知，请先在 Muse 核对任务，勿重复提交"
        : "暂时无法查询 Muse，可继续原任务",
    );
  }
  if (!response.ok)
    throw Error(
      "Muse " +
        response.status +
        ([401, 403].includes(response.status)
          ? "，请检查本机密钥与权限"
          : response.status === 429
            ? "，请检查额度或并发限制"
            : "，请核对网关和请求参数"),
    );
  return response.json().catch(() => {
    throw Error("Muse 未返回有效任务信息");
  });
}
export async function download(cfg, path, dest) {
  const response = await fetch(mediaUrl(cfg.base, path), {
    redirect: "error",
    signal: AbortSignal.timeout(120000),
  });
  if (!response.ok || !response.body)
    throw Error("Muse 视频下载失败，请继续原任务");
  let bytes = 0;
  const limit = new Transform({
    transform(chunk, enc, cb) {
      bytes += chunk.length;
      if (bytes > 320 * 1024 * 1024) return cb(Error("生成视频超过 320 MB"));
      cb(null, chunk);
    },
  });
  await pipeline(
    response.body,
    limit,
    createWriteStream(dest, { flags: "wx" }),
  );
}
const locks = new Set();
const validTask = (t) =>
  typeof t === "string" && /^[a-z0-9_-]{1,180}$/i.test(t);
export function videoLimit(error) {
  const message = typeof error === "string" ? error : error?.message;
  if (/暂无未冷却|暂无可用视频账号|no available video account/i.test(message))
    return "unavailable";
  if (/weekly video generation limit/i.test(message)) return "weekly";
  return /daily video generation limit/i.test(message);
}

export async function videoTask(input, helpers) {
  const cfg = settings();
  if (!cfg.enabled && !(cfg.plain && input?.confirmPlain === true))
    throw Error("Muse 未启用，请检查服务端配置");
  const { token, op } = input;
  if (
    !["create", "poll"].includes(op) ||
    typeof token !== "string" ||
    !/^[a-f0-9-]{36}$/.test(token)
  )
    throw Error("任务标识无效");
  if (locks.has(token)) return { status: "pending" };
  locks.add(token);
  const file = ".data/muse-" + token + ".json";
  const persist = async (value) => {
    await writeFile(file + ".tmp", JSON.stringify(value), { mode: 0o600 });
    await rename(file + ".tmp", file);
  };
  try {
    let state;
    try {
      state = JSON.parse(await readFile(file, "utf8"));
    } catch (e) {
      if (e.code !== "ENOENT") throw Error("任务记录无法读取");
    }
    if (state?.clip) return { status: "succeeded", clip: state.clip };
    if (state?.failed)
      return { status: "failed", id: state.id, limit: state.limit };
    if (!state) {
      if (op !== "create") throw Error("未找到本机任务记录");
      let budgetKey, perJob;
      if (input.budgetJob !== undefined) {
        if (
          typeof input.budgetJob !== "string" ||
          !/^[a-f0-9-]{36}$/.test(input.budgetJob)
        )
          throw Error("任务预算标识无效");
        perJob = budgetLimits().perJob;
        if (perJob) budgetKey = "job-" + input.budgetJob;
      }
      const jpg = await helpers.picture(input.image);
      const payload = makePayload(input, jpg);
      if (budgetKey) {
        await setLimit(budgetKey, perJob);
        const r = await reserve(budgetKey, token, input.seconds);
        if (r.replay) {
          if (r.status !== "succeeded")
            return { status: "failed", id: r.id };
          if (!validTask(r.id))
            throw Error("预算记录缺少任务 ID，请在 Muse 核对原任务");
          state = {
            id: r.id,
            seconds: input.seconds,
            base: cfg.base,
            budgetKey,
          };
          await persist(state);
        }
      }
      if (!state) {
        await persist({ pending: true });
        const task = await api(cfg, "", payload);
        if (!validTask(task?.id))
          throw Error("Muse 没有返回任务 ID，请核对任务记录");
        state = { id: task.id, seconds: input.seconds, base: cfg.base };
        if (budgetKey) state.budgetKey = budgetKey;
        await persist(state);
        return { status: "queued", id: task.id };
      }
    }
    if (!state.id)
      throw Error("上次创建结果未知，请在 Muse 核对后再决定是否重建");
    if (state.base !== cfg.base) throw Error("任务所属的 Muse 网关已变更");
    const task = await api(cfg, "/" + state.id);
    if (
      ["failed", "cancelled", "canceled", "expired", "error"].includes(
        task.status,
      )
    ) {
      state.limit = videoLimit(task.error);
      state.failed = "Muse 任务 " + state.id + " 未成功，请在网关查看原因";
      if (state.budgetKey)
        await settle(state.budgetKey, token, "failed", state.id);
      await persist(state);
      return { status: "failed", id: state.id, limit: state.limit };
    }
    if (!["succeeded", "completed", "success"].includes(task.status))
      return {
        status: "pending",
        id: state.id,
        progress: Number.isFinite(task.progress) ? task.progress : undefined,
      };
    const temp = ".data/" + randomUUID() + ".mp4";
    try {
      await download(cfg, task.result?.url || task.url, temp);
      state.clip = await helpers.normalize(temp, state.seconds);
      if (state.budgetKey)
        await settle(state.budgetKey, token, "succeeded", state.id);
      await persist(state);
      return { status: "succeeded", clip: state.clip, id: state.id };
    } finally {
      await rm(temp, { force: true });
    }
  } finally {
    locks.delete(token);
  }
}
