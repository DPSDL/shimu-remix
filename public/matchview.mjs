import { icon } from "./icons.mjs";
import { matchNotes } from "./reports.mjs";

const esc = (v) =>
  String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const url = (id) => "/media/" + encodeURIComponent(id);
const pad = (n) => String(n).padStart(2, "0");
const time = (t) =>
  pad(Math.floor(t / 60)) +
  ":" +
  pad(Math.floor(t % 60)) +
  "." +
  pad(Math.floor(t * 100 + 0.001) % 100);
const jump = (href, text, cls = "") =>
  `<a class="${cls}" href="${href}" target="_blank" rel="noopener">${text}</a>`;
export const active = (s) =>
  ["planning", "checking", "generating", "rendering"].includes(s);
export function taskTitle(j) {
  const name = (j.name || "").replace(/\.(mp4|mov|webm)$/i, "").trim();
  if (
    name &&
    !/[\da-f]{16,}|[\da-f]{8}-[\da-f]{4}-|^\d{10,}/i.test(name) &&
    name !== "商品短片"
  )
    return name;
  const topic = j.plan?.shots?.[0]?.title;
  const batch = name.match(/商品\s*\d+$/)?.[0];
  return [
    batch,
    topic?.trim().slice(0, 24) ||
      (j.ratio < 0.9 ? "竖屏" : j.ratio > 1.1 ? "横屏" : "方形") +
        "复刻 · " +
        Math.round(j.duration) +
        " 秒",
  ]
    .filter(Boolean)
    .join(" · ");
}
export function stageInfo(j) {
  const count = j.shots.length,
    frames = j.shots.filter((s) => s.strip).length,
    boards = j.shots.filter((s) => s.anchor).length,
    clips = j.shots.filter((s) => s.clip).length;
  const state = j.state,
    running = active(state);
  let step = !j.plan ? 0 : boards < count ? 1 : clips < count ? 2 : 3;
  let title,
    next,
    tone = "wait";
  if (state === "planning" && j.cutReview && !j.cutReview.done) {
    title = "AI 正在合并 " + count + " 个候选镜头";
    next = "比较相邻画面，保留换场和动作转折。分镜就绪后再确认视频用量。";
  } else if (state === "planning") {
    title = j.plan
      ? "正在绘制分镜"
      : frames === count
        ? "正在分析剧情与素材"
        : "正在提取参考帧";
    next = j.plan
      ? "分镜画好后，检查人物、商品和动作是否连贯。"
      : frames === count
        ? "分析完成后，将按改编剧本绘制分镜。"
        : "接下来识别替换素材，编写改编剧本。";
  } else if (state === "checking") {
    step = clips === count ? 2 : 1;
    title = clips === count ? "正在核对动态视频" : "正在核对分镜";
    next =
      clips === count
        ? "检查镜头衔接，通过后合成成片。"
        : "AI 自动检查人物、商品和动作，仅修复有差异的分镜。";
    if (j.review?.warnings?.length && !j.review.dynamic) {
      title = "AI 正在修复与复审分镜";
      const attempts = j.repairs || [];
      const returned = attempts.filter((a) => a.anchor).length;
      const sent = attempts.filter((a) => a.status === "sent").length;
      next = `已收到 ${returned} 张修复图，${sent} 次提交待返回。每镜最多修复两次，通过复审后才替换。`;
    }
  } else if (state === "generating") {
    title = "正在生成视频";
    next = "全部镜头生成后，先检查衔接，再合成成片。";
  } else if (state === "rendering") {
    step = 3;
    title = clips === count ? "正在合成成片" : "正在合成节奏预览";
    next = "合成结束后可在这里播放和下载。";
  } else if (state === "done") {
    step = 4;
    tone = "ok";
    title = "成片已完成";
    next = "可播放、下载成片，或选择任一镜头对照原片。";
  } else if (state === "review") {
    step = j.review?.dynamic ? 2 : 1;
    const issues = j.review?.warnings || [];
    const unclear =
      issues.length > 0 && issues.every((w) => w.kind === "unverified");
    title = unclear
      ? "画面看不清，需人工确认"
      : j.preview?.audit
        ? "审片版已生成，AI 复审未通过"
        : "AI 复审未通过";
    next = unclear
      ? "证据不足不会自动重绘或放行，请人工查看对应镜头后再决定。"
      : "已保留现有结果，未通过的镜头不会自动放行或重复提交视频。";
  } else if (state === "checked") {
    title = "视频核对完成";
    next = "可以合成已核对的视频。";
  } else if (state === "ready") {
    title = "分镜已就绪";
    next = "可生成视频，或先看节奏预览。";
  } else if (state === "quote") {
    title = "已识别原片切点";
    next = "下一步分析剧情并绘制分镜，确认前不会调用 Muse。";
  } else {
    title = state === "partial" ? "部分镜头生成失败" : "制作已暂停";
    tone = j.error || state === "partial" ? "error" : "wait";
    next = "已保留已有结果，可从当前进度继续。";
  }
  if (running) {
    tone = "live";
    if (j.pause) {
      tone = "wait";
      title = "正在暂停";
      next = "已发出的请求仍会执行，返回的结果会保留。";
    }
  }
  return { step, title, next, tone, frames, boards, clips, count, running };
}
export function shotStatus(j, i) {
  const s = j.shots[i];
  if (s.failed || /失败|额度不足|暂无可用账号|时长不足/.test(s.stage))
    return "未成功";
  if (s.clip) return "已生成";
  if (
    j.state === "generating" &&
    ["生成中", "已提交", "提交中"].includes(s.stage)
  )
    return s.stage;
  if (s.anchor) return "已绘制";
  if (j.plan) return "已编排";
  return s.strip ? "已抽帧" : "已拆镜";
}
const fmtClock = () =>
  new Date().toLocaleTimeString("zh-CN", { hour12: false });
const roles = {
  product: "商品参考",
  person: "人物参考",
  both: "人物与商品",
  ignore: "未采用",
};
function header(j, p, controls, note) {
  const { step, title, next, tone, frames, boards, clips, count, running } = p;
  const steps = [
    ["解析原片", frames, "已抽帧"],
    ["绘制分镜", boards, "张"],
    ["生成视频", clips, "镜"],
    ["合成导出", null, ""],
  ];
  const warnings = j.review?.warnings || [];
  const repaired = j.repairs?.filter((a) => a.status === "passed") || [];
  return `<div class="mv-heading"><div><div class="mv-kicker">${icon("clapperboard")} 智能复刻 <span>/</span> ${esc(taskTitle(j))}</div>
 <h2 role="status" class="${tone}"><i></i>${title}</h2><p>${next}</p></div>
 <div class="mv-cta"><div>${jump(url(j.video), icon("play") + "查看原片", "mv-original")}${controls}</div>
 ${running && j.state !== "rendering" && !j.pause ? "<small>仅暂停本任务的新请求，已提交的仍会执行并可能计费。</small>" : ""}</div></div>
 <ol class="mv-steps">${steps
   .map(([label, num, unit], i) => {
     const done = step > i && ((i < 3 && num === count) || i === 3),
       now = step === i;
     const desc =
       num === null
         ? done
           ? "已导出"
           : now && running
             ? "合成中"
             : now
               ? "待合成"
               : "未开始"
         : `<b>${num}</b> / ${count} ${unit}`;
     return `<li class="${done ? "ok" : now ? tone : ""}" ${now ? 'aria-current="step"' : ""}><div><strong>${done ? icon("check") : pad(i + 1)} ${label}</strong><span>${desc}</span></div><div class="mv-meter"><i style="width:${done ? 100 : num === null ? 0 : (num / count) * 100}%"></i></div></li>`;
   })
   .join("")}</ol>
 <div class="mv-meta"><span>${j.duration.toFixed(2)} 秒　·　${count} 镜${j.requests ? "　·　" + "计划 " + j.requests + " 段视频" : ""}</span><span id="mvSync"></span></div>
 ${repaired.length ? `<div class="mv-warnings">AI 修复通过${repaired.map((a) => `<button data-focus-shot="${a.index - 1}" title="${esc(a.reason)}">第 ${a.index} 镜 ↗</button>`).join("")}</div>` : ""}
  ${warnings.length ? `<div class="mv-warnings">${j.review.accepted ? "已接受差异" : warnings.every((w) => w.kind === "unverified") ? "证据不足 · 需人工确认" : warnings.some((w) => w.kind === "unverified") ? "AI 发现差异（含需人工确认）" : "AI 发现差异"}${warnings.map((w) => `<button data-focus-shot="${w.index - 1}" title="${esc(w.reason)}">第 ${w.index} 镜${w.kind === "unverified" ? " · 待人工" : ""} ↗</button>`).join("")}</div>` : ""}
 ${note ? `<p role="alert">${esc(note)}</p>` : ""}`;
}
function assets(j, n) {
  const req = Array.isArray(j.requestSeconds)
    && j.requestSeconds.every((v) => Number.isSafeInteger(v) && v >= 5 && v <= 30)
    && (j.requests == null || j.requests === j.requestSeconds.length)
    ? j.requestSeconds
    : [];
  const starts = j.segmentStarts ? [...j.segmentStarts, ...(j.retryCuts || [])].sort((a,b) => a-b) : [];
  const ranges = starts.map((start, i) => {
    const end = starts[i + 1] ?? j.shots.length;
    return "第 " + (start + 1) + (end === start + 1 ? "" : "–" + end) + " 镜 · " + req[i] + " 秒";
  });
  const reqTotal = req.reduce((a, b) => a + b, 0);
  const reqMax = req.length ? Math.max(...req) : 0;
  const sound =
    j.sound === "source"
      ? "原片声音"
      : j.sound === "beat"
        ? "配乐与动作原声"
        : "现场原声";
  return `<h3>任务素材</h3><div class="mv-photos">${j.photos
    .map((id, i) => {
      const role = j.intent?.roles?.[i];
      const label = role
        ? roles[role]
        : j.cast === "auto"
          ? "上传照片"
          : "商品参考";
      return jump(
        url(id),
        `<img src="${url(id)}" alt="${label} ${i + 1}"><span>${pad(i + 1)} · ${label}</span>`,
      );
    })
    .join("")}</div>
 ${j.intent ? `<h4>替换方案</h4><p>${esc(j.intent.target)}</p>` : ""}
 ${j.cutReview ? `<h4>智能拆镜</h4><p>${j.cutReview.starts.length} 个候选镜头 → ${j.cutReview.done ? j.shots.length + " 镜" : "待分析"}</p><details><summary>查看原始切点（秒）</summary><p>${j.cutReview.points.map(x => x.toFixed(2)).join(" · ")}</p></details>` : ""}
 ${j.museReference ? `<h4>Muse 镜头参考 · ${esc(j.museReference.title)}</h4><p>${esc(j.museReference.cue)}</p>` : ""}
 <dl><dt>制片模型</dt><dd>${esc(j.model)}</dd><dt>画面比例</dt><dd>${j.ratio < 0.9 ? "竖屏" : j.ratio > 1.1 ? "横屏" : "方形"}</dd><dt>声音</dt><dd>${j.cast === "auto" && !j.intent ? "自动匹配" : sound}</dd>
 ${ranges.length && ranges.length === req.length ? `<dt>智能分段</dt><dd>分析 ${j.shots.length} 镜 → 合并 ${req.length} 段 → 预计 ${req.length} 次 Muse 请求<small>${esc(ranges.join(" / "))}</small></dd>` : ""}
 ${req.length ? `<dt>申请时长</dt><dd>${req.join(" + ")} = 共 ${reqTotal} 秒${reqMax > 5 ? `<small>最长 ${reqMax} 秒段为整段请求，失败会影响该段覆盖的全部镜头。</small>` : ""}<small>申请时长为提交参数，不等于实际计费。</small></dd>` : ""}</dl>
 ${n.summary ? `<details data-keep="script"><summary>完整剧本 ${icon("chevron-down")}</summary><p>${esc(n.summary)}</p>${n.shots.map((s, i) => (s.line ? `<button data-focus-shot="${i}">${pad(i + 1)}　${esc(s.line)}</button>` : "")).join("")}</details>` : ""}
 <details data-keep="meta"><summary>任务信息 ${icon("chevron-down")}</summary><p>任务 ID<br>${esc(j.id)}</p><p>素材名称<br>${esc(j.name)}</p></details>
 ${n.shots.every((s) => s.anchor) && j.photos.length === 1 ? `<a class="mv-old" href="/series.html?seed=${encodeURIComponent(j.id)}">旧版批量预览 ↗</a>` : ""}`;
}
function list(j, n, i) {
  return n.shots
    .map((s, k) => {
      const status = shotStatus(j, k);
      const warn = !j.review?.accepted && s.warning;
      return `<button type="button" data-shot="${k}" aria-pressed="${k === i}" class="${warn || status === "未成功" ? "wait" : s.clip ? "ok" : s.anchor ? "live" : ""}">
 <b>${pad(k + 1)}</b><span><strong>${esc(s.title || time(s.start))}</strong><small>${s.title ? time(s.start) : (s.end - s.start).toFixed(2) + " 秒"} · ${warn ? "存在差异" : status}</small></span><i></i></button>`;
    })
    .join("");
}
function focus(j, n, i) {
  const s = n.shots[i],
    p = stageInfo(j);
  const original = jump(
    url(j.video) + "#t=" + s.start + "," + s.end,
    icon("play") + "播放此段",
  );
  const changed = s.clip;
  const picture = changed
    ? `<div class="mv-result">
 ${s.clip ? `<div><video preload="metadata" controls playsinline src="${url(s.clip)}${s.range ? "#t=" + s.range : ""}"></video>${jump(url(s.clip) + (s.range ? "#t=" + s.range : ""), "生成片段 ↗")}</div>` : ""}</div>`
    : "";
  return `<div class="mv-focushead"><div><h3>第 ${pad(i + 1)} 镜${s.title ? " · " + esc(s.title) : ""}</h3><small>${time(s.start)} – ${time(s.end)}　/　${(s.end - s.start).toFixed(2)} 秒</small></div>
 <div class="mv-arrows"><button data-shot="${i - 1}" aria-label="上一镜" ${i === 0 ? "disabled" : ""}>${icon("chevron-right")}</button><button data-shot="${i + 1}" aria-label="下一镜" ${i + 1 === n.shots.length ? "disabled" : ""}>${icon("chevron-right")}</button></div></div>
 <div class="mv-refhead"><h4>原片参考帧</h4>${original}</div>
 <div class="mv-frames">${s.strip ? jump(url(s.strip), `<span>首帧</span><span>中帧</span><span>尾帧</span><img src="${url(s.strip)}" alt="第 ${i + 1} 镜首、中、尾三帧">`, "mv-strip") : '<p class="mv-empty">参考帧提取后会显示在这里，也可以先播放原片此段。</p>'}
 ${s.anchor ? jump(url(s.anchor), `<span>改编首帧 ↗</span><img src="${url(s.anchor)}" alt="改编首帧">`, "mv-anchor") : ""}</div>
 ${s.warning ? `<p class="mv-warning">${j.review.accepted ? "已核对" : "AI 检出"} · ${esc(s.warning)}</p>` : ""}
 ${n.warnings?.includes(i + 1) ? '<p class="mv-warning">卖点缺少依据，已隐藏对应台词。</p>' : ""}
 ${
   s.action
     ? `<div class="mv-compare"><div><h4>原片画面</h4><p>${esc(s.source)}</p></div><div><h4>改编动作</h4><p>${esc(s.action)}</p></div></div>
 <div class="mv-line"><strong>台词</strong><p>${esc(s.line || (j.sound === "source" ? "沿用原片声音，未转录对白" : "本镜无新增台词"))}</p></div>`
     : s.strip
       ? `<p class="mv-empty">三帧已提取。${p.running ? "剧本返回后，这里会显示原片动作、改编和台词。" : "完成剧情分析后可查看改编和台词。"}</p>`
       : ""
 }
 ${picture}
 ${s.flow ? `<details data-keep="flow-${i}"><summary>人物与动作衔接 ${icon("chevron-down")}</summary><p>${esc(s.flow.cast)}</p><p>${esc(s.flow.setting)}</p><p>${esc(s.flow.start)} → ${esc(s.flow.end)}</p>${s.seed ? jump(url(s.seed), "上一段尾帧 ↗") : ""}</details>` : ""}
 ${s.prompt ? `<details data-keep="prompt-${i}"><summary>Muse 生成提示词 ${icon("chevron-down")}</summary><p>${esc(s.prompt)}</p></details>` : ""}`;
}

function patch(el, html) {
  if (el._content === html) return;
  const expanded = new Set(
    [...el.querySelectorAll("details[open]")].map((d) => d.dataset.keep),
  );
  const x = el.scrollLeft,
    y = el.scrollTop;
  el.innerHTML = html;
  el._content = html;
  for (const d of el.querySelectorAll("details"))
    d.open = expanded.has(d.dataset.keep);
  el.scrollLeft = x;
  el.scrollTop = y;
}
export function workspace(root) {
  const $ = (s) => root.querySelector(s);
  let j,
    n,
    selected = 0,
    since = 0,
    seen = 0,
    stamp = "",
    signature = "",
    lastChange = 0;
  function updateClock() {
    const sync = $("#mvSync");
    if (!sync || !j) return;
    const live = active(j.state);
    const start = since || seen;
    const secs = Math.max(0, Math.floor((Date.now() - start) / 1000));
    const wait = Date.now() - lastChange;
    sync.textContent =
      (live
        ? (since ? "提交后 " : "本页已跟踪 ") +
          pad(Math.floor(secs / 60)) +
          ":" +
          pad(secs % 60) +
          "　"
        : "") +
      "同步于 " +
      stamp +
      (live && wait > 90000
        ? " · " + Math.floor(wait / 60000) + " 分钟未见新进度"
        : "");
  }
  function show() {
    patch($("#mvList"), list(j, n, selected));
    patch($("#mvFocus"), focus(j, n, selected));
  }
  function select(index, scroll = false) {
    if (!j || !Number.isInteger(index) || !j.shots[index]) return;
    selected = index;
    show();
    const btn = $("#mvList [aria-pressed=true]");
    if (btn) {
      const box = $("#mvList");
      if (box.scrollWidth > box.clientWidth)
        box.scrollLeft =
          btn.offsetLeft - (box.clientWidth - btn.offsetWidth) / 2;
      else if (
        btn.offsetTop < box.scrollTop ||
        btn.offsetTop + btn.offsetHeight > box.scrollTop + box.clientHeight
      )
        box.scrollTop =
          btn.offsetTop - (box.clientHeight - btn.offsetHeight) / 2;
    }
    if (scroll) $("#mvFocus").scrollIntoView({ block: "start" });
  }
  window.addEventListener("resize", () => {
    if (j && !root.hidden && $("#mvList")) select(selected);
  });
  root.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-shot],[data-focus-shot]");
    if (!btn) return;
    const fromList = btn.closest("#mvList");
    const label = btn.getAttribute("aria-label");
    select(
      Number(btn.dataset.shot ?? btn.dataset.focusShot),
      btn.hasAttribute("data-focus-shot"),
    );
    if (fromList)
      $("#mvList [aria-pressed=true]")?.focus({ preventScroll: true });
    else if (label)
      $("#mvFocus [aria-label='" + label + "']")?.focus({
        preventScroll: true,
      });
  });
  root.addEventListener("keydown", (e) => {
    if (
      !e.target.closest("#mvList") ||
      !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)
    )
      return;
    e.preventDefault();
    select(selected + (/Up|Left/.test(e.key) ? -1 : 1));
    $("#mvList [aria-pressed=true]")?.focus({ preventScroll: true });
  });
  return {
    render(job, controls, note) {
      const p = stageInfo(job);
      const initial = !$("#mvList") || j?.id !== job.id || j.shots.length !== job.shots.length;
      if (initial) {
        selected =
          job.state === "review"
            ? (job.review?.warnings?.[0]?.index || 1) - 1
            : 0;
        since = 0;
        seen = Date.now();
        signature = "";
        try {
          since = Number(localStorage["match-start:" + job.id]) || 0;
        } catch {}
        $("#matchGrid").innerHTML =
          '<section class="mv-index"><h3>分镜目录 <small>' +
          p.count +
          ' 镜</small></h3><div id="mvList" aria-label="切换镜头"></div></section><article id="mvFocus"></article><aside id="mvAssets"></aside>';
        $("#matchTop")._content = null;
      }
      j = job;
      n = matchNotes(job);
      const sig = [
        j.state,
        p.frames,
        p.boards,
        p.clips,
        p.title,
        ...j.shots.map((s) => s.stage + "-" + s.progress),
      ].join();
      if (signature !== sig) {
        lastChange = Date.now();
        signature = sig;
      }
      stamp = fmtClock();
      patch($("#matchTop"), header(j, p, controls, note));
      patch($("#mvAssets"), assets(j, n));
      if (initial) select(selected);
      else show();
      updateClock();
    },
    total: () => j?.shots.length || 0,
    review: () => j?.review?.warnings || [],
    tick: updateClock,
  };
}
