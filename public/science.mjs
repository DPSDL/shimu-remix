import { startOrbit, request, prefix } from "./launch.mjs";
const $ = (s) => document.querySelector(s);
const names = {
  queued: "排队中",
  research: "检索与核实出处",
  repairing: "修正剧本",
  blocked: "内容风险待处理",
  writing: "撰写对白",
  checking: "核对剧本依据",
  editing: "独立编剧审核",
  drawing: "绘制分镜",
  review: "核对分镜",
  paused: "已暂停",
  revise: "剧本待改写",
  inspect: "画面待核对",
  audited: "审片确认完成",
  done: "分镜完成",
  unknown: "提交未确认",
};
const terminal = ["blocked", "paused", "revise", "inspect", "audited", "done"];
const media = (id) => "/media/" + encodeURIComponent(id);
const time = (n) => (n / 30).toFixed(2);
function el(parent, tag, text, cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  parent.append(node);
  return node;
}
let files = [],
  urls = [];
function choose(items) {
  if (!items.length) return;
  files = [...items];
  urls.forEach((u) => URL.revokeObjectURL(u));
  urls = files.slice(0, 4).map((f) => URL.createObjectURL(f));
  $("#pics").replaceChildren();
  for (const url of urls) el($("#pics"), "img").src = url;
  $("#caption").textContent = "已选 " + files.length + " 件 · 更换商品";
  $("#create").textContent = "生成 " + files.length + " 集剧本与分镜";
}
$("input").onchange = (e) => choose(e.target.files);
$("#drop").ondragover = (e) => e.preventDefault();
$("#drop").ondrop = (e) => {
  e.preventDefault();
  choose(e.dataTransfer.files);
};
fetch("/models")
  .then((r) => r.json())
  .then(({ models }) => {
    if (!models.length) throw Error();
    models.forEach((m) => $("#model").add(new Option(m, m)));
    $("#model").value = models.includes("gpt-6.3-astra")
      ? "gpt-6.3-astra"
      : models[0];
    $("#create").disabled = false;
  })
  .catch(() => ($("#notice").textContent = "暂时没有可用剧本模型。"));
$("#makerOrbit").onsubmit = async (e) => {
  e.preventDefault();
  if (!files.length) return $("input").click();
  $("#makerOrbit").inert = true;
  try {
    await startOrbit(
      files,
      $("#model").value,
      $("#notice"),
      $("#duration").value,
    );
  } catch (e) {
    $("#notice").textContent = e.message;
    load();
  } finally {
    $("#makerOrbit").inert = false;
  }
};
function download(j) {
  const rows = [
    ["集名", j.play.title],
    ["地点", j.play.setting],
    ["演示", j.play.experiment],
    ["依据", j.play.source.fact, j.play.source.url],
    [
      "镜号",
      "开始秒",
      "结束秒",
      "画面",
      "机位",
      "音效",
      "起句角色",
      "台词",
      "分镜链接",
    ],
  ];
  for (const p of j.play.panels) {
    const t = j.play.dialogue.find((t) => t.shot === p.index);
    rows.push([
      p.index,
      time(p.from),
      time(p.to),
      p.action,
      p.camera,
      p.sfx,
      t?.role,
      t?.line,
      j.panels[p.index - 1]
        ? location.origin + media(j.panels[p.index - 1])
        : "",
    ]);
  }
  const csv = rows
    .map((r) =>
      r
        .map(
          (s) =>
            '"' +
            String(s ?? "")
              .replace(/^(?=\s*[=+@-])/, "'")
              .replaceAll('"', '""') +
            '"',
        )
        .join(","),
    )
    .join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }),
  );
  a.download = j.info.name + "-科普分镜.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const jobs = new Map();
let selected = "",
  timer,
  refreshing = false,
  rev = "";
const target = (j) => j.play?.panels?.length || (j.duration ? null : 22);
const progress = (j) =>
  j.scriptOK || j.panels?.length
    ? (j.panels?.length || 0) + " / " + (target(j) || "–") + " 张"
    : j.phase === "repairing"
      ? "第 " + j.repairs + " / 3 次"
      : j.play?.panels?.length
        ? j.play.panels.length + " 镜"
        : j.duration
          ? j.duration === "auto"
            ? "自动时长"
            : j.duration + " 秒"
          : "";
function show(j) {
  const root = $("#detail");
  const key = [
    j.id,
    j.phase,
    j.stepAt,
    j.pause,
    j.repairs,
    j.scriptOK,
    JSON.stringify(j.scriptIssues),
    j.panels?.length,
    j.error,
    j.info?.name,
    JSON.stringify(j.audit || null),
  ].join("/");
  if (rev === key) return;
  const open = rev.startsWith(j.id)
    ? [...root.querySelectorAll("details:not(.ideas)")].map((d) => d.open)
    : [];
  rev = key;
  root.replaceChildren();
  const top = el(root, "div", null, "row");
  el(top, "h2", j.play?.title || j.info?.name || j.name);
  if (j.play)
    el(top, "button", "下载制作表", "secondary").onclick = () => download(j);
  el(
    root,
    "p",
    [j.model, names[j.phase] || "读取中", progress(j)]
      .filter(Boolean)
      .join("　·　"),
  );
  if (j.stepAt && !terminal.includes(j.phase))
    el(
      root,
      "small",
      "当前步骤开始于 " +
        new Date(j.stepAt).toLocaleTimeString("zh-CN") +
        " · 后台处理中，可关闭页面",
    );
  if (j.error) el(root, "p", j.error, "warn");
  if(j.editorNote) el(root,"p","编剧审核 · "+j.editorNote);
  if(j.creative?.ideas?.length){
   const box=el(root,"details",null,"ideas");el(box,"summary","选题对比 · "+j.creative.choice);
   for(const idea of j.creative.ideas)el(box,"p",idea);
   root.append(box);
  }
  const upgrade =
    !j.duration &&
    !j.scriptOK &&
    !j.panels?.length &&
    !j.sheets?.length &&
    j.info &&
    ["paused", "revise"].includes(j.phase);
  if (upgrade && j.error?.includes("唯一场景"))
    el(
      root,
      "small",
      "旧版把多个字段合并校验，无法确定是哪一项。可用新流程重新安排剧本，无需再上传商品。",
    );
  if (j.duration && j.repairs > 0)
    el(
      root,
      "small",
      "已启动自动修正 " +
        j.repairs +
        " / 3 次" +
        (j.phase === "revise" ? "，需要人工确认是否继续。" : ""),
    );
  const op =
    j.phase === "revise"
      ? "rewrite"
      : j.phase === "paused"
        ? "resume"
        : j.phase === "unknown"
          ? "create"
          : !terminal.includes(j.phase)
            ? "pause"
            : "";
  if (op) {
    const btn = el(
      root,
      "button",
      j.pause && op === "pause"
        ? "等待当前步骤结束"
        : upgrade
          ? "保留商品和资料，自动重排剧本"
          : {
              rewrite: "根据核对意见改写",
              resume: "从断点继续",
              pause: "暂停后续步骤",
              create: "核对并补交原任务",
            }[op],
      "secondary",
    );
    btn.disabled = op === "pause" && j.pause;
    btn.onclick = async () => {
      if (
        op !== "pause" &&
        !confirm(
          upgrade
            ? "复用已核实资料，切换到自动时长，重新写稿并绘制分镜。含独立编剧审核，剧本最多自动修正 3 次，可能计费，不调用 Muse。继续？"
            : j.duration
              ? "继续未完成的步骤，含独立编剧审核，剧本最多自动修正 3 次，文字及图片可能计费，不调用 Muse。继续？"
              : "保留已保存的分镜，继续未完成的任务，可能产生费用。若先前请求超时，请先核对计费记录。继续？",
        )
      )
        return;
      btn.disabled = true;
      try {
        const result = await request({
          id: j.id,
          op,
          duration: upgrade ? "auto" : j.duration,
          photo: j.photo,
          model: j.model,
        });
        for (const field of ["play", "issues", "scriptIssues", "advice"])
          if (!(field in result)) delete j[field];
        Object.assign(j, result);
        j.error = result.error;
        rev = "";
        paint();
        schedule();
      } catch (e) {
        $("#notice").textContent = e.message;
        btn.disabled = false;
      }
    };
  }
  if (j.info && !j.play)
    el(
      root,
      "p",
      "已核对资料 · " + j.info.topics.map((t) => t.fact).join(" / "),
    );
  if (["done", "audited"].includes(j.phase)) filmPanel(root, j);
  if (["inspect", "audited"].includes(j.phase)) auditPanel(root, j);
  for (const w of j.advice || [])
    el(root, "small", "建议 · 第 " + w.index + " 镜 · " + w.reason);
  const issues = [
    ...(j.scriptOK ? [] : j.scriptIssues || []),
    ...(j.issues || []),
  ];
  for (const w of issues)
    el(
      root,
      "p",
      (j.phase === "repairing" ? "正在处理 · " : "") +
        (w.index ? "第 " + w.index + " 镜 · " : "") +
        w.reason,
      "warn",
    );
  if (!j.play) return;
  const play = j.play;
  el(root, "p", "场景 · " + play.setting);
  if (play.experiment) el(root, "p", "演示 · " + play.experiment);
  const src = el(root, "details");
  el(src, "summary", "本集知识点 · " + play.source.fact);
  el(src, "blockquote", play.source.quote);
  const link = el(src, "a", play.source.title + " ↗");
  link.href = play.source.url;
  link.rel = "noopener noreferrer";
  link.target = "_blank";
  el(
    src,
    "small",
    (play.source.editorial ? "　原文核对 " : "　模型核对 ") +
      play.source.checked +
      "，发布前请对照原文",
  );
  for (const t of play.support || []) {
    el(src, "blockquote", t.quote);
    const a = el(src, "a", t.title + " ↗");
    a.href = t.url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
  }
  if (play.layout === "inset")
    el(
      root,
      "p",
      "第 11 镜起右下角固定展示商品原图。演示用于说明原理，不代表该单品的实测表现。",
    );
  src.open = open[0] ?? false;
  const script = el(root, "details");
  el(
    script,
    "summary",
    "完整对白 · " +
      play.words +
      " 字 / " +
      (play.seconds || 51) +
      " 秒 · " +
      play.dialogue.length +
      " 句",
  );
  for (const t of play.dialogue) {
    const line = el(script, "div", null, "line");
    el(line, "small", time(t.from) + "–" + time(t.to));
    el(line, "b", t.role);
    el(line, "span", t.line);
  }
  script.open = open[1] ?? !j.panels.length;
  el(root, "h3", "分镜脚本");
  const board = el(root, "div", null, "board");
  for (const [i, p] of play.panels.entries()) {
    const card = el(board, "div", null, "panel");
    if (j.panels[i]) {
      const a = el(card, "a", null, "frame");
      const pick = j.audit?.shots?.[i + 1]?.pick;
      a.href = media(pick?.image || j.panels[i]);
      a.target = "_blank";
      a.rel = "noopener";
      const image = el(a, "img");
      image.loading = "lazy";
      image.alt = p.cue;
      image.src = a.href;
      if (pick)
        el(
          card,
          "small",
          "首帧已换用第 " + pick.from + " 镜（原图保留）",
          "audit-note",
        );
      if (j.clean?.[i]) {
        const raw = el(card, "a", "查看无字底图 ↗");
        raw.href = media(j.clean[i]);
        raw.rel = "noopener noreferrer";
        raw.target = "_blank";
        raw.style.display = "block";
      }
    }
    el(card, "small", p.phase + "　" + time(p.from) + "–" + time(p.to) + " 秒");
    el(card, "b", String(i + 1).padStart(2, "0") + "　" + p.cue);
    el(card, "span", p.action);
    el(card, "p", p.camera + " · " + p.sfx);
    const t = play.dialogue.findLast((t) => t.shot <= i + 1);
    el(card, "strong", t.role + "　" + (t.shot === i + 1 ? t.line : "接上句"));
  }
}
// ---- 审片模式：inspect 卡住时逐镜确认，可从本任务另一镜换首帧；免费，不调模型 ----
function auditPanel(root, j) {
  const count = target(j);
  const ready =
    j.scriptOK === true &&
    j.clean?.length === count &&
    j.panels?.length === count &&
    j.issues?.length > 0;
  if (!ready) return;
  const box = el(root, "div", null, "audit");
  el(box, "h3", "审片 · " + j.issues.length + " 处画面问题");
  const states = j.audit?.shots || {};
  const confirmed = Array.from(
    { length: count },
    (_, k) => states[k + 1]?.confirmed === true,
  ).filter(Boolean).length;
  el(
    box,
    "p",
    "逐镜核对并明确确认；有问题的镜头可从本任务另一镜选择干净图作首帧。原图、问题记录全部保留，不会改为通过。已确认 " +
      confirmed +
      " / " +
      count +
      "。确认完成后可做免费静帧预览；动态审片须另行确认 Muse 计费，成片标注待复核。",
  );
  const act = async (data, btn) => {
    btn.disabled = true;
    try {
      const result = await request({ id: j.id, ...data });
      Object.assign(j, result);
      j.error = result.error;
      rev = "";
      paint();
    } catch (e) {
      $("#notice").textContent = e.message;
      btn.disabled = false;
    }
  };
  for (let i = 1; i <= count; i++) {
    const issue = j.issues.find((w) => w.index === i);
    const s = states[i];
    const row = el(box, "div", null, "audit-shot" + (issue ? " flagged" : ""));
    const head = el(row, "div", null, "row");
    el(
      head,
      "b",
      "第 " + i + " 镜" + (s?.confirmed ? " · 已确认" : " · 待确认"),
    );
    const thumbs = el(row, "div", null, "audit-thumbs");
    const orig = el(thumbs, "a", null, "frame");
    orig.href = media(j.clean[i - 1]);
    orig.target = "_blank";
    orig.rel = "noopener";
    el(orig, "img").src = orig.href;
    el(thumbs, "small", "原首帧");
    if (s?.pick) {
      const cur = el(thumbs, "a", null, "frame");
      cur.href = media(s.pick.image);
      cur.target = "_blank";
      cur.rel = "noopener";
      el(cur, "img").src = cur.href;
      el(thumbs, "small", "已选第 " + s.pick.from + " 镜");
    }
    if (issue) el(row, "p", issue.reason, "warn");
    const ops = el(row, "div", null, "row");
    const sel = el(ops, "select");
    sel.add(new Option("首帧来源：本镜原图", ""));
    for (let k = 1; k <= count; k++)
      if (k !== i) sel.add(new Option("用第 " + k + " 镜首帧", String(k)));
    if (s?.pick) sel.value = String(s.pick.from);
    sel.onchange = (e) => {
      const v = e.target.value;
      act(
        v
          ? { op: "auditPick", index: i, from: Number(v) }
          : { op: "auditKeep", index: i },
        sel,
      );
    };
    el(
      ops,
      "button",
      s?.confirmed ? "撤销确认" : "确认本镜",
      "secondary",
    ).onclick = (e) =>
      act({ op: "auditConfirm", index: i, confirmed: !s?.confirmed }, e.target);
  }
}
// ---- 51s final cut: paid Muse generation, free dubbing preview, remix ----
// 2.0 连续剧情按“段”提交（每段≤30秒，51秒约2段，末帧衔接），段数≠镜数；
// 旧任务无 videoModel 字段，按经典逐镜恢复，界面上不可切换、不静默回退。
const MUSE2 = "muse-video-2.0";
const filmPrefix = "orbit-film-v1:";
const filmJobs = new Map();
let filmTimer;
const filmRestores = new Map();
const filmStarts = new Set();
const filmNames = {
  queued: "排队中",
  mixing: "合成中",
  paused: "已暂停",
  done: "已完成",
};
const filmRequest = (data) => request(data, "/orbit-film");
let museInfo = { enabled: false, plain: false };
fetch("/models")
  .then((r) => r.json())
  .then((m) => {
    if (m.muse) museInfo = m.muse;
  })
  .catch(() => {});
// Paid generation confirm; a plaintext gateway needs an extra explicit risk
// acknowledgement, and only then is confirmPlain sent to the server.
function confirmPaid(remaining, unit = "镜头") {
  if (
    !confirm(
      "将对 " +
        remaining +
        " 个未完成" +
        unit +
        "提交 Muse 视频生成，按量计费；已提交任务只续查不重复付费。开始？",
    )
  )
    return null;
  if (museInfo.plain && !museInfo.enabled) {
    if (
      !confirm(
        "当前 Muse 网关为明文 HTTP，密钥与素材可能在不安全网络中被窃听。确认承担风险并以明文传输继续？取消则不提交。",
      )
    )
      return null;
    return true;
  }
  return false;
}
function filmSound(f) {
  const r = f.output || f.preview;
  if (!r) return "";
  return (
    (r.sound === "dub"
      ? "配音"
      : r.sound === "mixed"
        ? "配音+已核对原声"
        : "已核对原声") +
    (r.missing ? " · " + r.missing + " 镜分镜补位（非全动态）" : "")
  );
}
function filmShow(root, j) {
  const seconds = j.play?.seconds || 51,
    count = target(j),
    maxSegments = Math.ceil(seconds / 30);
  const f = filmJobs.get(j.id);
  const box = el(root, "div", null, "film");
  const audit = f?.audit || j.phase === "audited";
  el(box, "h3", seconds + " 秒成片" + (audit ? " · 审片（待复核）" : ""));
  if (audit)
    el(
      box,
      "p",
      "审片任务：全部核对意见保留在页面、任务详情、作品名与元数据；成片画面只保留正常广告、AI生成标签与字幕，不烧问题文字。免费预览不调用 Muse；动态生成按实际提交次数计费（2.0 按段、经典按镜），须逐次确认，成片标注待复核。",
      "warn",
    );
  if (!f) {
    const key = filmPrefix + j.id;
    const saved = localStorage.getItem(key);
    let rec = null;
    if (saved) {
      try {
        const r = JSON.parse(saved);
        if (/^[a-f0-9-]{36}$/.test(r?.id)) rec = r;
      } catch {}
    }
    const startRestore = (id) => {
      filmRestores.set(j.id, { id, state: "loading" });
      filmRequest({ op: "status", id })
        .then((result) => {
          filmRestores.delete(j.id);
          filmJobs.set(j.id, result);
          rev = "";
          paint();
          filmSchedule();
        })
        .catch((err) => {
          // 网络/服务错误不删任务号，保留记录只允许重查，避免重复付费。
          filmRestores.set(j.id, { id, state: "error", error: err.message });
          rev = "";
          paint();
        });
    };
    if (rec) {
      const st = filmRestores.get(j.id);
      if (!st) startRestore(rec.id);
      if (filmRestores.get(j.id)?.state === "error") {
        const cur = filmRestores.get(j.id);
        el(
          box,
          "p",
          "成片任务恢复失败：" + cur.error + "。任务号已保留，重查不产生费用。",
          "warn",
        );
        el(box, "button", "重查成片任务（免费）", "primary").onclick = () =>
          startRestore(cur.id);
      } else {
        el(box, "p", "正在恢复上次成片任务，完成前暂不能新建，避免重复计费。");
      }
      return;
    }
    if (saved) {
      // 记录损坏：不自动新建覆盖，用户明确选择后才丢弃并重新开放入口。
      el(
        box,
        "p",
        "本地成片记录损坏，无法自动恢复。若确认没有已提交的成片任务，可丢弃记录后重新新建。",
        "warn",
      );
      el(box, "button", "丢弃损坏记录（不可恢复）", "secondary").onclick = (
        e,
      ) => {
        if (
          !confirm(
            "丢弃后无法找回原任务号；若此前已付费提交，请先核对计费记录。确认丢弃？",
          )
        )
          return;
        localStorage.removeItem(key);
        rev = "";
        paint();
        e.target.disabled = true;
      };
      return;
    }
    // 新任务可选视频模型：2.0 连续剧情（默认）按段计费；经典逐镜按镜计费。
    const chooser = el(box, "fieldset");
    el(chooser, "legend", "视频模型");
    const pick = (value, title, note, checked) => {
      const label = el(chooser, "label");
      const radio = el(label, "input");
      radio.type = "radio";
      radio.name = "videoModel-" + j.id;
      radio.value = value;
      radio.checked = checked;
      const span = el(label, "span", title);
      el(span, "small", note);
      return radio;
    };
    pick(
      MUSE2,
      "Muse Video 2.0 · 连续剧情（默认）",
      maxSegments === 1
        ? "整片一次生成，按 1 段计费。"
        : "最多 2 段（每段 ≤30 秒），末帧衔接，按段计费。",
      true,
    );
    pick(
      "",
      "经典 · 逐镜生成",
      "每镜一次，最多 " + count + " 次，按镜计费。",
      false,
    );
    el(
      box,
      "p",
      "配音预览与重新合成免费；失败不自动重付。创建后模型锁定，不可切换。",
    );
    const row = el(box, "div", null, "row");
    const busy = filmStarts.has(j.id);
    const start = async (btn, op, plain, videoModel) => {
      if (filmStarts.has(j.id)) return;
      filmStarts.add(j.id);
      btn.disabled = true;
      const id = crypto.randomUUID();
      // 先落盘任务号：请求中断后刷新走 status 续查原任务，不再新建付费。
      localStorage.setItem(key, JSON.stringify({ id, created: Date.now() }));
      let created = false;
      try {
        const createdView = await filmRequest({
          op: "create",
          id,
          source: j.id,
          ...(videoModel ? { videoModel } : {}),
        });
        created = true;
        // 付费前核对免费 create 响应：选 2.0 必须确认服务端真的按 2.0 建段。
        // 旧服务会忽略 videoModel 返回逐镜模式，此时绝不 generate（杜绝误发22次）。
        if (op === "generate" && videoModel === MUSE2) {
          const gs = createdView?.segments;
          const valid =
            createdView?.videoModel === MUSE2 &&
            Array.isArray(gs) &&
            gs.length >= 1 &&
            gs.length <= maxSegments &&
            gs.every(
              (g) =>
                Number.isFinite(g.start) &&
                Number.isFinite(g.end) &&
                g.end > g.start &&
                g.end - g.start <= 30.05 &&
                g.fromShot >= 1 &&
                g.toShot <= count &&
                g.fromShot <= g.toShot,
            );
          if (!valid)
            throw Error(
              "服务端未按 Muse Video 2.0 建段（返回的是旧版逐镜模式或段规划无效），已停止付费提交。任务号已保留，不会发出逐镜请求；请确认服务端支持 2.0 后重试，或核对计费记录后改用经典模式。",
            );
        }
        const result = await filmRequest({
          op,
          id,
          ...(plain ? { confirmPlain: true } : {}),
        });
        filmStarts.delete(j.id);
        filmJobs.set(j.id, result);
        rev = "";
        paint();
        filmSchedule();
      } catch (err) {
        filmStarts.delete(j.id);
        $("#notice").textContent = err.message;
        if (created) {
          // 任务已建成，仅后续步骤中断：转恢复重查原任务，不重复付费。
          startRestore(id);
        } else {
          // create 未确认：丢弃未建成的任务号，重新开放入口，避免永久卡死；
          // 若请求实际已达服务端，重提会由用户先核对计费记录再确认。
          localStorage.removeItem(key);
        }
        rev = "";
        paint();
      }
    };
    const chosenModel = () =>
      chooser.querySelector("input:checked")?.value || "";
    const genBtn = el(
      row,
      "button",
      audit ? "生成带标记动态审片（Muse 计费）" : "生成动态成片（Muse 计费）",
      "primary",
    );
    genBtn.disabled = busy;
    genBtn.onclick = async () => {
      const videoModel = chosenModel();
      // 2.0 上限 2 段（每段 ≤30 秒覆盖 51 秒）；实际段数由服务端规划并在状态中展示。
      const plain =
        videoModel === MUSE2
          ? confirmPaid(maxSegments, "剧情段")
          : confirmPaid(count);
      if (plain === null) return;
      await start(genBtn, "generate", plain, videoModel);
    };
    const prevBtn = el(row, "button", "配音预览（免费，静帧）", "secondary");
    prevBtn.disabled = busy;
    prevBtn.onclick = () => start(prevBtn, "preview", false, chosenModel());
    if (busy) el(box, "p", "正在提交成片任务，请勿重复点击。");
    return;
  }
  const segs =
    f.videoModel === MUSE2 && Array.isArray(f.segments) ? f.segments : null;
  const segDone = segs ? segs.filter((g) => g.clip).length : 0;
  // 串行约束：首个失败/未知段之后（不含已完成段）不会被提交，首帧依赖上段末帧。
  const firstBadSeg = segs
    ? segs.findIndex((g) => !g.clip && (g.failed || g.blocked))
    : -1;
  const segBlockedByPrev = firstBadSeg >= 0;
  // 区分“已有 remote 只续查（免费）”与“真正新增付费提交”。
  const shotRemaining = f.shots.filter(
    (s) => !s.clip && !s.failed && !s.blocked,
  ).length;
  const paidConfirm = (unitCount, unit, pollCount) => {
    const msg =
      unitCount > 0
        ? "将新增提交 " +
          unitCount +
          " 个" +
          unit +
          "（Muse 按量计费）" +
          (pollCount
            ? "，另有 " + pollCount + " 个已提交任务只续查、不重复付费"
            : "") +
          "。开始？"
        : "没有新增付费提交，只续查 " +
          pollCount +
          " 个已提交任务，不产生新费用。继续？";
    if (!confirm(msg)) return null;
    if (museInfo.plain && !museInfo.enabled) {
      if (
        !confirm(
          "当前 Muse 网关为明文 HTTP，密钥与素材可能在不安全网络中被窃听。确认承担风险并以明文传输继续？取消则不提交。",
        )
      )
        return null;
      return true;
    }
    return false;
  };
  el(
    box,
    "p",
    [
      filmNames[f.phase] || f.phase,
      segs
        ? "剧情段 " +
          segDone +
          " / " +
          segs.length +
          " 段 · 动态 " +
          f.done +
          " / " +
          f.total +
          " 镜"
        : "动态 " + f.done + " / " + f.total + " 镜",
      filmSound(f),
    ]
      .filter(Boolean)
      .join("　·　"),
  );
  el(
    box,
    "small",
    segs
      ? "视频模型：Muse Video 2.0 · 连续剧情（已锁定，不可切换）。按段计费，段成后切分覆盖对应分镜，缺段静帧补位并标注。"
      : "视频模型：经典 · 逐镜生成（已锁定，不可切换）。每镜一次按量计费。",
    "modelLock",
  );
  if (segs) {
    const list = el(box, "div", null, "segs");
    for (const [i, g] of segs.entries()) {
      const rowSeg = el(
        list,
        "div",
        null,
        "seg" + (g.clip ? " ok" : g.failed || g.blocked ? " bad" : ""),
      );
      el(rowSeg, "b", "段 " + (i + 1));
      el(
        rowSeg,
        "span",
        g.start.toFixed(1) +
          "–" +
          g.end.toFixed(1) +
          " 秒 · " +
          g.seconds.toFixed(1) +
          " 秒 · 第 " +
          g.fromShot +
          "–" +
          g.toShot +
          " 镜",
      );
      el(
        rowSeg,
        "span",
        g.clip
          ? "已完成"
          : g.failed || g.blocked
            ? (g.stage || "未成功") + "（不自动重付）"
            : segBlockedByPrev && i > firstBadSeg
              ? "等待前段（不会提交）"
              : (g.stage || "排队中") + (g.remote ? " · 已提交只续查" : ""),
        "segState",
      );
    }
    el(
      box,
      "small",
      "后段首帧取自上段结尾真实画面，前段未完成不会提交后段；已提交任务继续时只续查，不重复付费。",
    );
    if (segBlockedByPrev)
      el(
        box,
        "p",
        "段 " +
          (firstBadSeg + 1) +
          " 未成功，其后剧情段不会提交；须先重建该段，或直接免费静帧补位合成。",
        "warn",
      );
  }
  if (f.error) el(box, "p", f.error, "warn");
  if (f.auditIssues?.length)
    el(
      box,
      "small",
      "保留核对意见：" +
        f.auditIssues
          .map((w) => "第 " + w.index + " 镜 " + w.reason)
          .join("；"),
    );
  const result = f.output || f.preview;
  if (result) {
    const video = el(box, "video");
    video.controls = true;
    video.preload = "metadata";
    video.src = media(result.id);
    el(
      box,
      "small",
      result.name +
        (result.audit ? " · 待复核（审片）" : "") +
        (result.saved
          ? " · 已存入我的作品"
          : " · 纯静帧预览未入作品库，生成动态后可入库"),
    );
  }
  const row = el(box, "div", null, "row");
  const act = async (data, btn, ask) => {
    if (ask && !confirm(ask)) return;
    btn.disabled = true;
    try {
      const result = await filmRequest({ id: f.id, ...data });
      filmJobs.set(j.id, result);
      rev = "";
      paint();
      filmSchedule();
    } catch (err) {
      $("#notice").textContent = err.message;
      btn.disabled = false;
    }
  };
  if (!["done", "paused"].includes(f.phase))
    el(row, "button", "暂停", "secondary").onclick = (e) =>
      act({ op: "pause" }, e.target);
  const free = f.mode === "preview" || f.mode === "mix";
  if (f.phase === "paused" && free)
    // 免费合成中断：只保留一个免费继续入口，不出现付费按钮。
    el(row, "button", "继续合成（免费）", "primary").onclick = (e) =>
      act(
        { op: "resume" },
        e.target,
        "继续合成，使用已有素材，不产生费用。继续？",
      );
  const idle = ["done", "paused"].includes(f.phase);
  // 暂停的 generate 任务只留一个继续入口；done（含免费预览完成）仍可显式付费生成。
  if (idle && (f.phase === "done" || !free)) {
    // 前段失败会卡住其后所有段：可提交数只算到首个失败段之前。
    let payableSegs = 0,
      pollingSegs = 0;
    if (segs)
      for (const g of segs) {
        if (g.clip) continue;
        if (g.failed || g.blocked) break;
        if (g.remote) pollingSegs++;
        else payableSegs++;
      }
    const newPaid = segs ? payableSegs : shotRemaining;
    const polling = segs ? pollingSegs : 0;
    const unit = segs ? "剧情段" : "镜头";
    if (newPaid || polling) {
      const label =
        f.phase === "paused"
          ? newPaid
            ? "继续生成（新增 " +
              newPaid +
              " " +
              (segs ? "段" : "镜") +
              "计费）"
            : "继续生成（仅续查，免费）"
          : segs && !newPaid && polling
            ? "续查已提交剧情段（免费）"
            : "付费生成剩余 " + newPaid + (segs ? " 段" : " 镜");
      el(row, "button", label, "primary").onclick = (e) => {
        const plain = paidConfirm(newPaid, unit, polling);
        if (plain === null) return;
        act(
          {
            op: f.phase === "paused" ? "resume" : "generate",
            ...(plain ? { confirmPlain: true } : {}),
          },
          e.target,
        );
      };
    }
    if (f.phase === "paused") {
      const failedUnits = segs
        ? segs.filter((g) => (g.failed || g.blocked) && !g.clip)
        : f.shots.filter((s) => (s.failed || s.blocked) && !s.clip);
      if (failedUnits.length) {
        // 重建连带说明：重置失败段后，串行执行会接着提交其后尚未提交的段。
        const firstBad = segs
          ? segs.findIndex((g) => (g.failed || g.blocked) && !g.clip)
          : -1;
        const after = segs
          ? segs.filter((g, i) => i > firstBad && !g.clip && !g.remote).length
          : 0;
        const maxPaid = failedUnits.length + after;
        el(
          row,
          "button",
          segs ? "重建失败剧情段（重新计费）" : "重建失败镜头（重新计费）",
          "secondary",
        ).onclick = (e) =>
          act(
            { op: "resume", retryFailed: true },
            e.target,
            segs
              ? "失败或结果未知的 " +
                  failedUnits.length +
                  " 段将换新任务重新提交" +
                  (after
                    ? "，成功后会连带提交其后 " + after + " 个未提交段"
                    : "") +
                  "，本次最多新增 " +
                  maxPaid +
                  " 段计费。请先核对 Muse 计费记录。确认重建？"
              : "失败或结果未知的镜头将换新任务重新提交，最多 " +
                  maxPaid +
                  " 次按量计费。请先核对 Muse 计费记录。确认重建？",
          );
      }
    }
  }
  if (["done", "paused"].includes(f.phase)) {
    el(row, "button", "配音预览（免费，静帧补位）", "secondary").onclick = (
      e,
    ) => act({ op: "preview" }, e.target);
    el(row, "button", "用已有素材重新合成（免费）", "secondary").onclick = (
      e,
    ) =>
      act(
        { op: "remix", fillFailed: f.done < f.total },
        e.target,
        f.done < f.total
          ? "缺少动态的镜头用分镜静帧补位，成片会标注补位、不冒充全动态。不产生费用。继续？"
          : undefined,
      );
  }
  const failed = f.shots.filter((s) => s.failed || s.blocked);
  if (failed.length)
    el(
      box,
      "small",
      "未成功镜头：" +
        failed.map((s) => s.index).join("、") +
        "（不会自动重新付费）",
    );
  const failedSegs = segs?.filter((g) => g.failed || g.blocked) || [];
  if (failedSegs.length)
    el(
      box,
      "small",
      "未成功剧情段：" +
        failedSegs
          .map((g) => "第 " + g.fromShot + "–" + g.toShot + " 镜段")
          .join("、") +
        "（不自动重付；其后段不会提交，可免费静帧补位）",
    );
}
function filmPanel(root, j) {
  filmShow(root, j);
}
function filmSchedule() {
  clearTimeout(filmTimer);
  if ([...filmJobs.values()].some((f) => !["done", "paused"].includes(f.phase)))
    filmTimer = setTimeout(filmRefresh, 5000);
}
async function filmRefresh() {
  for (const [key, f] of filmJobs) {
    if (["done", "paused"].includes(f.phase)) continue;
    try {
      const result = await filmRequest({ op: "status", id: f.id });
      filmJobs.set(key, result);
    } catch (e) {
      f.error = e.message;
    }
  }
  rev = "";
  paint();
  filmSchedule();
}
function paint() {
  $("#total").textContent = jobs.size + " 集";
  $("#empty").hidden = !!jobs.size;
  for (const [id, j] of jobs) {
    let b = document.getElementById("task" + id);
    if (!b) {
      b = el($("#jobs"), "button", null, "job");
      b.id = "task" + id;
      if (j.photo) el(b, "img").src = media(j.photo);
      const label = el(b, "span");
      el(label, "b");
      el(label, "small");
      b.onclick = () => {
        selected = id;
        history.replaceState(null, "", "#" + id);
        paint();
      };
    }
    b.classList.toggle("active", selected === id);
    b.querySelector("b").textContent = j.info?.name || j.name;
    b.querySelector("small").textContent = [
      names[j.phase] || "读取中",
      progress(j),
    ]
      .filter(Boolean)
      .join(" · ");
  }
  if (jobs.has(selected)) {
    show(jobs.get(selected));
    const current = document.getElementById("task" + selected);
    if (
      current &&
      current.offsetLeft > $("#jobs").scrollLeft + $("#jobs").clientWidth
    )
      $("#jobs").scrollLeft = current.offsetLeft - $("#jobs").offsetLeft;
  }
}
function schedule() {
  clearTimeout(timer);
  if (
    [...jobs.values()].some(
      (j) => !terminal.includes(j.phase) && j.phase !== "unknown",
    )
  )
    timer = setTimeout(refresh, 4500);
}
async function refresh() {
  if (refreshing) return;
  refreshing = true;
  const list = [...jobs.values()].filter(
    (j) => !terminal.includes(j.phase) && j.phase !== "unknown",
  );
  async function poll() {
    while (list.length) {
      const j = list.shift();
      try {
        const result = await request({ op: "status", id: j.id });
        if (!j.photo && result.photo && result.id === j.id) {
          try {
            localStorage.setItem(
              prefix + j.id,
              JSON.stringify({
                name: result.info?.name || j.name,
                created: result.created,
                photo: result.photo,
                model: result.model,
              }),
            );
          } catch {}
        }
        for (const field of ["play", "issues", "scriptIssues", "advice"])
          if (!(field in result)) delete j[field];
        Object.assign(j, result);
        j.error = result.error;
      } catch (e) {
        j.error = e.message;
        if (e.message.includes("未找到任务")) j.phase = "unknown";
      }
    }
  }
  await Promise.all([poll(), poll(), poll()]);
  refreshing = false;
  paint();
  schedule();
}
function load() {
  const hash = location.hash.slice(1);
  const entries = Object.keys(localStorage)
    .filter((k) => k.startsWith(prefix))
    .map((k) => ({
      ...JSON.parse(localStorage[k]),
      id: k.slice(prefix.length),
    }))
    .sort((a, b) => b.created - a.created);
  if (/^[a-f0-9-]{36}$/.test(hash) && !entries.some((j) => j.id === hash))
    entries.unshift({ id: hash, name: "科普短剧" });
  for (const entry of entries)
    if (!jobs.has(entry.id)) jobs.set(entry.id, entry);
  selected = jobs.has(hash) ? hash : entries[0]?.id;
  paint();
  refresh();
}
load();
if (location.hash && jobs.size) $("#tasks").scrollIntoView();
