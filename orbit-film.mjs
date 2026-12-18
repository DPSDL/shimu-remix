import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile, rename, stat } from "node:fs/promises";
import { join } from "node:path";
import { limit } from "./queue.mjs";
import { videoTask } from "./muse.mjs";
import { renderOrbitFilm, readDialogue } from "./orbit-cut.mjs";
import { auditOpen } from "./orbit.mjs";

// Round one only produces per-shot dynamic clips from an approved orbit job.
// Mixing, server routes and public/science wiring come in later rounds.
const uuid = /^[a-f0-9-]{36}$/;
const mediaId = /^[a-f0-9-]{36}\.(jpg|jpeg|png|webp)$/;
function ensure(v, msg) {
  if (!v) throw Error(msg);
}
// Read one persisted orbit job. Only a validated id is ever joined onto the
// directory; callers can not pass arbitrary paths.
export async function cleanShots(dir, id) {
  ensure(typeof id === "string" && uuid.test(id), "任务编号错误");
  let j;
  try {
    j = JSON.parse(await readFile(join(dir, id + ".json"), "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT") throw Error("分镜任务记录无法读取");
    throw Error("未找到分镜任务");
  }
  const audit = auditOpen(j);
  const flexible = j.play?.layout === "flex";
  const count = flexible ? j.play.panels.length : 22;
  const frames = flexible ? j.play.seconds * 30 : 1530;
  if (flexible)
    ensure(
      j.scriptOK &&
        count >= 2 &&
        count <= 24 &&
        [450, 900, 1800].includes(frames),
      "自适应剧本或时长无效",
    );
  // 审片模式：剧本已过、22干净图、审核人逐镜明确确认后，允许带未通过标记审片。
  // 原 done 无问题任务路径不变；审片任务必须22镜全部确认。
  ensure(
    (j.phase === "done" && !j.issues?.length) ||
      (audit &&
        Array.from({ length: count }, (_, k) => j.audit.shots[k + 1]).every(
          (s) => s?.confirmed === true,
        )),
    audit
      ? "审片任务需" + count + "镜全部明确确认后才能成片"
      : "分镜任务尚未通过检查",
  );
  const panels = j.play?.panels;
  ensure(
    Array.isArray(panels) &&
      panels.length === count &&
      panels.at(-1).to === frames &&
      panels.every(
        (p, i) =>
          p.index === i + 1 &&
          Number.isInteger(p.from) &&
          Number.isInteger(p.to) &&
          p.from < p.to &&
          (i ? panels[i - 1].to === p.from : p.from === 0) &&
          typeof p.action === "string" &&
          p.action.trim(),
      ),
    "分镜时间轴不完整，请核对完整分镜",
  );
  const pics = j.clean?.length === count ? j.clean : j.panels;
  ensure(
    j.clean?.length === count || j.play.layout !== "inset",
    "缺少干净分镜参考，带字幕的分镜卡不能作首帧",
  );
  ensure(
    Array.isArray(pics) &&
      pics.length === count &&
      pics.every((p) => typeof p === "string" && mediaId.test(p)),
    "分镜参考图缺失或编号无效",
  );
  const auditIssues = audit
    ? j.issues.map((w) => ({ ...w, reason: String(w.reason || "") }))
    : [];
  const auditPicks = audit
    ? Object.entries(j.audit.shots)
        .filter(([, s]) => s?.pick)
        .map(([index, s]) => ({
          index: Number(index),
          from: s.pick.from,
          image: s.pick.image,
        }))
        .sort((a, b) => a.index - b.index)
    : [];
  return panels.map((p, i) => ({
    index: p.index,
    ...(flexible ? { episodeSeconds: j.play.seconds } : {}),
    // 审核人换选的首帧只作用于成片；原 clean/panels 记录不改。
    image: auditPicks.find((x) => x.index === p.index)?.image || pics[i],
    seconds: (p.to - p.from) / 30,
    action: p.action,
    camera: typeof p.camera === "string" ? p.camera : "",
    cue: typeof p.cue === "string" ? p.cue : "",
    phase: typeof p.phase === "string" ? p.phase : "",
    ...(auditIssues.some((w) => w.index === p.index)
      ? { auditReason: auditIssues.find((w) => w.index === p.index).reason }
      : {}),
    ...(auditPicks.some((x) => x.index === p.index)
      ? { auditPickFrom: auditPicks.find((x) => x.index === p.index).from }
      : {}),
  }));
}

const FPS = 30;
// 2.0 剧情段规划：按22镜真实时长贪心取尽量少的段（每段≤30秒）；
// 51秒优先2段时，切点须落在21–30秒内、不拆散同一句对白（下一镜起新句），
// 并尽量避开动作中的横移镜头。≤30秒的片子允许1段。
export function planSegments(shots, dialogue = []) {
  ensure(shots.length > 0, "缺少分镜");
  const frames = shots.map((s) => Math.round(s.seconds * FPS));
  const total = frames.reduce((a, b) => a + b, 0);
  const minCount = Math.max(1, Math.ceil(total / (30 * FPS)));
  const starts = [];
  let acc = 0;
  for (const f of frames) {
    starts.push(acc);
    acc += f;
  }
  const newTurn = new Set(dialogue.map((t) => t.shot));
  // 切点 k = 前段最后一镜镜号。硬边界：k≤30秒、余量按段数可容纳、
  // 不拆散同一句对白（k镜有词而k+1镜无新词则禁切）。21–30秒窗口是
  // 51秒两段的优先项，放不下时允许更小首段，段数仍取最少。
  const bounds = shots
    .map((s, i) => i + 1)
    .filter(
      (k) =>
        k < shots.length &&
        starts[k] <= 30 * FPS &&
        !(newTurn.has(k) && !newTurn.has(k + 1)),
    );
  const softWindow = total > 30 * FPS && total <= 60 * FPS;
  let count = minCount,
    best = null;
  while (count <= shots.length && !best) {
    const search = (at, left, chosen) => {
      if (best) return;
      if (left === 0) {
        if (total - starts[at] <= 30 * FPS) best = [...chosen, shots.length];
        return;
      }
      for (const k of bounds) {
        if (k <= at) continue;
        if (starts[k] - starts[at] > 30 * FPS) break;
        if (total - starts[k] > left * 30 * FPS) continue;
        search(k, left - 1, [...chosen, k]);
        if (best) return;
      }
    };
    search(0, count - 1, []);
    count++;
  }
  ensure(best, "无法在30秒上限内按对白边界分段");
  const score = (cuts) =>
    cuts.slice(0, -1).reduce((n, k) => {
      const s = shots[k - 1];
      return (
        n +
        (newTurn.has(k + 1) ? 0 : 4) +
        (/横移|切|转场/.test((s.cue || "") + (s.action || "")) ? 3 : 0) +
        (softWindow && (starts[k] < 21 * FPS || starts[k] > 30 * FPS) ? 2 : 0) +
        Math.abs(starts[k] - total / cuts.length) / FPS / 10
      );
    }, 0);
  // 同段数下枚举全部合法切点组合，选对白/动作边界最优的一组。
  let chosen = best;
  const n = best.length;
  const all = [];
  const enumerate = (at, left, acc2) => {
    if (left === 0) {
      if (total - starts[at] <= 30 * FPS) all.push([...acc2, shots.length]);
      return;
    }
    for (const k of bounds) {
      if (k <= at) continue;
      if (starts[k] - starts[at] > 30 * FPS) break;
      if (total - starts[k] > left * 30 * FPS) continue;
      enumerate(k, left - 1, [...acc2, k]);
    }
  };
  enumerate(0, n - 1, []);
  for (const c of all) if (score(c) < score(chosen)) chosen = c;
  const segments = [];
  let from = 0;
  for (const to of chosen) {
    const end = starts[to - 1] + frames[to - 1];
    segments.push({
      fromShot: from + 1,
      toShot: to,
      start: starts[from] / FPS,
      end: end / FPS,
      seconds: (end - starts[from]) / FPS,
    });
    from = to;
  }
  return segments;
}

const view = (j) => ({
  id: j.id,
  source: j.source,
  phase: j.phase,
  error: j.error,
  confirmPlain: j.confirmPlain,
  output: j.output,
  preview: j.preview,
  mode: j.mode,
  videoModel: j.videoModel,
  segments: j.segments,
  audit: j.audit,
  auditIssues: j.auditIssues,
  done: j.shots.filter((s) => s.clip).length,
  total: j.shots.length,
  shots: j.shots.map(
    ({
      index,
      seconds,
      image,
      token,
      remote,
      clip,
      clipAudio,
      failed,
      blocked,
      stage,
      auditReason,
      auditPickFrom,
    }) => ({
      index,
      seconds,
      image,
      token,
      remote,
      clip,
      clipAudio,
      failed,
      blocked,
      stage,
      auditReason,
      auditPickFrom,
    }),
  ),
});

export function orbitFilm(dir, h, overrides = {}) {
  const deps = {
    send: videoTask,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    cut: renderOrbitFilm,
    readDialogue: (id) => readDialogue(h.sourceDir, id),
    // 2.0 段素材依赖：上一段结尾真实画面（持久化媒体ID，非URL）/ 按段内时间窗切镜。
    lastFrame: h.lastFrame,
    slice: h.sliceClip,
    ...overrides,
  };
  const pool = limit(2),
    live = new Map(),
    locks = new Map(),
    writes = new Map();
  const file = (id) => join(dir, id + ".json");
  // Final cut runs inside the same background job; failure never resubmits
  // paid shots, and a re-mix reuses the clips already on disk.
  async function mix(j, save) {
    try {
      j.phase = "mixing";
      await save();
      const { title, dialogue } = await deps.readDialogue(j.source);
      const result = await deps.cut(
        {
          id: j.id,
          title,
          dialogue,
          shots: j.shots,
          fillFailed: j.fillFailed === true,
          music: j.music !== false,
          verifiedTurns: j.verifiedTurns || [],
          audit: j.audit === true,
          auditIssues: j.auditIssues || [],
        },
        h,
      );
      if (j.shots.every((s) => s.clip)) j.output = result;
      else j.preview = result;
      j.phase = "done";
      delete j.error;
    } catch (e) {
      j.phase = "paused";
      j.error =
        "合成 · " +
        (e.code ? "素材或存储不可用" : String(e.message).slice(0, 160));
    }
    await save();
  }
  // 2.0 串行剧情段：首段用已选首帧，后段提取上一段有效结尾真实画面作首帧。
  // 段成后按原22镜时间线切回，复用既有合成/配音/字幕/审片。失败停下不重付；
  // 静帧补位只走 preview/remix，不发新请求。不使用未证实的 previous_video。
  async function runSegments(j, save) {
    let dialogue;
    try {
      ({ dialogue } = await deps.readDialogue(j.source));
    } catch (e) {
      j.phase = "paused";
      j.error = "对白读取 · " + String(e.message).slice(0, 160);
      await save();
      live.delete(j.id);
      return;
    }
    // 切段：把持久化的段素材按各镜在段内的相对时间窗切出。
    const sliceShots = async () => {
      let filled = 0;
      for (const g of j.segments) {
        if (!g.clip) continue;
        for (const s of j.shots.slice(g.fromShot - 1, g.toShot)) {
          if (s.clip) continue;
          const clip = await deps.slice(
            g.clip,
            Math.round((s.from - g.start) * FPS) / FPS,
            s.seconds,
          );
          s.clip = clip.id;
          s.clipAudio = !!clip.originalAudio;
          s.stage = "已完成";
          filled++;
        }
        await save();
      }
      return filled;
    };
    try {
      await sliceShots();
      for (const [i, g] of j.segments.entries()) {
        if (j.pause) break;
        if (g.clip || g.failed || g.blocked) continue;
        const first = j.shots[g.fromShot - 1];
        const prev = i ? j.segments[i - 1] : null;
        // 后段首帧必须是上一段有效结尾的真实画面；上一段未完成即停。
        // lastFrame 返回持久化媒体ID（uuid.jpg），经 h.frame 编码后发送；
        // 不接受任何用户提供的 URL 或 data URL。
        if (prev && !prev.clip) break;
        const image = prev ? await deps.lastFrame(prev.clip) : first.image;
        ensure(
          typeof image === "string" && mediaId.test(image),
          "剧情段首帧必须是本机媒体编号",
        );
        const lines = dialogue.filter(
          (t) => t.shot >= g.fromShot && t.shot <= g.toShot,
        );
        const acts = j.shots
          .slice(g.fromShot - 1, g.toShot)
          .map(
            (s) =>
              "镜头" +
              s.index +
              "（约" +
              s.seconds.toFixed(2) +
              "秒）：" +
              [s.cue, s.camera, s.action].filter(Boolean).join("，"),
          );
        const brief =
          "此图是本段首帧，来自" +
          (prev ? "上一段结尾的真实画面" : "已核对的分镜") +
          "。一个连续镜头按顺序完成以下剧情，保持人物五官、发型、服饰与场景一致，不得变装或加人，不要字幕、图文或配乐。整段" +
          g.seconds.toFixed(2) +
          "秒，按各镜头标注时长依次推进并自然衔接。" +
          (lines.length
            ? "对白按顺序由各角色开口说出，只说给定台词：" +
              lines
                .map((t) => "镜" + t.shot + " " + t.role + "：“" + t.line + "”")
                .join("；")
            : "本段没有台词，人物只做动作与表情反应，保留自然环境声。");
        g.stage = g.remote ? "查询中" : "提交中";
        await save();
        const begin = Date.now();
        for (;;) {
          if (j.pause) break;
          let out;
          try {
            out = await deps.send(
              {
                token: g.token,
                op: g.remote ? "poll" : "create",
                confirmPlain: j.confirmPlain === true,
                scene: true,
                frameMode: "9:16",
                videoModel: "muse-video-2.0",
                image,
                seconds: g.seconds,
                brief,
                action: acts.join("\n"),
              },
              {
                picture: h.frame,
                normalize: (temp, sec) => h.normalize(temp, sec),
              },
            );
          } catch (e) {
            // 结果未知的提交可能已计费：锁定该段，绝不自动重发。
            if (!g.remote) g.blocked = true;
            g.stage = "暂停";
            j.error =
              "剧情段 " +
              (i + 1) +
              " · " +
              (e.code ? "素材或存储不可用" : String(e.message).slice(0, 160));
            await save();
            break;
          }
          if (out.status === "failed") {
            g.failed = true;
            g.stage = out.limit ? "额度不足" : "生成失败";
            await save();
            break;
          }
          if (out.id && !g.remote) {
            g.remote = out.id;
            await save();
          }
          if (out.status === "succeeded") {
            ensure(out.clip?.id, "Muse 未返回有效剧情段");
            g.clip = out.clip.id;
            g.stage = "已完成";
            await save();
            await sliceShots();
            break;
          }
          g.stage = out.status === "queued" ? "已提交" : "生成中";
          await save();
          if (Date.now() - begin > 1200000) {
            g.stage = "暂停";
            j.error = "剧情段 " + (i + 1) + " · 等待超时，可继续查询原任务";
            await save();
            break;
          }
          await deps.sleep(5000);
        }
        if (j.pause || g.failed || g.blocked || !g.clip) break;
      }
      if (j.pause) j.phase = "paused";
      else if (j.shots.every((s) => s.clip)) {
        delete j.error;
        await mix(j, save);
      } else {
        j.phase = "paused";
        j.error ??= j.segments.some((g) => g.failed || g.blocked)
          ? "有剧情段未成功，未自动重建，请核对计费后决定"
          : "已暂停";
      }
    } catch (e) {
      j.phase = "paused";
      j.error =
        "剧情段切分 · " +
        (e.code ? "素材或存储不可用" : String(e.message).slice(0, 160));
    } finally {
      try {
        await save();
      } finally {
        live.delete(j.id);
      }
    }
  }
  async function run(j, save) {
    let limited = false,
      abort = false,
      next = 0;
    // The Muse prompt names the speaker and only the line that STARTS in this
    // shot; dialogue continuing across cuts is never forced into one clip.
    // A dialogue read failure pauses the job instead of hanging or paying.
    let lineAt = () => undefined;
    try {
      const { dialogue } = await deps.readDialogue(j.source);
      lineAt = (index) => dialogue.find((t) => t.shot === index);
    } catch (e) {
      j.phase = "paused";
      j.error = "对白读取 · " + String(e.message).slice(0, 160);
      await save();
      live.delete(j.id);
      return;
    }
    // Both workers claim shots from one shared index; a shot is never sent twice.
    const worker = async () => {
      while (!j.pause && !limited && !abort && next < j.shots.length) {
        const s = j.shots[next++];
        if (s.clip || s.failed || s.blocked) continue;
        try {
          s.stage = s.remote ? "查询中" : "提交中";
          await save();
          // Another worker may have failed while this save was in flight.
          if (j.pause || limited || abort) return;
          const begin = Date.now();
          for (;;) {
            if (j.pause || limited || abort) return;
            const turn = lineAt(s.index);
            const out = await deps.send(
              {
                token: s.token,
                op: s.remote ? "poll" : "create",
                confirmPlain: j.confirmPlain === true,
                scene: true,
                frameMode: "9:16",
                image: s.image,
                seconds: s.seconds,
                brief:
                  "此图是本镜首帧，来自已核对的分镜。严格保持人物五官、发型、服饰、机位、光线与背景，不得变装或加人。" +
                  "不要切镜、字幕、图文或配乐。在" +
                  s.seconds.toFixed(2) +
                  "秒内完成指定动作并自然保持落幅。" +
                  (turn
                    ? "本镜由" +
                      turn.role +
                      "开口说这句台词（只说这一句，说完保持自然表情，不要抢下一句）：" +
                      turn.line
                    : "本镜没有新台词，人物只做动作与表情反应，不要说话；保留自然环境声。"),
                // 不把旧核对意见原文喂给 Muse；只用剧本正向动作描述。
                action: [s.cue, s.camera, s.action].filter(Boolean).join("，"),
              },
              {
                picture: h.frame,
                // Keep the source track for later per-turn verification; the
                // cut only uses it for turns explicitly marked verified.
                normalize: (temp, sec) => h.normalize(temp, sec),
              },
            );
            if (out.status === "failed") {
              s.failed = true;
              s.stage = out.limit ? "额度不足" : "生成失败";
              if (out.limit) limited = true;
              await save();
              return;
            }
            if (out.id && !s.remote) {
              s.remote = out.id;
              await save();
            }
            if (out.status === "succeeded") {
              ensure(out.clip?.id, "Muse 未返回有效镜头");
              s.clip = out.clip.id;
              s.clipAudio = !!out.clip.originalAudio;
              s.stage = "已完成";
              await save();
              break;
            }
            s.stage = out.status === "queued" ? "已提交" : "生成中";
            await save();
            if (Date.now() - begin > 1200000)
              throw Error("等待超时，可继续查询原任务");
            await deps.sleep(5000);
            if (j.pause || limited || abort) return;
          }
        } catch (e) {
          // A failed call is recorded and never resubmitted automatically.
          // A create whose result is unknown may already be billed; block it
          // until the user checks Muse and explicitly opts to pay again.
          abort = true;
          if (!s.remote) s.blocked = true;
          s.stage = "暂停";
          j.error =
            "镜头 " +
            s.index +
            " · " +
            (e.code ? "素材或存储不可用" : String(e.message).slice(0, 160));
          await save();
          return;
        }
      }
    };
    try {
      await Promise.all([pool(worker), pool(worker)]);
      if (j.pause) j.phase = "paused";
      else if (j.shots.every((s) => s.clip)) {
        delete j.error;
        await mix(j, save);
      } else if (j.mode === "preview" || (j.mode === "mix" && j.fillFailed)) {
        // Explicitly authorised still-frame fill; never passed off as dynamic.
        delete j.error;
        await mix(j, save);
      } else {
        j.phase = "paused";
        j.error ??= j.shots.some((s) => s.failed || s.blocked)
          ? "有镜头未成功，未自动重建，请核对计费后决定"
          : "已暂停";
      }
    } finally {
      try {
        await save();
      } finally {
        live.delete(j.id);
      }
    }
  }
  async function handle(data) {
    const { op, id, source } = data;
    ensure(
      [
        "create",
        "status",
        "generate",
        "resume",
        "pause",
        "preview",
        "remix",
      ].includes(op),
      "操作无效",
    );
    await mkdir(dir, { recursive: true });
    const active = live.get(id);
    if (active) {
      if (op === "pause") active.pause = true;
      return view(active);
    }
    let j;
    try {
      j = JSON.parse(await readFile(file(id), "utf8"));
    } catch (e) {
      if (e.code !== "ENOENT" || op !== "create") throw Error("未找到任务");
      ensure(
        typeof source === "string" && uuid.test(source),
        "分镜任务编号错误",
      );
      ensure(
        data.videoModel === undefined || data.videoModel === "muse-video-2.0",
        "videoModel 仅支持 muse-video-2.0，省略为旧版",
      );
      const shots = await cleanShots(h.sourceDir, source);
      for (const s of shots) {
        const f = await stat(h.media(s.image));
        ensure(f.size > 0, "分镜参考图为空");
      }
      const audit = shots.some((s) => s.auditReason);
      j = {
        id,
        source,
        confirmPlain: data.confirmPlain === true,
        created: Date.now(),
        ...(audit
          ? {
              audit: true,
              auditIssues: shots
                .filter((s) => s.auditReason)
                .map((s) => ({ index: s.index, reason: s.auditReason })),
            }
          : {}),
        // Creation only persists the job. Paid generation starts on an
        // explicit "generate"; preview/remix stay free.
        phase: "paused",
        shots: shots.map((s, i) => ({
          ...s,
          from: shots.slice(0, i).reduce((n, x) => n + x.seconds, 0),
          token: randomUUID(),
          stage: "排队中",
        })),
        ...(data.videoModel === "muse-video-2.0"
          ? {
              videoModel: "muse-video-2.0",
              segments: planSegments(
                shots,
                (await deps.readDialogue(source)).dialogue,
              ).map((g) => ({ ...g, token: randomUUID(), stage: "排队中" })),
            }
          : {}),
      };
      await persist(j);
      return view(j);
    }
    // A job interrupted mid-run (server restart) is paused on read; resume
    // polls the persisted remote tasks instead of paying for new ones.
    if (["queued", "mixing"].includes(j.phase)) {
      j.phase = "paused";
      j.error ??= "服务中断，已暂停；继续将续查原任务，不会重复提交";
      await persist(j);
    }
    if (op === "status") return view(j);
    if (op === "pause") {
      // Only interrupt an executing job; a paused/done job keeps its state.
      if (["queued", "mixing"].includes(j.phase)) j.phase = "paused";
      await persist(j);
      return view(j);
    }
    if (op === "generate") {
      // The only entry point that submits paid Muse requests.
      ensure(["paused", "done"].includes(j.phase), "任务正在执行");
      ensure(
        j.videoModel
          ? j.segments.some((g) => !g.clip && !g.failed && !g.blocked)
          : j.shots.some((s) => !s.clip && !s.failed && !s.blocked),
        "没有可生成的镜头",
      );
      j.mode = "generate";
      if (data.confirmPlain !== undefined)
        j.confirmPlain = data.confirmPlain === true;
      delete j.error;
      j.phase = "queued";
    } else if (op === "preview") {
      // Free preview: dubbing + still frames only. Never submits paid shots.
      ensure(j.phase !== "mixing", "正在合成，请稍候");
      j.mode = "preview";
      j.fillFailed = true;
      if (data.music !== undefined) j.music = data.music === true;
      j.phase = "queued";
      delete j.error;
    } else if (op === "remix") {
      // Re-cut from clips already on disk; no paid calls are made.
      ensure(j.phase !== "mixing", "正在合成，请稍候");
      ensure(
        j.shots.every((s) => s.clip) || data.fillFailed === true,
        "有镜头缺少动态素材；确认用分镜补位请传 fillFailed",
      );
      j.mode = "mix";
      j.fillFailed = data.fillFailed === true;
      if (data.music !== undefined) j.music = data.music === true;
      if (Array.isArray(data.verifiedTurns)) {
        ensure(
          data.verifiedTurns.every(
            (n) =>
              Number.isInteger(n) &&
              n >= 1 &&
              n <= j.shots.length &&
              j.shots[n - 1].clip &&
              j.shots[n - 1].clipAudio,
          ),
          "只有已核对完整台词且带原声的镜头可标记为原声",
        );
        j.verifiedTurns = data.verifiedTurns;
      }
      j.phase = "queued";
      delete j.error;
    } else if (op === "resume") {
      ensure(j.phase === "paused", "此任务无需继续");
      // A paused cut resumes with existing material only, never new payments.
      if (j.mode === "preview" || j.mode === "mix") {
        delete j.error;
        j.phase = "queued";
      } else {
        // Only the user may decide to pay again for a failed or blocked shot.
        if (data.retryFailed === true) {
          if (j.segments)
            for (const g of j.segments)
              if ((g.failed || g.blocked) && !g.clip) {
                g.token = randomUUID();
                delete g.failed;
                delete g.blocked;
                delete g.remote;
                g.stage = "排队中";
              }
          for (const s of j.shots)
            if ((s.failed || s.blocked) && !s.clip) {
              s.token = randomUUID();
              delete s.failed;
              delete s.blocked;
              delete s.remote;
              s.stage = "排队中";
            }
        }
        j.mode = "generate";
        if (data.confirmPlain !== undefined)
          j.confirmPlain = data.confirmPlain === true;
        delete j.error;
        j.phase = "queued";
      }
    }
    if (j.phase !== "queued") return view(j);
    j.pause = false;
    const save = () => persist(j);
    await save();
    live.set(id, j);
    const job =
      j.mode === "preview" || j.mode === "mix"
        ? async () => {
            // Preview/remix only re-cut existing material; no paid requests.
            try {
              await mix(j, save);
            } finally {
              live.delete(j.id);
            }
          }
        : j.videoModel
          ? () => runSegments(j, save)
          : () => run(j, save);
    job().catch(() => console.error("科普成片任务保存失败", id));
    return view(j);
  }
  // Serialize per-job atomic writes; two workers share one checkpoint file.
  const persist = (j) => {
    const path = file(j.id),
      text = JSON.stringify(j);
    const next = (writes.get(j.id) || Promise.resolve())
      .catch(() => {})
      .then(async () => {
        await writeFile(path + ".tmp", text, { mode: 0o600 });
        await rename(path + ".tmp", path);
      });
    writes.set(j.id, next);
    return next;
  };
  return async (data) => {
    const id = data?.id;
    ensure(typeof id === "string" && uuid.test(id), "任务编号错误");
    const pending = (locks.get(id) || Promise.resolve())
      .catch(() => {})
      .then(() => handle(data));
    locks.set(id, pending);
    try {
      return await pending;
    } finally {
      if (locks.get(id) === pending) locks.delete(id);
    }
  };
}
