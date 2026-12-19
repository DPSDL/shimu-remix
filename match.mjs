import { reviewCuts } from "./smart-cuts.mjs";
import { cameraNote, guidance } from "./public/muse-cues.mjs";
import { repairShots } from "./repair.mjs";
import { checkContinuity } from "./ai.mjs";
import { limit, imageSlot, pool } from "./queue.mjs";
import { retryPlan, planSegments, chains, linkShots, groupAction, nextSeed } from "./continuity.mjs";
const worker = limit(3),
  encoding = limit(1),
  dispatch = limit(3);
import { soundtrack } from "./score.mjs";
import { randomUUID, createHash } from "node:crypto";
import { readFile, writeFile, rename, mkdir, rm } from "node:fs/promises";
import { replaceSheet } from "./anchors.mjs";
import { adapt } from "./ai.mjs";
import { videoTask, museConfig, makePayload } from "./muse.mjs";
const running = new Map();
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const uid = (ext) => randomUUID() + "." + ext;
function ensure(ok, reason) {
  if (!ok) throw Error(reason);
}
export function timeline(duration, points) {
  const end = Math.round(duration * 30);
  ensure(end >= 30 && end <= 1800, "高相似度支持 1–60 秒");
  const cuts = [0];
  for (const pt of points) {
    const frame = Math.round(pt * 30);
    if (frame - cuts.at(-1) >= 8 && end - frame >= 8) cuts.push(frame);
  }
  // Split otherwise unbounded takes without moving any detected cuts.
  const list = [];
  for (const [i, start] of cuts.entries()) {
    const length = (cuts[i + 1] ?? end) - start;
    const n = Math.ceil(length / 150);
    for (let k = 0; k < n; k++) {
      const from = start + Math.round((k * length) / n);
      const frames = start + Math.round(((k + 1) * length) / n) - from;
      list.push({
        from,
        detectedCut: i > 0 && k === 0,
        frames,
        keys: [from + 1, from + Math.floor(frames / 2), from + frames - 2],
      });
    }
  }
  return list;
}
export { pool };
const jobfile = (id) => ".data/match-" + id + ".json";
async function save(j) {
  const f = jobfile(j.id);
  const str = JSON.stringify(j);
  const w = (writes.get(j.id) || Promise.resolve())
    .catch(() => {})
    .then(async () => {
      await writeFile(f + ".tmp", str, { mode: 0o600 });
      await rename(f + ".tmp", f);
    });
  writes.set(j.id, w);
  try {
    await w;
  } finally {
    if (writes.get(j.id) === w) writes.delete(j.id);
  }
}
const writes = new Map();
export async function inspect(input, h, persist = true) {
  const { video, photos, brief = "", model } = input;
  const segmentMax = input.segmentMax === undefined ? 30 : input.segmentMax;
  ensure(Number.isInteger(segmentMax) && segmentMax >= 5 && segmentMax <= 30,
    "每段最长时长必须为 5–30 秒的整数");
  let museReference;
  if (input.musePrompt !== undefined) {
    const { catalog } = await import("./public/muse-catalog.mjs");
    const row = catalog.find(([key]) => key === input.musePrompt);
    museReference = row && cameraNote(row);
    ensure(museReference, "请选择有效的 Muse 视频提示词");
  }
  ensure(
    typeof video === "string" && /\.(mp4|webm|mov)$/.test(video),
    "缺少参考片",
  );
  ensure(
    Array.isArray(photos) &&
      photos.length > 0 &&
      photos.length <= 8 &&
      photos.every(
        (f) =>
          typeof f === "string" &&
          /\.(jpg|jpeg|png|webp)$/.test(f) &&
          h.media(f),
      ),
    "需要同款商品图",
  );
  ensure(
    typeof brief === "string" &&
      brief.length <= 200 &&
      typeof model === "string" &&
      model,
    "请选剧本模型并缩短商品资料",
  );
  const cast =
    input.director === true
      ? "auto"
      : input.cast === "product"
        ? "product"
        : "original";
  const sound = input.sound ?? (persist ? "beat" : "natural");
  ensure(["source", "beat", "natural"].includes(sound), "声音模式无效");
  const f = h.media(video);
  const meta = await h.probe(f);
  if (sound === "source")
    ensure(
      meta.streams.some((s) => s.codec_type === "audio"),
      "原片无音轨，请选配乐",
    );
  const duration = +meta.format.duration;
  ensure(duration >= 1 && duration <= 60, "高相似度支持 1–60 秒");
  const info = await h.run("ffmpeg", [
    "-hide_banner",
    "-nostats",
    ...h.input(f),
    "-an",
    "-vf",
    "fps=30,scale=192:-2,scdet=threshold=9",
    "-f",
    "null",
    "-",
  ]);
  const points = Array.from(info.matchAll(/lavfi.scd.time: ([\d.]+)/g), m => Number(m[1]));
  const shots = timeline(duration, points);
  const dense = shots.length > 24 || shots.some((s, i) =>
    i > 0 && s.detectedCut && s.frames < 15 && shots[i - 1].frames < 15);
  const dims = await h.run("ffprobe", [
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-show_entries",
    "stream=width,height:stream_side_data=rotation",
    "-of",
    "json",
    ...h.input(f),
  ]);
  const stream = JSON.parse(dims).streams[0];
  let ratio = stream.width / stream.height;
  if (Math.abs(stream.side_data_list?.[0]?.rotation) % 180 === 90)
    ratio = 1 / ratio;
  ensure(ratio >= 0.45 && ratio <= 2.2, "请使用常规横屏、方形或竖屏参考片");
  const j = {
    id: randomUUID(),
    video,
    photos,
    model,
    brief,
    ratio,
    shots,
    duration,
    state: "quote",
    ...(museReference ? { museReference } : {}),
    ...(dense ? { cutReview: { points, starts: shots.map(s => s.from), done: false } } : {}),
    videoModel: "muse-video-2.0",
    segmentMax,
    continuity: persist,
    cast,
    sound,
    name: String(input.name || "商品短片").slice(0, 60),
  };
  for (const s of shots) {
    s.token = randomUUID();
    s.stage = "待处理";
  }
  if (persist) await save(j);
  return j;
}
// Wait for the same first scene/cast references as sequential editing.
// A partially saved sheet must finish before its anchors can be references.
export async function runSheets(stages, j, edit) {
  const pending = new Set(stages);
  while (pending.size && !j.pause) {
    const waiting = new Set([...pending].map((x) => x.i));
    const ready = [...pending].filter(({ group, i }) => {
      if (!j.continuity) return true;
      const prior = j.shots.slice(0, i * 4);
      return group.every((shot) =>
        ["scene", "cast"].every((key) => {
          const first = prior.findIndex((x) => x.flow[key] === shot.flow[key]);
          return first < 0 || !waiting.has(Math.floor(first / 4));
        }),
      );
    });
    let failed = false;
    const stop = () => failed || j.pause;
    await pool(ready, 2, (stage) => imageSlot(async () => {
      if (stop()) return;
      try {
        await edit(stage);
      } catch (error) {
        failed = true;
        throw error;
      }
    }), stop);
    for (const stage of ready) pending.delete(stage);
  }
}
export async function prepare(
  j,
  h,
  { sheets, sourceOnly = false, checkpoint = save } = {},
) {
  const ff = (...args) => h.run("ffmpeg", ["-v", "error", "-y", ...args]);
  const dir = ".data/" + j.id;
  await mkdir(dir, { recursive: true });
  try {
    if (j.cutReview && !j.cutReview.done && !j.plan && !sheets) {
      await reviewCuts(j, h, dir);
      await checkpoint(j);
      if (j.pause) return;
    }
    const products = [];
    for (const [index, photo] of j.photos.entries()) {
      const product = dir + "/product" + index + ".jpg";
      products.push(product);
      await ff(
        ...h.input(h.media(photo)),
        "-vf",
        "scale=768:-2",
        "-frames:v",
        "1",
        "-q:v",
        "2",
        product,
      );
    }
    const groups = [];
    for (let n = 0; n < j.shots.length; n += 4)
      groups.push(j.shots.slice(n, n + 4));
    const fit =
      "scale=512:768:force_original_aspect_ratio=decrease,pad=512:768:(ow-iw)/2:(oh-ih)/2:white,setsar=1";
    const stages = groups
      .map((group, i) => ({ group, i }))
      .filter(({ group }) => group.some((s) => !s.anchor));
    const edits = async () => {
      if (!stages.length) return;
      if (!sheets || sourceOnly) {
        const pick = j.shots.map((s) => "eq(n," + s.keys[0] + ")").join("+");
        // Keep absolute sheet numbers even when resuming a partially saved job.
        await ff(
          ...h.input(h.media(j.video)),
          "-vf",
          "fps=30,select='" + pick + "'," + fit + ",tpad=stop_mode=clone:stop=3,tile=2x2",
          "-frames:v", String(groups.length),
          "-fps_mode", "passthrough", "-start_number", "0",
          "-q:v", "2", (sheets || dir) + (groups.length === 1 ? "/sheet0.jpg" : "/sheet%d.jpg"),
        );
      }
      if (sourceOnly) return;
      await runSheets(stages, j, async ({ group, i }) => {
        const file = (sheets || dir) + "/sheet" + i + ".jpg",
          edited = dir + "/out" + i + ".png";
        const guides = [];
        if (j.continuity && i) {
          const prior = j.shots.slice(0, i * 4).filter((s) => s.anchor);
          for (const s of group) {
            const scene = prior.find((x) => x.flow.scene === s.flow.scene);
            const actor = prior.find((x) => x.flow.cast === s.flow.cast);
            for (const ref of [scene, actor]) {
              if (
                ref &&
                guides.length < 4 &&
                !guides.some((g) => g.path === h.media(ref.anchor))
              )
                guides.push({
                  path: h.media(ref.anchor),
                  label:
                    "scene " +
                    ref.flow.scene +
                    " / " +
                    ref.flow.cast +
                    " / " +
                    ref.flow.setting,
                });
            }
          }
        }
        const context = group
          .map((s, k) => {
            const plan = j.plan?.shots[j.shots.indexOf(s)];
            return plan
              ? k +
                  1 +
                  ". " +
                  (s.flow ? JSON.stringify(s.flow) : "") +
                  plan.source +
                  " " +
                  plan.action
              : "";
          })
          .join("\n");
        await replaceSheet(
          file,
          products,
          j.brief,
          edited,
          "2×2",
          j.intent || j.cast,
          context,
          guides,
        );
        const w = Math.round(Math.min(512, 768 * j.ratio) / 2) * 2,
          height = Math.round(Math.min(768, 512 / j.ratio) / 2) * 2;
        for (const [k, s] of group.entries()) {
          const id = uid("jpg");
          await ff(
            ...h.input(edited),
            "-vf",
            `scale=1024:1536,crop=512:768:${(k % 2) * 512}:${Math.floor(k / 2) * 768},crop=${w}:${height}`,
            "-frames:v",
            "1",
            "-q:v",
            "2",
            h.media(id),
          );
          s.anchor = id;
          s.stage = "已换品";
        }
        await checkpoint(j);
      });
    };
    const plan = async () => {
      if (j.plan) return;
      const frames = j.shots.map((s) => s.keys);
      const pick = frames
        .flat()
        .map((n) => "eq(n," + n + ")")
        .join("+");
      await ff(
        ...h.input(h.media(j.video)),
        "-vf",
        "fps=30,select='" + pick + "',scale=240:-2,tile=3x1",
        "-fps_mode",
        "passthrough",
        "-q:v",
        "3",
        dir + "/strip%d.jpg",
      );
      const strips = await Promise.all(
        frames.map(
          async (_, i) =>
            "data:image/jpeg;base64," +
            (await readFile(dir + "/strip" + (i + 1) + ".jpg")).toString(
              "base64",
            ),
        ),
      );
      if (!sheets && !sourceOnly) {
        for (const [i, s] of j.shots.entries()) {
          if (s.strip) continue;
          const id = uid("jpg");
          await rename(dir + "/strip" + (i + 1) + ".jpg", h.media(id));
          s.strip = id;
        }
        await checkpoint(j);
      }
      const result = await adapt(
        {
          model: j.model,
          video: j.video,
          photos: j.photos,
          brief: j.brief,
          cameraGuide: guidance(j.museReference),
          segments: j.shots.map((s) => s.frames / 30),
          originalSound: true,
          cast: j.cast,
          sound: j.sound,
          continuity: j.continuity,
          cuts: j.shots.map((s) => s.detectedCut),
        },
        h.frame,
        strips,
        sourceOnly,
      );
      if (j.cast === "auto" && j.continuity && !sourceOnly) {
        ensure(result.intent, "没有识别素材用途");
        j.intent = result.intent;
        j.sound = j.intent.music ? "beat" : "natural";
      }
      if (j.continuity) linkShots({ ...j, plan: result });
      j.plan = result;
      if (j.continuity && j.videoModel === "muse-video-2.0")
        j.segmentStarts = planSegments(j);
      const groups = chains(j.shots, j).flat();
      j.requests = groups.length;
      if (j.cutReview) j.unitPrice = museConfig().unitPrice;
      j.requestSeconds = groups.map((g) => requestSeconds(j, g));
      await checkpoint(j);
    };
    await plan();
    if (!j.pause) await edits();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
function requestSeconds(j, g) {
  return j.videoModel === "muse-video-2.0"
    ? Math.max(5, Math.ceil(g.frames / 30))
    : 5;
}
export async function animate(
  j,
  h,
  send = videoTask,
  persist = save,
  pollOnly = false,
) {
  const shortError = (s) =>
    "Muse 返回 " +
    s.shortClip.duration +
    " 秒，时长不足。已保留片段，未自动重试。";
  const short = j.shots.find((s) => s.shortClip);
  if (short) throw Error(shortError(short));
  let limited = false,
    abort = false;
  await pool(
    chains(j.shots, j),
    3,
    async (take) => {
      for (const group of take) {
        if (j.pause || limited || abort) return;
        const s = group.items[0],
          i = group.index;
        if (s.failed) return;
        if (s.clip) continue;
        if (pollOnly && !s.remote) continue;
        await dispatch(async () => {
          if (j.pause || limited || abort) return;
          try {
            const begin = Date.now();
            s.stage = "提交中";
            const task = {
              token: s.token,
              budgetJob: j.id,
              op: s.remote ? "poll" : "create",
              image: await nextSeed(s, j.shots[i - 1], h, uid("jpg")),
              scene: true,
              frameMode:
                j.ratio > 1.2 ? "16:9" : j.ratio > 0.85 ? "1:1" : "9:16",
              seconds: requestSeconds(j, group),
              videoModel: j.videoModel,
              timeline: !!j.segmentStarts && group.items.length > 1,
              director: j.intent?.style === "story",
              brief:
                (j.segmentStarts && group.items.length > 1
                  ? "按时间线切换景别和场景，严格保持人物身份、音色、商品外观与动作衔接，在前"
                  : j.intent?.style === "story"
                  ? "参考首帧建立人物和场景。保持角色服装、音色、视线、商品和手持状态连续，按剧情自然表演，在前"
                  : "从首帧立即开始动作。保持同一主体、商品、环境及机位关系，在前") +
                (j.videoModel === "muse-video-2.0"
                  ? group.frames / 30
                  : Math.min(5, (group.frames / 30) * 1.25)
                ).toFixed(2) +
                "秒内完成核心动作，随后自然保持落幅。保持首帧角色身份与发型，保留配角反应和镜面关系。" +
                (j.sound === "source"
                  ? "使用自然现场动作原声，不要额外旁白、配乐、文字和水印。"
                  : "使用自然现场动作原声，出镜人物只用普通话自然说出给定新台词，不复现参考画面中的原片大标题、旧对白字幕或任何旧剧情文字，不新增字幕、旁白、配乐；保留画面原有平台水印与道具文字。") +
                (j.intent
                  ? "改编目标：" + j.intent.target
                  : "商品：" + j.brief),
              action: groupAction(j, group),
            };
            if (task.timeline) {
              const pose = "起幅：" + s.flow.start + "。落幅：" + group.items.at(-1).flow.end + "。";
              if (task.brief.length + pose.length <= 2000) task.brief += pose;
            }
            if (!s.remote && j.cast === "auto" && group.items.some((_, k) => {
              const w = j.plan.shots[i + k].swap;
              return w?.from && w.to && w.from !== w.to;
            })) {
              const note = "已替换的原物不得残留，保持商品与手持关系，静置时不要强加抓握动作，禁止出现旧字幕。";
              if (task.brief.length + note.length <= 2000) task.brief += note;
            }
            if (!s.remote && j.museReference)
              task.brief += "\n" + guidance(j.museReference);
            if (!s.remote && j.repairs?.length) {
              const cues = group.items.flatMap((item, k) =>
                j.repairs.some(
                  (a) => a.index === i + k + 1 && a.status === "passed",
                )
                  ? [`段内第${k + 1}镜起始动作：${item.flow.start}。`]
                  : [],
              );
              task.brief += cues
                .join("")
                .slice(0, Math.max(0, 2000 - task.brief.length));
            }
            if (!s.remote)
              for (const item of group.items) {
                item.prompt = makePayload(task, "").prompt;
                item.stage = "提交中";
              }
            await persist(j);
            if (j.pause || limited || abort) return;
            for (;;) {
              const out = await send(task, {
                picture: h.frame,
                normalize: async (temp) => {
                  const meta = await h.probe(temp);
                  ensure(
                    Number(meta.format.duration) > 0 &&
                      meta.streams.some((x) => x.codec_type === "video"),
                    "无有效视频",
                  );
                  const id = uid("mp4");
                  await rename(temp, h.media(id));
                  return {
                    id,
                    duration: Number(meta.format.duration),
                    audio: meta.streams.some((x) => x.codec_type === "audio"),
                  };
                },
              });
              if (out.status === "succeeded") {
                // Allow codec rounding, but never stretch a truncated generation over a long take.
                if (
                  j.videoModel === "muse-video-2.0" &&
                  out.clip.duration + 2 / 30 < group.frames / 30
                ) {
                  s.shortClip = out.clip;
                  s.failed = true;
                  abort = true;
                  for (const item of group.items) item.stage = "返回时长不足";
                  await persist(j);
                  throw Error(shortError(s));
                }
                let offset = 0;
                for (const item of group.items) {
                  item.clip = {
                    ...out.clip,
                    offset,
                    groupFrames: group.frames,
                    realtime: j.videoModel === "muse-video-2.0",
                  };
                  item.stage = "完成";
                  offset += item.frames;
                }
                break;
              }
              if (out.status === "failed") {
                s.failed = true;
                s.stage =
                  out.limit === "unavailable"
                    ? "暂无可用账号"
                    : out.limit
                      ? "额度不足"
                      : "生成失败";
                for (const item of group.items) item.stage = s.stage;
                if (out.limit) limited = out.limit;
                // 2.0 明确失败即暂停未发段；已发任务（含 pollOnly 取回）不受影响，不自动重试。
                if (j.videoModel === "muse-video-2.0" && !pollOnly)
                  abort = true;
                break;
              }
              if (out.id) {
                s.remote = out.id;
                task.op = "poll";
              }
              s.stage = out.status === "queued" ? "已提交" : "生成中";
              for (const item of group.items) {
                item.stage = s.stage;
                item.progress = out.progress;
              }
              await persist(j);
              if (Date.now() - begin > 1200000)
                throw Error("等待超时，请继续查询原任务");
              await wait(6000);
            }
            await persist(j);
          } catch (e) {
            abort = true;
            throw e;
          }
        });
        if (!s.clip) return;
      }
    },
    () => j.pause || limited || abort,
  );
  if (limited)
    throw Error(
      limited === "unavailable"
        ? "网关暂无可用视频账号，已暂停后续提交。"
        : "Muse 额度不足，已停止提交后续镜头",
    );
}
export async function match(data, h) {
  if (data.op === "inspect") return inspect(data, h);

  if (data.op === "inspectBatch") {
    const pics = data.photos;
    ensure(
      Array.isArray(pics) &&
        pics.length > 0 &&
        pics.length <= 36 &&
        pics.every(
          (f) =>
            typeof f === "string" &&
            /\.(jpg|jpeg|png|webp)$/.test(f) &&
            h.media(f),
        ),
      "商品图无效",
    );
    const base = await inspect(
      { ...data, photos: [pics[0]], sound: data.sound ?? "beat" },
      h,
      false,
    );
    return Promise.all(
      pics.map(async (photo, i) => {
        const j = {
          ...base,
          id: randomUUID(),
          photos: [photo],
          continuity: true,
          name: base.name + " · 商品 " + (i + 1),
          shots: base.shots.map((s) => ({ ...s, token: randomUUID() })),
        };
        await save(j);
        return { id: j.id, name: j.name, count: j.shots.length, smartCuts: !!j.cutReview };
      }),
    );
  }
  const { id, op } = data;
  ensure(typeof id === "string" && /^[a-f0-9-]{36}$/.test(id), "任务 ID 无效");
  const active = running.get(id);
  if (active) {
    if (op === "pause") active.pause = true;
    return active;
  }
  const raw = await readFile(jobfile(id), "utf8");
  const j = JSON.parse(raw);
  const revision = () => createHash("sha256").update(raw).digest("hex");
  if (running.has(id)) return running.get(id);
  if (["planning", "generating", "rendering", "checking"].includes(j.state))
    j.state = "paused";
  if (op === "status" && j.plan && j.shots.some(s => s.failed && !s.clip))
    return { ...j, retryPlan: { ...retryPlan(j), revision: revision() } };
  if (op === "retry")
    ensure(data.revision === revision(), "任务已变化，请刷新后重新确认重试");
  if (op === "status" || op === "pause" || j.state === "done") return j;
  if (op === "collect")
    ensure(
      j.state === "paused" &&
        j.shots.some((s) => s.remote && !s.failed && !s.clip),
      "没有待取回的视频",
    );
  if (op === "finish")
    ensure(
      j.state === "checked" && j.shots.every((s) => s.clip),
      "请先完成动态核对",
    );
  // Human-reviewed acceptance of specific unverified warnings only. The caller
  // must echo the exact warning snapshot they reviewed (index+reason+kind) so a
  // stale confirmation can never clear a newer review. Confirmed defects and
  // legacy warnings without kind are never acceptable here. Each acceptance is
  // receipted with an explicit reviewer note; repeats are rejected.
  if (op === "accept") {
    ensure(j.state === "review" && j.review && !j.review.accepted, "当前无待确认复审");
    const stamp = JSON.stringify(j.review.warnings);
    ensure(
      Array.isArray(data.warnings) &&
        data.warnings.length > 0 &&
        typeof data.note === "string" &&
        data.note.trim().length >= 8 &&
        data.note.length <= 300,
      "请提供复核说明与确认的疑点",
    );
    const snapshot = j.review.warnings;
    ensure(!j.review.dynamic, "动态复审请在成片上人工核对");
    ensure(j.shots.every((s) => !s.clip && !s.remote && !s.shortClip), "已有视频提交，禁止静态确认");
    for (const w of data.warnings) {
      ensure(w && typeof w.reason === "string", "确认的疑点格式无效");
      const hit = snapshot.find(
        (v) =>
          v.index === w.index && v.reason === w.reason && v.kind === "unverified",
      );
      ensure(hit, "疑点快照已变化或与复审结果不符（镜" + w.index + "），请重新查看");
    }
    const indexes = new Set(data.warnings.map((w) => w.index));
    ensure(indexes.size === data.warnings.length, "确认列表有重复镜号");
    const receipts = (j.acceptances ??= []);
    ensure(
      !receipts.some((a) => a.reviewSnapshot === stamp &&
        a.warnings.some((w) => indexes.has(w.index))),
      "该疑点已确认过，请勿重复操作",
    );
    j.review.warnings = snapshot.filter((w) => !indexes.has(w.index));
    receipts.push({
      at: new Date().toISOString(),
      reviewSnapshot: stamp,
      dynamic: j.review.dynamic,
      warnings: data.warnings.map(({ index, reason }) => ({ index, reason, kind: "unverified" })),
      note: data.note.trim(),
    });
    if (!j.review.warnings.length) {
      j.review.accepted = true;
      j.preflight = j.review;
      j.state = "ready";
    }
    await save(j);
    return j;
  }
  if (op === "audit")
    ensure(
      j.continuity &&
        ["paused", "review"].includes(j.state) &&
        j.shots.every((s) => s.anchor) &&
        (j.shots.every((s) => s.clip) ||
          j.shots.every((s) => !s.clip && !s.remote)),
      "尚未完成分镜",
    );
  if (["retry", "generate"].includes(op)) {
    ensure(
      !j.continuity ||
        (j.preflight &&
          j.state !== "review" &&
          (!j.preflight.warnings.length || j.preflight.accepted)),
      "先核对换品首帧",
    );
    ensure(
      j.shots.some((s) => !s.clip),
      "请检查合成状态",
    );

    ensure(museConfig().enabled, "需启用 Muse 网关");
  }
  ensure(
    [
      "prepare",
      "generate",
      "preview",
      "retry",
      "finish",
      "audit",
      "collect",
    ].includes(op),
    "操作无效",
  );
  const ready = j.plan && j.shots.every((s) => s.anchor);
  if (op === "prepare") ensure(!ready, "关键帧已就绪");
  else ensure(ready, "需先完成关键帧换品");
  if (
    op === "preview" &&
    j.preview?.missing === j.shots.filter((s) => !s.clip).length
  )
    return j;
  if (op === "preview" && j.continuity)
    ensure(
      j.state !== "review" &&
        j.preflight &&
        (!j.preflight.warnings.length || j.preflight.accepted) &&
        j.shots.some((s) => !s.clip),
      "请先完成动态核对",
    );
  const autoRun =
    op === "prepare" && j.cast === "auto" && !j.cutReview && data.autoRun === true;
  if (autoRun) ensure(museConfig().enabled, "Muse 暂不可用，请稍后继续");
  const priorState = j.state;
  if (op === "retry") {
    ensure(
      j.shots.some((s) => s.failed && !s.clip),
      "没有明确失败的镜头",
    );
    if (data.splitFailed === true) {
      const { cuts } = retryPlan(j);
      ensure(cuts.length, "没有可安全拆分的失败段，请刷新");
      j.retryCuts = [...(j.retryCuts || []), ...cuts];
      const groups = chains(j.shots, j).flat();
      j.requests = groups.length;
      j.requestSeconds = groups.map(g => requestSeconds(j, g));
    }
    for (const s of j.shots.filter((s) => s.failed && !s.clip)) {
      s.token = randomUUID();
      if (s.shortClip) {
        (s.previousClips ??= []).push(s.shortClip);
        delete s.shortClip;
      }
      delete s.failed;
      delete s.remote;
      s.stage = "待重试";
    }
  }
  j.pause = false;
  delete j.error;
  j.state =
    op === "prepare" || op === "audit"
      ? "planning"
      : op === "preview" || op === "finish"
        ? "rendering"
        : "generating";
  running.set(id, j);
  try {
    await save(j);
  } catch (e) {
    running.delete(id);
    throw e;
  }
  worker(async () => {
    const audit = async (dynamic) => {
      j.state = "checking";
      await save(j);
      const warnings =
        j.review?.warnings?.length &&
        j.review.dynamic === dynamic &&
        !j.review.accepted
          ? j.review.warnings
          : await checkContinuity(j, dynamic, h.frame);
      j.review = { warnings, dynamic, accepted: false };
      if (!dynamic) j.preflight = j.review;
      if (warnings.length) {
        await save(j);
        await repairShots(j, h, save, { userAudit: op === "audit" });
      }
      if (j.pause) {
        j.state = "paused";
        return false;
      }
      if (j.review.warnings.length) {
        if (dynamic && !j.preview?.audit) {
          j.state = "rendering";
          await save(j);
          j.preview = await encoding(() => renderMatch(j, h));
        }
        j.state = "review";
        return false;
      }
      return true;
    };
    try {
      if (j.pause) {
        j.state = "paused";
        return;
      }
      if (op === "collect") {
        await animate(j, h, videoTask, save, true);
        j.state = "paused";
        return;
      }
      if (op === "prepare") await prepare(j, h);
      if (op === "prepare" || op === "audit") {
        if (j.pause || !j.plan || j.shots.some((s) => !s.anchor)) {
          j.state = "paused";
          return;
        }
        const dynamic = j.shots.every((s) => s.clip);
        if (j.continuity && !(await audit(dynamic))) return;
        j.state = dynamic ? "checked" : "ready";
        if (j.pause) return;
        if (!dynamic) {
          if (!autoRun) return;
          j.state = "generating";
          await save(j);
        }
      }
      if (autoRun || op === "generate" || op === "retry") {
        await animate(j, h);
        if (j.pause) {
          j.state = "paused";
          return;
        }
        if (j.shots.some((s) => !s.clip)) {
          j.state = "partial";
          return;
        }
        if (j.continuity && !(await audit(true))) return;
      }
      if (j.pause) {
        j.state = "paused";
        return;
      }
      j.state = "rendering";
      await save(j);
      const output = await encoding(() => renderMatch(j, h));
      if (op === "preview") {
        j.preview = output;
        j.state = priorState;
      } else {
        j.output = output;
        j.state = "done";
      }
    } catch (e) {
      j.error = e.code
        ? "处理失败，检查素材或服务状态"
        : String(e.message).slice(0, 140);
      j.state = "paused";
    } finally {
      try {
        await save(j);
      } finally {
        running.delete(id);
      }
    }
  }).catch(() => console.error("高相似度任务保存失败", id));
  return j;
}

// Trim surplus footage instead of speeding up a five-second clip into a flash cut.
export function playbackRate(duration, target) {
  return Math.min(1.25, duration / target);
}
export function tempo(rate) {
  const filters = [];
  while (rate > 2) {
    filters.push("atempo=2");
    rate /= 2;
  }
  while (rate < 0.5) {
    filters.push("atempo=0.5");
    rate *= 2;
  }
  return [...filters, "atempo=" + rate.toFixed(7)].join(",");
}
export async function renderMatch(j, h, variant = 0, title = "") {
  const dir = ".data/" + j.id;
  await mkdir(dir, { recursive: true });
  const width = j.ratio >= 1 ? Math.round(360 * j.ratio) * 2 : 720;
  const height = j.ratio >= 1 ? 720 : Math.round(360 / j.ratio) * 2;
  const names = [];
  let frames = 0;
  try {
    for (const [i, s] of j.shots.entries()) {
      const clip = s.clip;
      const name = i + ".mov",
        args = ["-v", "error", "-y"];
      if (!clip) args.push("-loop", "1", "-framerate", "30");
      const rate = clip
        ? Math.min(
            clip.realtime ? 1 : 1.25,
            playbackRate(clip.duration, (clip.groupFrames || s.frames) / 30),
          )
        : 1;
      if (clip?.offset) args.push("-ss", String((clip.offset / 30) * rate));
      args.push(...h.input(h.media(clip?.id || s.anchor)));
      if (!clip?.audio)
        args.push("-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo");
      const time = s.frames / 30;

      ensure(Number.isFinite(rate) && rate > 0, "镜头时长无效");
      let visual = `settb=AVTB,setpts=(PTS-STARTPTS)/${rate},fps=30,scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,tpad=stop_mode=clone:stop_duration=1,trim=end_frame=${s.frames}`;
      if (variant && frames < 60) {
        const file = dir + "/opening.txt";
        await writeFile(file, Array.from(title).slice(0, 18).join(""));
        if (variant === 1)
          visual +=
            ",crop=trunc(iw*0.42)*2:trunc(ih*0.42)*2,scale=" +
            width +
            ":" +
            height;
        visual +=
          ",drawtext=fontfile=/usr/share/fonts/google-noto-cjk/NotoSansCJKsc-Bold.otf:textfile=" +
          file +
          ":expansion=none:fontcolor=white:fontsize=32:box=1:boxcolor=black@0.65:boxborderw=12:x=(w-tw)/2:y=h*0.8:enable='lt(n," +
          (60 - frames) +
          ")'";
      }
      args.push(
        "-map",
        "0:v:0",
        "-map",
        clip?.audio ? "0:a:0" : "1:a:0",
        "-vf",
        visual,
        "-af",
        `asetpts=PTS-STARTPTS,${clip?.audio ? tempo(rate) + "," : ""}aresample=48000,apad,atrim=end_sample=${s.frames * 1600}`,
        "-t",
        String(time),
        "-c:v",
        "libx264",
        "-threads",
        "2",
        "-preset",
        "veryfast",
        "-crf",
        "17",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "pcm_s16le",
        "-ar",
        "48000",
        "-ac",
        "2",
        dir + "/" + name,
      );
      await h.run("ffmpeg", args);
      names.push("file " + name);
      frames += s.frames;
    }
    await writeFile(dir + "/list", names.join("\n") + "\n");
    const out = dir + "/result.mp4";
    await h.run("ffmpeg", [
      "-v",
      "error",
      "-f",
      "concat",
      "-safe",
      "1",
      "-i",
      dir + "/list",
      ...(await soundtrack(j, h, dir, frames)),
      "-c:v",
      "copy",
      "-c:a",
      "aac",
      "-b:a",
      "160k",
      "-movflags",
      "+faststart",
      out,
    ]);
    const probe = JSON.parse(
      await h.run("ffprobe", [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=nb_frames,duration",
        "-of",
        "json",
        ...h.input(out),
      ]),
    );
    ensure(
      +probe.streams[0].nb_frames === frames &&
        Math.abs(+probe.streams[0].duration - frames / 30) < 0.04,
      "成片帧数与参考片不符，未发布",
    );
    const id = uid("mp4");
    await rename(out, h.media(id));
    const missing = j.shots.filter((s) => !s.clip).length;
    const sound = j.sound || "natural";
    const voice = j.shots.some((s) => s.clip?.audio);
    // A still-frame preview with a music bed must not masquerade as voiced footage.
    const silent = sound === "natural" && !voice;
    const audit =
      !missing &&
      j.review?.dynamic &&
      !j.review.accepted &&
      j.review.warnings.length > 0;
    const name =
      (audit ? "审片版 · " : "") +
      j.name +
      (sound === "beat"
        ? voice
          ? " · 配乐"
          : " · 配乐无人声"
        : sound === "source"
          ? " · 原片音轨"
          : silent
            ? " · 无声"
            : "") +
      " · 高相似度" +
      (missing ? " · " + missing + " 镜静帧预览" : "") +
      ".mp4";
    return h.works.publish(
      {
        id,
        name,
        frames,
        missing,
        sound,
        voice,
        silent,
        ...(audit ? { audit: true, auditIssues: j.review.warnings } : {}),
      },
      { "x-work-name": encodeURIComponent(name), "x-work-ref": j.video },
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
