import { editedProject, renderKinetic } from "./kinetic.mjs";
import { icon } from "./icons.mjs";
import {
  merge,
  view,
  variants,
  project,
  split,
  issues,
  edit,
  srt,
  brief,
  applyScript,
} from "./model.mjs";
import { draw, overlay } from "./art.mjs";
const $ = (q) => document.querySelector(q),
  app = $("#app"),
  dialog = $("dialog");
const esc = (v) =>
  String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const btn = (id, text, cl = "") =>
  '<button type="button" data-id="' +
  id +
  '" class="' +
  cl +
  '">' +
  esc(text) +
  "</button>";
const field = (label, key, val, multi = false) =>
  "<label>" +
  esc(label) +
  (multi
    ? '<textarea id="' + key + '">' + esc(val) + "</textarea>"
    : '<input id="' + key + '" value="' + esc(val) + '">') +
  "</label>";
const time = (t) =>
  String(Math.floor(t / 60)).padStart(2, "0") +
  ":" +
  (t % 60).toFixed(2).padStart(5, "0");
let projects = JSON.parse(localStorage.getItem("remix1") || "null") || [
  project(),
];
const requested = new URLSearchParams(location.search).get("project");
if (requested)
  projects.sort(
    (a, b) => Number(b.id === requested) - Number(a.id === requested),
  );
let p = projects[0],
  k = "A",
  i = 0,
  mode = "故事板",
  history = [],
  future = [],
  timer,
  busy = false,
  playing = false,
  clock = 0,
  frame,
  voice,
  notice;
const items = () => view(p, k),
  cur = () => items()[i],
  duration = () => items().reduce((a, b) => a + b.seconds, 0),
  start = () =>
    items()
      .slice(0, i)
      .reduce((a, b) => a + b.seconds, 0);
function save() {
  projects[0] = p;
  const stored = JSON.parse(localStorage.getItem("remix1") || "[]");
  projects = [p, ...stored.filter((x) => x.id !== p.id)];
  localStorage.setItem("remix1", JSON.stringify(projects));
}
function notify(msg) {
  clearTimeout(timer);
  let el = dialog.open ? $("#message") : $("output");
  el.hidden = false;
  el.textContent = msg;
  timer = setTimeout(() => (el.hidden = true), 4500);
}
function modal(title, html) {
  dialog.innerHTML =
    '<div class="row between"><h2>' +
    esc(title) +
    "</h2>" +
    btn("close", "✕", "flat") +
    "</div>" +
    html +
    '<p id="message" class="gold" hidden></p>';
  dialog.showModal();
}
function stop() {
  playing = false;
  cancelAnimationFrame(frame);
  voice?.pause();
  document.querySelectorAll("video").forEach((v) => v.pause());
  let b = $('[data-id="play"]');
  if (b) {
    b.innerHTML = icon("play");
    b.title = "播放";
    b.setAttribute("aria-label", "播放");
  }
}
function change(fn, repaint = true) {
  stop();
  let prev = structuredClone(p);
  try {
    fn();
    save();
  } catch (e) {
    p = prev;
    projects[0] = p;
    throw e;
  }
  history.push(prev);
  if (history.length > 60) history.shift();
  future = [];
  if (repaint) render();
}
function currentFile(f) {
  return "/media/" + encodeURIComponent(f.id);
}
function visual(s, n, ref = false, small = false) {
  let f = ref ? p.ref : s.clip;
  if (!f && p.ref && small) {
    f = p.ref;
    ref = true;
  }
  if (!f)
    return p.ref
      ? '<div class="empty">' +
          tool("clip", "image-plus", "添加新片画面") +
          "</div>"
      : '<canvas width="360" height="640" data-art="' +
          n +
          '" data-alt="' +
          ref +
          '"></canvas>';
  if (f.kind === "image")
    return '<img alt="镜头素材" src="' + currentFile(f) + '">';
  return (
    "<video playsinline " +
    (ref || small ? "muted" : "") +
    ' preload="metadata" ' +
    (ref ? "data-ref " : "") +
    'src="' +
    currentFile(f) +
    "#t=" +
    (ref ? s.start : 0) +
    '"></video>'
  );
}
let focusView = false,
  drag = null;
const tool = (id, glyph, label, style = "", compact = false) =>
  `<button data-id="${id}" title="${esc(label)}" aria-label="${esc(label)}" class="${style}">${icon(glyph)}${compact ? "" : esc(label)}</button>`;
const two = (n) => String(n).padStart(2, "0");
function board(a) {
  const tick = Math.max(1, Math.ceil(duration() / 8));
  return `<div class="tracks" style="min-width:${Math.max(530, a.length * 104)}px">
<div class="ruler">${Array.from({ length: Math.ceil(duration() / tick) }, (_, n) => `<small style="left:${(100 * tick * n) / duration()}%">${time(n * tick).slice(0, 5)}</small>`).join("")}</div>
<div class="track">${a
    .map((x, n) => {
      const v = visual(x, n, mode === "原片拆解", true);
      const count =
        x.clip?.kind === "video" || (p.ref && (!x.clip || mode === "原片拆解"))
          ? 1
          : Math.max(1, Math.round((x.seconds / duration()) * 16));
      const out = `<button data-id="s${n}" class="${i === n ? "on" : ""}" style="flex:${x.seconds}" title="${esc(x.title)}"><div class="strip">${v.repeat(count)}</div><b>${two(n + 1)}　${x.seconds}s</b></button>`;
      return out;
    })
    .join(
      "",
    )}</div><div class="captions">${a.map((s, n) => `<button data-id="s${n}" style="flex:${s.seconds}" class="${s.line ? "" : "silent"}"><span>${esc(s.line || "无对白")}</span></button>`).join("")}</div>
<div class="cursor" style="left:${(clock / duration()) * 100}%"></div><input id="seek" aria-label="拖动定位" type="range" min="0" step=".01" max="${duration()}" value="${clock}"></div>`;
}
function render() {
  const a = items(),
    s = cur(),
    ready = a.filter((x) => !issues(x, p.drama).length).length;
  const orig = mode === "原片拆解",
    both = mode === "改编对照";
  const shared = variants.every((v) => !p.branches[v][i]);
  const views = (both ? [true, false] : [orig])
    .map(
      (ref) =>
        `<div class="screen">${visual(s, i, ref)}<em>${ref ? (p.ref ? "原片" : "参考示意") : s.clip ? "新片 " + k : p.ref ? "待补画面" : "示例分镜"}</em>${ref ? "" : "<strong>" + esc(s.line) + "</strong>"}</div>`,
    )
    .join("");
  app.classList.toggle("focus", focusView);
  app.innerHTML = `<header>
<div class="brand row"><a href="/" class="row" style="color:inherit;text-decoration:none" title="返回爆款复刻"><svg width="32" height="32" viewBox="0 0 32 32" fill="none"><path d="M5 4h12l-6 11H0zM21 4h10L19 28H8z" fill="#b8a4ff"/><path d="M1 19h7l-5 9H1zM26 17l5 11H20z" fill="#eee7ff"/></svg><b>拾幕</b></a><span>/</span><button class="flat project" data-id="projects"><span>${esc(p.name)}</span>${icon("chevron-down")}</button></div>
<nav>${["原片拆解", "改编对照", "故事板", "复盘"].map((m, n) => tool(n === 3 ? "review" : "mode" + n, ["scan-line", "columns-2", "clapperboard", "chart-no-axes-column"][n], m, mode === m ? "active" : "")).join("")}</nav>
<div class="row actions"><small title="已保存到本机">${icon("cloud-check")}</small>${tool("new", "upload", "导入参考片")}${tool("export", "arrow-up-from-line", "导出", "primary")}</div></header>
<div class="workspace">
<aside><div class="row between heading"><h2>${orig ? "参考段落" : "镜头列表"} <sup>${two(a.length)}</sup></h2>${tool("brief", "settings-2", "创作设定", "flat", true)}</div>
<div class="list">${a.map((x, n) => `<button data-id="s${n}" class="shot ${i === n ? "on" : ""}"><div class="thumb">${visual(x, n, orig, true)}<code>${x.seconds}s</code></div><div class="shottext"><small>SHOT ${two(n + 1)} ${x.locked ? icon("lock") : ""}</small><strong>${esc(x.title)}</strong><span class="${x.approved ? "ok" : ""}">${x.approved ? "已确认" : x.clip ? "待检查" : p.ref ? "待补画面" : "示例分镜"}</span></div></button>`).join("")}</div>
<div class="shelf">${tool("split", "scissors", "拆分")}${i < a.length - 1 ? tool("merge", "combine", "合并") : ""}</div>
<div class="asideEnd">${tool("gpt", "sparkles", "GPT 改编稿", "tint full")}</div></aside>
<section class="stage">
<div class="row between subbar"><span class="row">${icon("monitor-play")}${orig ? "原片预览" : both ? "原片 / 新片" : "成片预览"} <code>9:16</code></span><div class="row"><small>版本</small><div class="variant">${variants.map((v) => btn("v" + v, v, v === k ? "on" : "")).join("")}</div></div></div>
<div class="views">${views}</div>
<div class="player"><div><code id="elapsed">${time(clock)}</code> <small>/</small> <code id="total">${time(duration())}</code></div>
<div class="row">${tool("prev", "skip-back", "上一镜", "flat", true)}${tool("play", playing ? "pause" : "play", playing ? "暂停" : "播放", "round", true)}${tool("next", "skip-forward", "下一镜", "flat", true)}</div>${tool("wide", focusView ? "minimize" : "maximize", focusView ? "恢复面板" : "放大预览", "flat", true)}</div></section>
<article><div class="heading row between"><h2>${orig ? "拆解笔记" : "镜头编辑"} <sup>${two(i + 1)}</sup></h2>${tool("lock", s.locked ? "lock" : "lock-open", s.locked ? "已锁定" : "锁定", s.locked ? "tint" : "flat")}</div>
<div class="inspector">
<div class="row between meta"><small>原片　${time(s.start)} – ${time(s.end)}</small><small id="scope">${shared ? "三版共用" : k + " 版独立"}</small></div>
<div class="pair">${field("剧情作用", "title", s.title)}${field("时长 (s)", "seconds", s.seconds)}</div>
${orig || both ? field("原片观察与口播", "source", s.source, true) : ""}
${
  orig
    ? "<p>记下这段发生了什么，哪些冲突和节奏值得保留。</p>" +
      tool("mode1", "columns-2", "开始改编对照", "primary full")
    : `
<div class="prompt">${field("画面描述", "action", s.action, true)}${tool("prompt", "copy", "复制 Muse 提示词", "flat", true)}</div>
${field("对白与字幕", "line", s.line)}
${!p.drama ? field("商品依据", "proof", s.proof) : ""}
<div class="row between fileheading"><h3>镜头素材</h3>${tool("sync", "refresh-cw", "同步三版", "flat")}</div>
<div class="shelf">${tool("clip", "image-plus", s.clip ? "替换画面" : "添加画面")}${tool("voice", "mic", s.voice ? "替换配音" : "添加配音")}</div>
${["clip", "voice"].map((m) => (s[m] ? '<div class="row between"><small>' + esc(s[m].name) + " " + (s[m].duration ? time(s[m].duration) : "") + "</small>" + btn("remove" + m, "移除", "flat") + "</div>" : "")).join("")}
`
}</div>
${orig ? "" : `<div class="approve"><p>${esc(issues(s, p.drama).join(" · ") || "已通过检查")}</p>${tool("approve", "check", s.approved ? "取消确认" : "确认此镜头", "full " + (s.approved ? "tint" : ""))}</div>`}</article>
</div>
<section class="timeline"><div class="row between"><div class="row"><h2>时间线</h2><small id="count">${ready} / ${a.length} 已确认</small><i></i>${tool("undo", "undo-2", "撤销", "flat", true)}${tool("redo", "redo-2", "重做", "flat", true)}</div><div class="row">${tool("srt", "download", "导出字幕", "flat")}</div></div>
<div class="rail"><div class="legend"><span>${icon("video")}画面</span><span>${icon("captions")}字幕</span></div><div class="scroller">${board(a)}</div></div></section>`;
  paint();
  document
    .querySelectorAll("article input,article textarea")
    .forEach((el) => (el.disabled = s.locked));
  const selected = $(".shot.on"),
    list = $(".list");
  if (list.scrollWidth > list.clientWidth)
    list.scrollLeft = selected.offsetLeft - 10;
  if (selected.offsetTop + selected.offsetHeight > list.clientHeight)
    list.scrollTop = selected.offsetTop - 8;
  const scroller = $(".scroller"),
    active = $(".track .on");
  if (!drag && active.offsetLeft + active.offsetWidth > scroller.clientWidth)
    scroller.scrollLeft = active.offsetLeft;
}
function paint() {
  document
    .querySelectorAll("canvas[data-art]")
    .forEach((c) => draw(c, +c.dataset.art, c.dataset.alt === "true"));
  const ph = $("#proof");
  if (ph) ph.placeholder = "填写来源，无商品时填“无”";
}
function seek(t) {
  clock = Math.min(duration() - 0.001, Math.max(0, t));
  let n = 0,
    delta = clock,
    a = items();
  while (n < a.length - 1 && delta >= a[n].seconds) {
    delta -= a[n++].seconds;
  }
  if (n !== i) {
    i = n;
    render();
  }
  voice?.pause();
  voice =
    mode !== "原片拆解" && cur().voice
      ? new Audio(currentFile(cur().voice))
      : null;
  document.querySelectorAll(".screen video").forEach((v) => {
    v.muted = mode !== "原片拆解" && (!!voice || v.hasAttribute("data-ref"));
    v.currentTime = v.hasAttribute("data-ref")
      ? Math.min(cur().end - 0.001, cur().start + delta)
      : delta;
    if (playing) v.play().catch(() => {});
  });
  if (voice) {
    voice.currentTime = delta;
    if (playing) voice.play().catch(() => {});
  }
  $(".cursor").style.left = (100 * clock) / duration() + "%";
  $("#seek").value = clock;
  if (playing) {
    const sc = $(".scroller"),
      x = $(".cursor").offsetLeft;
    if (x < sc.scrollLeft || x > sc.scrollLeft + sc.clientWidth - 10)
      sc.scrollLeft = Math.max(0, x - 60);
  }
  $("#elapsed").textContent = time(clock);
}
function play() {
  if (playing) return stop();
  render();
  playing = true;
  if (clock >= duration() - 0.02) clock = 0;
  const base = performance.now() - clock * 1000;
  seek(clock);
  const b = $("[data-id=play]");
  b.innerHTML = icon("pause");
  b.title = "暂停";
  b.setAttribute("aria-label", "暂停");
  function tick(now) {
    if (!playing) return;
    clock = (now - base) / 1000;
    if (clock >= duration()) {
      stop();
      seek(duration());
      return;
    }
    if (clock >= start() + cur().seconds) seek(clock);
    const ref = $(".screen video[data-ref]");
    if (ref && ref.currentTime >= cur().end) ref.pause();
    $("#elapsed").textContent = time(clock);
    $(".cursor").style.left = (100 * clock) / duration() + "%";
    $("#seek").value = clock;
    if (playing) {
      const sc = $(".scroller"),
        x = $(".cursor").offsetLeft;
      if (x < sc.scrollLeft || x > sc.scrollLeft + sc.clientWidth - 10)
        sc.scrollLeft = Math.max(0, x - 60);
    }
    frame = requestAnimationFrame(tick);
  }
  frame = requestAnimationFrame(tick);
}
async function post(path, body) {
  const res = await fetch(path, {
    method: "POST",
    body,
    headers: { "x-shimu": "1" },
  });
  if (!res.ok) throw Error(await res.text());
  return res.json();
}
function download(url, name) {
  const a = document.createElement("a");
  a.href = url;
  a.download = p.name + "-" + k + "-" + name;
  a.click();
}
function textFile(text, name) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  download(url, name);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function openProject(next) {
  focusView = false;
  projects = [next, ...projects.filter((x) => x.id !== next.id)];
  p = next;
  k = "A";
  i = clock = 0;
  history = [];
  future = [];
  mode = p.ref ? "原片拆解" : "故事板";
  save();
  dialog.close();
  render();
}
async function upload(type) {
  const file = $("#file").files[0];
  if (!file || file.size > 320 * 1024 ** 2)
    throw Error("请选择不超过 320 MB 的文件");
  const drama = $("#drama")?.checked;
  const notes = $("#seed")?.value;
  const ext = file.name.split(".").pop().toLowerCase();
  const data = await post(
    "/upload?ext=" +
      encodeURIComponent(ext) +
      (type === "ref" ? "&detect=1" : ""),
    file,
  );
  data.name = file.name;
  if (type === "ref") {
    let next = project(data, drama);
    next.brief = notes || "";
    openProject(next);
  } else {
    if ((data.kind === "audio") !== (type === "voice"))
      throw Error("请选择匹配的文件格式");
    change(() => edit(p, k, i, { [type]: data }));
    dialog.close();
    mode = "故事板";
    clock = start();
    render();
  }
}
function audit() {
  return items().flatMap((s, n) => {
    const list = issues(s, p.drama);
    return list.length ? ["镜头 " + (n + 1) + " · " + list.join(" / ")] : [];
  });
}
async function exportFilm(draft) {
  if (!draft && audit().length) throw Error("仍有未确认镜头");
  const data = items().map((s, n) => {
    const tooShort = s.clip?.duration && s.clip.duration + 0.04 < s.seconds;
    const clip = tooShort ? null : s.clip;
    return {
      clip: clip?.id,
      voice: s.voice?.id,
      seconds: s.seconds,
      overlay: overlay({ ...s, clip }, n, draft, !p.ref),
    };
  });
  const { id } = await post("/render", JSON.stringify(data));
  saveExport(id, draft ? "审片稿.mp4" : "正式版.mp4");
}
function saveExport(id, title) {
  const name = p.name + "-" + k + "-" + title;
  const films = JSON.parse(localStorage.films || "[]");
  films.unshift({
    id,
    name,
    at: new Date().toLocaleString(),
    snapshot: structuredClone(p),
  });
  try {
    localStorage.films = JSON.stringify(films.slice(0, 12));
  } catch {
    notify("成片已生成，本机历史空间不足");
  }
  modal(
    "已导出",
    '<video controls style="width:100%;max-height:50vh" src="/media/' +
      id +
      '"></video><p><a href="/media/' +
      id +
      '" download="' +
      esc(name) +
      '">下载 ' +
      esc(name) +
      "</a></p>",
  );
}
function showStats() {
  modal(
    "开头复盘 · " + (p.drama ? "续看" : "成交"),
    "<p>手填同一时间窗的数据。留空代表未验证。记录绑定当前稿，改稿后请重新核对。</p>" +
      variants
        .map((v) => {
          const x = p.stats[v];
          return (
            "<h3>" +
            v +
            "　" +
            esc(view(p, v)[0].title) +
            '</h3><div class="grid">' +
            [
              "曝光",
              "3 秒播放",
              p.drama ? "下一集观看" : "付款订单",
              "花费（元）",
            ]
              .map((l, j) => field(l, v + j, x[j] ?? ""))
              .join("") +
            "</div><p>" +
            (+x[0] > 0 && x[2] !== "" && x[2] != null
              ? "每千次曝光" +
                (p.drama ? "续看 " : "付款 ") +
                ((1000 * x[2]) / x[0]).toFixed(2)
              : "待验证") +
            "</p>"
          );
        })
        .join("") +
      btn("stats", "保存并计算", "primary") +
      btn("template", "保存结构模板"),
  );
}
async function act(id) {
  if (id === "play") return play();
  if (id === "wide") {
    stop();
    focusView = !focusView;
    render();
    seek(clock);
    return;
  }
  stop();

  if (id === "next" || id === "prev")
    id =
      "s" +
      Math.max(0, Math.min(items().length - 1, i + (id === "next" ? 1 : -1)));
  if (/^s\d+$/.test(id)) {
    i = +id.slice(1);
    clock = start();
    render();
    return;
  }
  if (/^mode/.test(id)) {
    focusView = false;
    mode = ["原片拆解", "改编对照", "故事板"][+id.at(-1)];
    clock = start();
    render();
    return;
  }
  if (/^v[ABC]$/.test(id)) {
    k = id[1];
    i = clock = 0;
    render();
    return;
  }
  if (/^project\d/.test(id)) return openProject(projects[+id.slice(7)]);
  if (/^restore\d/.test(id)) {
    let x = JSON.parse(localStorage.films)[+id.slice(7)].snapshot;
    x.id = crypto.randomUUID();
    x.name += " · 恢复";
    return openProject(x);
  }
  if (id === "undo" || id === "redo") {
    let [src, dest] = id === "undo" ? [history, future] : [future, history];
    if (!src.length) return notify("暂无可恢复的操作");
    dest.push(p);
    p = src.pop();
    i = Math.min(i, p.shots.length - 1);
    clock = start();
    save();
    render();
    return;
  }
  const s = cur();
  switch (id) {
    case "close":
      dialog.close();
      break;
    case "new":
    case "clip":
    case "voice": {
      if (id !== "new" && s.locked) throw Error("请先解锁");
      const ref = id === "new";
      modal(
        ref ? "从参考片创作" : id === "clip" ? "选择图片或视频" : "导入配音",
        "<p>" +
          (ref
            ? "选择有权使用的 1–360 秒视频。先检查切点，再改写剧本。"
            : "仅应用到当前版本。视频从头截取，配音替代视频原声。") +
          '</p><input type="file" id="file" accept="' +
          (ref
            ? ".mp4,.mov,.webm"
            : id === "clip"
              ? ".png,.jpg,.jpeg,.webp,.mp4,.mov,.webm"
              : ".mp3,.wav,.m4a") +
          '">' +
          (ref
            ? field(
                "新片目标 · 商品、角色和已确认卖点（可选）",
                "seed",
                "",
                true,
              ) +
              '<label><input type="checkbox" id="drama"> 纯短剧模式（默认剧情带货）</label>'
            : "") +
          btn(
            "up" + (ref ? "ref" : id),
            ref ? "检测切点并新建项目" : "应用素材",
            "primary",
          ),
      );
      break;
    }
    case "upref":
    case "upclip":
    case "upvoice":
      await upload(id.slice(2));
      break;
    case "removeclip":
    case "removevoice":
      change(() => edit(p, k, i, { [id.slice(6)]: null }));
      break;
    case "projects":
      modal(
        "本机项目",
        projects.map((x, n) => btn("project" + n, x.name, "full")).join("") +
          btn("sample", "新建示例") +
          btn("reuse", "用当前结构新建") +
          "<hr><h3>最近导出 · 恢复为副本</h3>" +
          JSON.parse(localStorage.films || "[]")
            .map(
              (x, n) =>
                '<p><a href="/media/' +
                encodeURIComponent(x.id) +
                '" download="' +
                esc(x.name) +
                '">' +
                esc(x.name) +
                "</a> " +
                esc(x.at) +
                btn("restore" + n, "恢复") +
                "</p>",
            )
            .join(""),
      );
      break;
    case "reuse": {
      const next = project(p.ref, p.drama);
      next.name = "新作 · " + p.name;
      next.brief = "";
      next.shots = items().map((s) => ({
        ...s,
        clip: null,
        voice: null,
        action: "",
        line: "",
        source: "",
        proof: "",
        locked: false,
        approved: false,
      }));
      for (const v of variants) next.branches[v] = { 0: { ...next.shots[0] } };
      openProject(next);
      break;
    }
    case "sample":
      openProject(project());
      break;
    case "brief":
      modal(
        "创作设定",
        field("项目名称", "name", p.name) +
          field(
            p.drama ? "人物、目标、伏笔" : "商品事实、角色、场景与禁用表达",
            "notes",
            p.brief,
            true,
          ) +
          btn("settings", "保存", "primary"),
      );
      break;
    case "settings":
      change(() => {
        p.name = $("#name").value || p.name;
        if (p.brief !== $("#notes").value) {
          p.brief = $("#notes").value;
          for (const x of [
            ...p.shots,
            ...variants.flatMap((v) => Object.values(p.branches[v])),
          ])
            x.approved = false;
        }
      });
      dialog.close();
      break;
    case "merge":
      if (confirm("合并三个版本的当前段和下一段？保留两段文字，可撤销。"))
        change(() => {
          merge(p, i);
          clock = start();
        });
      break;
    case "split":
      modal(
        "拆分原片段落",
        field(
          "切点（原片秒数）",
          "cut",
          +(
            s.start +
            (clock > start() && clock - start() < s.end - s.start
              ? clock - start()
              : (s.end - s.start) / 2)
          ).toFixed(3),
        ) +
          "<p>同步拆分所有版本，前段保留素材，后段留空，两段时长恢复为原片长度。</p>" +
          btn("doSplit", "确认拆分", "primary"),
      );
      break;
    case "doSplit":
      change(() => {
        split(p, i, Number($("#cut").value));
        clock = start();
      });
      dialog.close();
      break;
    case "lock":
      change(() => edit(p, k, i, { locked: !s.locked }));
      break;
    case "approve":
      if (!s.approved && issues({ ...s, approved: true }, p.drama).length)
        throw Error("请先补齐素材和说明");
      if (
        !s.approved &&
        !confirm("已核对素材使用范围、商品或剧情事实、音画与字幕？")
      )
        return;
      change(() => edit(p, k, i, { approved: !s.approved }));
      break;
    case "sync":
      if (confirm("将本镜头画面、台词、时长和素材覆盖到三版？之后需重新确认。"))
        change(() => edit(p, k, i, {}, true));
      break;
    case "prompt":
      await navigator.clipboard.writeText(
        [p.brief, s.action, s.seconds + " 秒，竖屏 9:16", s.line].join("\n"),
      );
      notify("已复制 Muse 提示词");
      break;
    case "sheet":
      await contactSheet();
      break;
    case "gpt":
      modal(
        "GPT 改编稿",
        "<p>复制到 GPT，再粘贴回复。仅更新当前版本未锁定的段落。不会自动请求模型。</p>" +
          (p.ref ? btn("sheet", "下载原片关键帧图（供 GPT 看图）") : "") +
          field("改编任务", "task", brief(p, k), true) +
          btn("copy", "复制任务") +
          field("粘贴 JSON 数组", "reply", "", true) +
          btn("script", "应用到当前版本", "primary"),
      );
      break;
    case "copy":
      await navigator.clipboard.writeText($("#task").value);
      notify("已复制");
      break;
    case "script":
      change(() =>
        applyScript(
          p,
          k,
          $("#reply")
            .value.trim()
            .replace(/^`{3}(json)?|`{3}$/g, ""),
        ),
      );
      dialog.close();
      mode = "改编对照";
      render();
      break;
    case "srt":
      if (!srt(items())) throw Error("请先填写对白");
      textFile(srt(items()), "字幕.srt");
      break;
    case "export":
      modal(
        "导出 " + k + " 版 · " + time(duration()),
        "<p>竖屏 720 × 1280，含字幕。审片稿带标记，缺失或过短的画面用占位代替，配音按镜头长度截取。</p>" +
          audit()
            .map((x) => "<p>" + esc(x) + "</p>")
            .join("") +
          (p.rhythm
            ? "<p>卡点版保留模板和配乐，按当前镜头时间换图。常规导出不带动效。</p>" +
              btn("kinetic", "导出卡点样片", "primary")
            : "") +
          btn("draft", "导出审片稿", audit().length ? "primary" : "") +
          (!audit().length ? btn("final", "导出正式版", "primary") : ""),
      );
      break;
    case "kinetic": {
      const edit = editedProject(p, items());
      modal("正在制作卡点样片", "<progress max=100 value=0></progress>");
      const result = await renderKinetic(edit, {
        post,
        progress: (n) => {
          const bar = dialog.querySelector("progress");
          if (bar) bar.value = n;
        },
      });
      saveExport(result.id, "卡点样片.mp4");
      break;
    }
    case "draft":
    case "final":
      await exportFilm(id === "draft");
      break;
    case "review":
      showStats();
      break;
    case "stats":
      change(() => {
        for (const v of variants)
          for (let n = 0; n < 4; n++) {
            const val = $("#" + v + n).value.trim();
            if (val && (!Number.isFinite(+val) || +val < 0))
              throw Error("请输入非负数字");
            p.stats[v][n] = val;
          }
      }, false);
      showStats();
      break;
    case "template":
      textFile(
        JSON.stringify(
          items().map((s) => ({
            title: s.title,
            ratio: s.seconds / duration(),
          })),
          null,
          2,
        ),
        "结构.json",
      );
      break;
  }
}
document.addEventListener("click", async (ev) => {
  const b = ev.target.closest("button[data-id]");
  if (!b || busy) return;
  busy = true;
  const pending = /^(upref|upvoice|upclip|draft|final)$/.test(b.dataset.id);
  const old = b.textContent;
  if (pending) {
    b.disabled = true;
    b.textContent = "本机处理中…";
  }
  try {
    await act(b.dataset.id);
  } catch (e) {
    notify(e.message);
  } finally {
    busy = false;
    if (pending) {
      b.disabled = false;
      b.textContent = old;
    }
  }
});
dialog.addEventListener("cancel", (e) => {
  if (busy) e.preventDefault();
});
app.addEventListener("change", (e) => {
  let el = e.target;
  if (!el.closest("article")) return;
  try {
    change(() => {
      edit(p, k, i, {
        [el.id]: el.id === "seconds" ? Number(el.value) : el.value,
      });
      clock = start();
    }, false);
    const a = cur();
    $(".shot.on strong").textContent = a.title;
    const flag = $(".shot.on .shottext span");
    flag.classList.remove("ok");
    flag.textContent = a.clip ? "待检查" : p.ref ? "待补画面" : "示例分镜";

    $(".shot.on code").textContent = a.seconds + "s";
    $(".scroller").innerHTML = board(items());
    paint();
    $("#scope").textContent = k + " 版独立";
    if ($(".approve p")) {
      $(".approve p").textContent =
        issues(a, p.drama).join(" · ") || "已通过检查";
      $("[data-id=approve]").innerHTML = icon("check") + "确认此镜头";
    }
    $("#count").textContent =
      items().filter((x) => !issues(x, p.drama).length).length +
      " / " +
      items().length +
      " 已确认";
    $("#total").textContent = time(duration());
    $("#elapsed").textContent = time(clock);
    const line = $(".screen:last-child strong");
    if (line) line.textContent = a.line;
  } catch (e) {
    notify(e.message);
    el.value = cur()[el.id];
  }
});
app.addEventListener("input", (e) => {
  if (e.target.id === "seek") {
    stop();
    seek(+e.target.value);
  }
});
document.addEventListener("keydown", (e) => {
  if (
    busy ||
    dialog.open ||
    e.target.closest("textarea,input,select,[contenteditable]")
  )
    return;
  if (e.key === "Escape" && focusView) act("wide");
  if (e.code === "Space" && !e.target.closest("button")) {
    e.preventDefault();
    play();
  }
  if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
    e.preventDefault();
    act(e.key === "ArrowRight" ? "next" : "prev");
  }
});
app.addEventListener("pointerdown", (e) => {
  if (e.target.id !== "seek") return;
  e.preventDefault();
  const box = e.target.getBoundingClientRect();
  drag = {
    left: box.left,
    width: box.width,
    scroll: $(".scroller").scrollLeft,
  };
  app.setPointerCapture(e.pointerId);
  stop();
  dragTo(e.clientX);
});
function dragTo(x) {
  seek(((x - drag.left) / drag.width) * duration());
  $(".scroller").scrollLeft = drag.scroll;
}
app.addEventListener("pointermove", (e) => {
  if (drag) dragTo(e.clientX);
});
app.addEventListener("lostpointercapture", () => {
  drag = null;
});
save();
render();

async function contactSheet() {
  const a = items(),
    v = document.createElement("video");
  v.muted = true;
  v.preload = "auto";
  function wait(name) {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(Error("无法抽帧，请使用浏览器支持的 MP4")),
        15000,
      );
      v.addEventListener(
        name,
        () => {
          clearTimeout(timeout);
          resolve();
        },
        { once: true },
      );
    });
  }
  const ready = wait("loadedmetadata");
  v.src = currentFile(p.ref);
  await ready;
  const c = document.createElement("canvas");
  c.width = 1440;
  c.height = 360 * Math.ceil(a.length / 5);
  const g = c.getContext("2d");
  g.fillStyle = "#121418";
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = "#fff";
  g.font = "19px sans-serif";
  for (const [n, s] of a.entries()) {
    const frameReady = wait("seeked");
    v.currentTime = (s.start + s.end) / 2;
    await frameReady;
    const scale = Math.min(280 / v.videoWidth, 310 / v.videoHeight),
      w = v.videoWidth * scale,
      h = v.videoHeight * scale;
    const x = (n % 5) * 288,
      y = Math.floor(n / 5) * 360;
    g.drawImage(v, x + (288 - w) / 2, y + (310 - h) / 2, w, h);
    g.fillText(
      n + 1 + "   " + time(s.start) + " – " + time(s.end),
      x + 8,
      y + 339,
    );
  }
  download(c.toDataURL("image/jpeg", 0.85), "原片关键帧.jpg");
}
