import { startOrbit, request, prefix } from "./launch.mjs";
const $ = (s) => document.querySelector(s);
const names = {
  queued: "排队中",
  research: "检索与核实出处",
  writing: "撰写对白",
  checking: "核对剧本依据",
  drawing: "绘制分镜",
  review: "核对分镜",
  paused: "已暂停",
  revise: "剧本待改写",
  inspect: "画面待核对",
  done: "分镜完成",
  unknown: "提交未确认",
};
const terminal = ["paused", "revise", "inspect", "done"];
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
    await startOrbit(files, $("#model").value, $("#notice"));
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
function show(j) {
  const root = $("#detail");
  const key = [
    j.id,
    j.phase,
    j.pause,
    j.panels?.length,
    j.error,
    j.info?.name,
  ].join("/");
  if (rev === key) return;
  const open = rev.startsWith(j.id)
    ? [...root.querySelectorAll("details")].map((d) => d.open)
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
    [j.model, names[j.phase], (j.panels?.length || 0) + " / 22 张"].join(
      "　·　",
    ),
  );
  if (j.error) el(root, "p", j.error, "warn");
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
          "保留已保存的分镜，继续未完成的任务，可能产生费用。若先前请求超时，请先核对计费记录。继续？",
        )
      )
        return;
      btn.disabled = true;
      try {
        const result = await request({
          id: j.id,
          op,
          photo: j.photo,
          model: j.model,
        });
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
  const issues = [...(j.scriptIssues || []), ...(j.issues || [])];
  for (const w of issues)
    el(root, "p", "第 " + w.index + " 镜 · " + w.reason, "warn");
  if (!j.play) return;
  const play = j.play;
  el(root, "p", "场景 · " + play.setting);
  el(root, "p", "演示 · " + play.experiment);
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
  el(script, "summary", "完整对白 · " + play.words + " 字 / 51 秒");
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
      a.href = media(j.panels[i]);
      a.target = "_blank";
      a.rel = "noopener";
      const image = el(a, "img");
      image.loading = "lazy";
      image.alt = p.cue;
      image.src = a.href;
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
    b.querySelector("small").textContent =
      (names[j.phase] || "读取中") + " · " + (j.panels?.length || 0) + "/22";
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
