import { mountLibrary } from "./muse-library.mjs";
const chosenPrompt = mountLibrary(document.querySelector(".muse-entry"));
import { watchReport } from "./details.mjs";
import { monitor } from "./tasks.mjs";
import { matchUI } from "./match.mjs";
import { renderKinetic, templateName } from "./kinetic.mjs";
import { icon } from "./icons.mjs";

import { view } from "./model.mjs";
const $ = (s) => document.querySelector(s);
const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const fileUrl = (id) => "/media/" + encodeURIComponent(id);
const get = (key) => JSON.parse(localStorage.getItem(key) || "[]");
let ref = null,
  goods = [],
  urls = [],
  running = false;
document
  .querySelectorAll("[data-icon]")
  .forEach((i) => (i.innerHTML = icon(i.dataset.icon)));
function page(id) {
  document
    .querySelectorAll("main>section")
    .forEach((s) => (s.hidden = s.id !== id));
  document
    .querySelectorAll(".tab")
    .forEach((b) => b.classList.toggle("active", b.dataset.page === id));
  document.querySelectorAll("video").forEach((v) => v.pause());
  history.replaceState(
    null,
    "",
    id === "works" ? "#works" : location.pathname + location.search,
  );
  if (id === "works") {
    showWorks();
    refreshJobs();
    $("#history").innerHTML = Object.keys(localStorage)
      .filter((k) => /^shimu-match:[a-f0-9-]{36}$/.test(k))
      .map(
        (k) =>
          '<a class="taskline" href="/#match=' +
          k.slice(12) +
          '">查看剧本与分镜 · ' +
          esc(localStorage[k]) +
          " →</a>",
      )
      .join("");
  }
  window.scrollTo(0, 0);
}
function recordLink(id) {
  const hash = localStorage.getItem("shimu-notes:" + id);
  return /^#(report|match)=[a-f0-9-]{36}$/.test(hash)
    ? '<a class="link" href="' + hash + '">查看剧本与分镜 →</a>'
    : "";
}
let libraryRequest = 0;
async function showWorks() {
  const request = ++libraryRequest;
  const box = $("#library");
  box.textContent = "正在读取作品…";
  const films = new Map();
  let warning = "";
  try {
    const r = await fetch("/works", { cache: "no-store" });
    if (!r.ok) throw Error();
    for (const f of await r.json()) films.set(f.id, f);
  } catch {
    warning = "云端作品暂时无法读取，请刷新重试。";
  }
  if (request !== libraryRequest) return;
  try {
    for (const f of get("films")) {
      const exists = films.has(f.id);
      if (!exists) films.set(f.id, f);
    }
  } catch {
    warning += "本机记录无法读取。";
  }
  box.innerHTML =
    warning +
    ([...films.values()]
      .map(
        (f) =>
          `<div class="record"><video controls playsinline preload="metadata" src="${fileUrl(f.id)}"></video><b>${esc(f.name)}</b><small>${f.created ? "云端 · " + esc(new Date(f.created).toLocaleString()) : esc(f.at)}</small>${f.audit ? `<small role="note">审片版 · 待复核，画面问题见任务详情。${(f.auditIssues || []).map((w) => "第 " + w.index + " 镜：" + esc(w.reason)).join("；")}</small>` : ""}${f.silent || f.sound === "silent" ? '<small role="note">此成片无声，播放不会有人声。</small>' : f.sound === "beat" && f.voice === false ? '<small role="note">仅合成配乐，无人声台词。</small>' : f.missing ? `<small role="note">含 ${f.missing} 个静帧补位镜头。</small>` : ""}<a href="${fileUrl(f.id)}" download="${esc(f.name)}">下载 MP4</a>${recordLink(f.id)}${f.ref ? `<a href="${fileUrl(f.ref)}" target="_blank" rel="noopener">查看原片</a>` : ""}</div>`,
      )
      .join("") || (warning ? "" : "还没有成片，先上传一组素材试试。"));
}
function message(msg = "") {
  $("#error").hidden = !msg;
  $("#error").textContent = msg;
  if (msg) $("#error").scrollIntoView({ block: "nearest" });
}
function preview() {
  urls.forEach((url) => URL.revokeObjectURL(url));
  urls = [];
  const local = (f) => {
    const url = URL.createObjectURL(f);
    urls.push(url);
    return url;
  };
  for (const kind of ["ref", "goods"]) {
    const div = $("#" + kind + "slot .selection"),
      isVideo = kind === "ref";
    const present = !!(isVideo ? ref : goods.length);
    div.hidden = !present;
    $("#" + kind + "slot .drop").hidden = present;
    div.innerHTML = !present
      ? ""
      : isVideo
        ? `<video src="${local(ref)}" playsinline controls preload="metadata"></video><div class="controls"><span>${esc(ref.name)}</span><button type="button" data-for="ref">更换</button><button type="button" data-clear="ref">移除</button></div>`
        : `<div class="gallery">${goods.map((f, i) => `<div><img src="${local(f)}" alt="${esc(f.name)}"><button type="button" aria-label="删除照片 ${i + 1}" data-remove="${i}">×</button></div>`).join("")}</div><div class="controls"><span>已选 ${goods.length} / 8 张</span>${goods.length < 8 ? `<button type="button" data-for="goods">继续添加</button>` : ""}<button type="button" data-clear="goods">移除全部</button></div>`;
  }
}
function choose(kind, files) {
  if (!files.length || running) return;
  const video = kind === "ref";
  if (files.length > (video ? 1 : 8 - goods.length))
    return message(
      video ? "一次只能上传一条参考视频" : "最多 8 张，先移除不需要的图片",
    );
  if (
    files.some(
      (f) =>
        !(video ? /\.(mov|mp4|webm)$/i : /\.(png|jpe?g|webp)$/i).test(f.name) ||
        f.size > 320 * 1024 ** 2 ||
        !f.size,
    )
  )
    return message("请检查文件格式，单文件须非空且不超过 320 MB");
  if (video) ref = files[0];
  else {
    goods.push(...files);
  }
  message();
  preview();
}
for (const kind of ["ref", "goods"]) {
  const slot = $("#" + kind + "slot"),
    input = $("#" + kind);
  input.onchange = () => {
    choose(kind, [...input.files]);
    input.value = "";
  };
  slot.ondragover = (e) => {
    e.preventDefault();
    slot.classList.add("over");
  };
  slot.ondragleave = () => slot.classList.remove("over");
  slot.ondrop = (e) => {
    e.preventDefault();
    slot.classList.remove("over");
    choose(kind, [...e.dataTransfer.files]);
  };
}
async function post(path, body, headers = {}) {
  const r = await fetch(path, {
    method: "POST",
    headers: { "x-shimu": "1", ...headers },
    body,
  });
  if (!r.ok) throw Error(await r.text());
  return r.json();
}
async function upload(f) {
  const data = await post(
    "/upload?ext=" +
      encodeURIComponent(f.name.split(".").pop().toLowerCase()),
    f,
  );
  return { ...data, name: f.name };
}
function progress(labels, index) {
  $("#progress").textContent = labels[index];
  $("#progress").hidden = false;
}
async function job(fn) {
  if (running) return;
  running = true;
  paused = false;
  $("#pause").hidden = true;
  $("#pause").textContent = "暂停后续镜头";
  message();
  $("#refslot video")?.pause();
  $("#go").disabled = true;
  try {
    await fn();
  } catch (e) {
    message(e.message || "处理出错，请更换文件重试");
  } finally {
    $("#progress").hidden = true;
    $("#go").disabled = false;
    running = false;
    resumeBanner();
  }
}

const modelChoice = $("#model");
for (let s = 5; s < 30; s++) $("#segmentMax")?.add(new Option(s + " 秒", s));
let gateway = {},
  paused = false;
const pendingKey = "shimu-muse-job";
const loadJob = () => JSON.parse(localStorage.getItem(pendingKey) || "null");
const saveJob = (job) => localStorage.setItem(pendingKey, JSON.stringify(job));
function resumeBanner() {
  const x = loadJob();
  $("#resume").hidden = !x;
  $("#retry").hidden = !x?.failed;
  $("#fill").hidden = !x?.failed;
  if (x)
    $("#resume span").textContent =
      x.p.name +
      " · 已处理 " +
      x.done +
      "/" +
      x.p.shots.length +
      (x.remote ? " · " + x.remote : "");
}
$("#pause").onclick = () => {
  paused = true;
  $("#pause").textContent = "正在暂停，已提交的任务会继续执行";
};
$("#continue").onclick = () => job(() => generate(loadJob()));
$("#fill").onclick = () =>
  job(async () => {
    const task = loadJob();
    if (!task?.failed) return;
    const index = task.done,
      s = task.p.shots[index];
    if (
      !confirm(
        "当前镜头用商品图静音补齐，不重试。继续按原计划处理后续镜头，尚未提交的镜头可能计费。",
      )
    )
      return;
    const pic = task.p.products[s.productIndex];
    const fill = {
      ...s,
      start: 0,
      end: s.seconds,
      caption: s.line || task.p.name,
      productIndex: 0,
    };
    if (s.seconds >= 1 && s.seconds <= 60) {
      const result = await renderKinetic(
        {
          ref: { duration: s.seconds },
          products: [pic],
          shots: [fill],
          mute: true,
          fillShot: { index, count: task.p.shots.length },
          rhythm: {
            bpm: 120,
            phase: 0.25,
            style: /色卡|换色/.test(task.p.brief + task.p.adaptation?.summary)
              ? "palette"
              : "slide",
            variant: index + 1,
          },
        },
        { post, progress: (v) => progress(["本镜商品图补位 " + v + "%"], 0) },
      );
      s.clip = {
        id: result.id,
        kind: "video",
        name: "商品图补位.mp4",
        duration: s.seconds,
        filled: true,
        burned: true,
      };
    } else s.clip = { ...pic, filled: true };
    task.done++;
    task.failed = false;
    task.remote = null;
    saveJob(task);
    await generate(task, false);
  });
$("#retry").onclick = () => {
  const x = loadJob();
  if (
    !x?.failed ||
    !confirm(
      "仅重建当前失败的镜头会重新消耗额度。已完成的镜头保持不变，继续吗？",
    )
  )
    return;
  x.tokens[x.done] = crypto.randomUUID();
  x.remote = null;
  x.failed = false;
  saveJob(x);
  job(() => generate(x));
};
$("#abandon").onclick = () => {
  if (confirm("只清除本机进度，已提交的 Muse 任务仍会执行。确认移除？")) {
    localStorage.removeItem(pendingKey);
    resumeBanner();
  }
};
resumeBanner();
async function loadModels() {
  try {
    const { models, muse } = await (await fetch("/models")).json();
    gateway = muse || {};
    if (!models?.length) throw Error();
    for (const m of models) modelChoice.add(new Option(m, m));
    const saved = localStorage.getItem("shimu-model");
    modelChoice.value = models.includes(saved)
      ? saved
      : models.includes("gpt-6.3-astra")
        ? "gpt-6.3-astra"
        : models[0];
    modelChoice.disabled = false;
    $("#scope").textContent = gateway.enabled
      ? ""
      : "Muse 暂不可用，可先生成分镜";
    $("#go").disabled = false;
    if (!gateway.enabled) $("#go").lastChild.textContent = "生成分镜";
  } catch {
    $("#scope").textContent = "暂无可用制片模型，请刷新重试";
  }
}
modelChoice.onchange = () =>
  localStorage.setItem("shimu-model", modelChoice.value);
loadModels();
function confirmTransport() {
  if (!gateway.enabled && !gateway.plain)
    throw Error("Muse 未配置，请先配置服务器");
  if (
    gateway.plain &&
    !gateway.enabled &&
    !confirm(
      "当前 Muse 网关使用公网 HTTP，具有管理权限的密钥和商品素材可能被截获。建议取消并改用 HTTPS。是否接受风险，仅本次通过 HTTP 调用？",
    )
  )
    throw Error("已取消，未发送 Muse 请求");
}
async function make() {
  const reference = chosenPrompt();
  const model = modelChoice.value;
  const segmentMax = Number($("#segmentMax")?.value || 30);
  if (!model) throw Error("暂无可用制片模型");
  const steps = ["素材上传中，提交后即可关页", "提交后台任务"];
  progress(steps, 0);
  const [source, ...pics] = await Promise.all([
    upload(ref),
    ...goods.map((f) => upload(f)),
  ]);
  progress(steps, 1);
  const photos = pics.map((f) => f.id);
  const submitted = await submit(
    {
      ...reference,
      director: true,
      segmentMax,
      video: source.id,
      photos,
      model,
      name: ref.name.replace(/\.[^.]+$/, "").slice(0, 50),
    },
    gateway,
  );
  if (submitted) {
    ref = null;
    goods = [];
    preview();
    $("#lastMatch").textContent = "已提交后台，可关闭页面 · 查看进度 →";
  }
}
async function generate(task, confirmed = false) {
  if (!confirmed) confirmTransport();
  const { p, steps, model } = task;
  $("#pause").hidden = false;
  while (task.done < p.shots.length) {
    if (paused) throw Error("已暂停，点击继续任务可恢复");
    const n = task.done,
      s = p.shots[n],
      token = task.tokens[n];
    const label = "Muse Video · 镜头 " + (n + 1) + " / " + p.shots.length;
    progress(
      [
        ...steps.slice(0, 2),
        label + (task.remote ? " · " + task.remote : " · 提交中"),
        steps[2],
      ],
      2,
    );
    const result = await post(
      "/muse",
      JSON.stringify(
        task.remote
          ? { op: "poll", token, confirmPlain: !!gateway.plain }
          : {
              op: "create",
              confirmPlain: !!gateway.plain,
              token,
              image: p.products[s.productIndex].id,
              action: s.action,
              line: s.line,
              brief: p.brief,
              seconds: s.seconds,
            },
      ),
    );
    if (result.status === "failed") {
      task.failed = true;
      saveJob(task);
      throw Error("镜头 " + (n + 1) + " 失败，可单独重试该镜头");
    }
    if (result.id) task.remote = result.id;
    if (result.status === "succeeded") {
      s.clip = result.clip;
      s.museTask = task.remote;
      task.done++;
      task.remote = null;
      saveJob(task);
    } else {
      saveJob(task);
      progress(
        [
          ...steps.slice(0, 2),
          label + " · " + (task.remote || "处理中"),
          steps[2],
        ],
        2,
      );
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
  $("#pause").hidden = true;
  await finish(p, steps, model);
  localStorage.removeItem(pendingKey);
}
async function finish(p, steps, model) {
  const { overlay } = await import("./art.mjs");
  const source = p.ref,
    pics = p.products;
  for (const first of Object.values(p.branches))
    first[0].clip = p.shots[0].clip;
  const filled = p.shots.filter((s) => s.clip?.filled).length;
  const dynamic = p.shots.length - filled;
  if (p.videoModel)
    steps[1] += " · Muse " + dynamic + " 镜，商品图补齐 " + filled + " 镜";
  progress(steps, 2);
  const shots = p.rhythm
    ? p.shots
    : view(p, "A").map((s, n) => ({
        seconds: s.seconds,
        clip: s.clip.id,
        overlay: overlay(
          s.clip.burned ? { ...s, line: "" } : s,
          n,
          false,
          false,
        ),
      }));
  const name =
    p.name +
    (filled
      ? "-补齐预览.mp4"
      : p.videoModel
        ? "-Muse视频.mp4"
        : "-复刻样片.mp4");
  const exportWork = (path, body) =>
    post(path, body, {
      "x-work-name": encodeURIComponent(name.slice(0, 160)),
      "x-work-ref": source.id,
    });
  const { id, saved } = p.rhythm
    ? await renderKinetic(p, {
        post: exportWork,
        progress: (value) => {
          steps[2] =
            value === 100
              ? "合成配乐并导出 MP4"
              : templateName(p.rhythm.style) + " · 渲染 " + value + "%";
          progress(steps, 2);
        },
      })
    : await exportWork("/render", JSON.stringify(shots));
  const r = p.rhythm;
  const summary = r
    ? `<p class="analysis"><b>${templateName(r.style)} · ${r.bpm} BPM · ${r.detected ? "参考片节拍" : "内置节奏"}</b><br>检测到 ${source.cuts.length} 段，按节拍编排为 ${shots.length} 镜。使用原创合成配乐，<button type="button" id="unmute" class="link">开启声音重播</button></p>`
    : "";

  const voice = p.videoModel
    ? p.shots.filter((s) => !s.clip?.filled && s.clip?.originalAudio).length
    : 0;
  const soundNote = p.rhythm
    ? ""
    : !p.videoModel
      ? '<p role="note">此样片无声，仅图文编排。</p>'
      : voice
        ? '<p role="note">已静音自动播放，点击「开启 Muse 原声重播」收听；' +
          voice +
          " / " +
          p.shots.length +
          " 镜带原声。</p>"
        : '<p role="alert">本片没有可用原声，仅有静音画面，配乐不会替代人声。</p>';
  const url = fileUrl(id);
  $("#result").innerHTML =
    `<button data-page="create" class="link">← 返回换素材</button><div class="box"><video src="${url}" playsinline controls autoplay muted></video><div><small>${r ? templateName(r.style) : filled ? "商品图补齐预览" : p.videoModel ? "Muse Video 动态样片" : "图文样片"}　·　${source.duration.toFixed(1)} 秒　·　9:16</small><h2>${esc(p.name)}</h2>${summary || `<p>原片检测到 ${source.cuts.length} 段，${source.cuts.length !== shots.length ? "长镜头按时长等分，" : ""}使用 ${new Set(p.shots.map((s) => s.productIndex)).size} / ${pics.length} 张商品图，编排为 ${shots.length} 个镜头。点击分镜定位。</p>`}${model ? `<p class="analysis"><b>${esc(model)} · 抽取 ${p.adaptation.sampled.length} 帧</b><br>${esc(p.adaptation.summary)}${p.adaptation.warnings.length ? "　镜头 " + esc(p.adaptation.warnings.join("、")) + " 的字幕含未确认卖点，已留空。" : ""}</p>` : ""}<ol>${p.shots.map((s, n) => `<li><button data-time="${s.start}"><img width="42" height="42" src="${fileUrl(pics[s.productIndex].id)}" alt="商品图 ${s.productIndex + 1}"><small>${s.start.toFixed(1)}–${s.end.toFixed(1)}s</small>${esc(s.title)}　${esc(s.caption ?? s.line)}</button></li>`).join("")}</ol><p>${r ? "已按参考片节奏编排分镜并合成配乐。" : filled ? "Muse 成功 " + dynamic + " 镜，商品图静音补齐 " + filled + " 镜。请核对画面和声音。" : p.videoModel ? (p.shots.every((s) => s.clip.originalAudio) ? "已保留 Muse 原声音轨，请核对台词。" : "部分镜头没有返回原声音轨，请检查声音。") : model ? "已用 GPT 改编分镜和字幕。发布前请核对商品信息。" : "本机模板沿用剪辑节奏。"}</p>${soundNote}${!r && voice ? '<button type="button" id="unmute" class="link">开启 Muse 原声重播</button>' : ""}<a class="primary" download="${esc(name)}" href="${url}">下载样片 MP4</a><button type="button" class="secondary" data-page="works">我的作品</button><p id="warning"></p></div></div>`;
  try {
    if ($("#unmute"))
      $("#unmute").onclick = async () => {
        const v = $("#result video");
        v.muted = false;
        v.currentTime = 0;
        try {
          await v.play();
        } catch {
          $("#warning").textContent =
            "浏览器拦截了播放，请再点一次播放按钮，声音已开启。";
        }
      };
    localStorage.films = JSON.stringify(
      [
        { id, name, at: new Date().toLocaleString(), ref: source.id },
        ...get("films"),
      ].slice(0, 12),
    );
  } catch {
    $("#warning").textContent = "本机存储空间不足，请直接下载样片。";
  }
  if (saved === false)
    $("#warning").textContent = "云端作品登记失败，请下载样片保存。";
  page("result");
}
$("#maker").onsubmit = (e) => {
  e.preventDefault();
  if (!ref || !goods.length) {
    message(!ref ? "请先上传参考视频" : "请上传商品图或人物照");
    return;
  }
  job(make);
};
document.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b || (running && !b.dataset.page)) return;
  const d = b.dataset;
  if (d.page) page(d.page);
  if (d.for) $("#" + d.for).click();
  if (d.clear) {
    if (d.clear === "ref") ref = null;
    else {
      goods = [];
    }
    preview();
  }
  if (d.remove !== undefined) {
    goods.splice(+d.remove, 1);

    preview();
  }
  if (d.time !== undefined) {
    let v = $("#result video");
    v.currentTime = +d.time;
    v.play().catch(() => {});
  }
});

const refreshJobs = monitor(esc, showWorks);
watchReport(post, page);
if (location.hash === "#works") page("works");

const submit = matchUI({ post, page, esc });
