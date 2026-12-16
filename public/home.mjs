import { icon } from "./icons.mjs";
import { remix } from "./remix.mjs";
import { overlay } from "./art.mjs";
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
const samples = [
  ["通勤耳机", "奶油白配色", "头戴式耳机"],
  ["柑橘香水", "琥珀色瓶身", "球形瓶盖"],
  ["复古跑鞋", "奶油白鞋面", "墨绿条纹"],
];
let demo = null,
  ref = null,
  goods = [],
  urls = [],
  running = false;
document
  .querySelectorAll("[data-icon]")
  .forEach((i) => (i.innerHTML = icon(i.dataset.icon)));
$("#samples").innerHTML = samples
  .map(
    ([title], i) =>
      `<button class="case" data-sample="${i}"><span class="photos"><span class="photo a${i}"></span><span class="photo b${i}"></span><i>${icon("chevron-right")}</i></span><span class="summary"><b>${title}</b><small>使用示例 ↗</small></span></button>`,
  )
  .join("");
function page(id) {
  document
    .querySelectorAll("main>section")
    .forEach((s) => (s.hidden = s.id !== id));
  document
    .querySelectorAll(".tab")
    .forEach((b) => b.classList.toggle("active", b.dataset.page === id));
  document.querySelectorAll("video").forEach((v) => v.pause());
  if (id === "works") {
    const films = get("films");
    $("#library").innerHTML = films.length
      ? films
          .map(
            (f) =>
              `<div class="record"><video controls playsinline preload="metadata" src="${fileUrl(f.id)}"></video><b>${esc(f.name)}</b><small>${esc(f.at)}</small><a href="${fileUrl(f.id)}" download="${esc(f.name)}">下载 MP4</a><a href="/studio.html?project=${encodeURIComponent(f.snapshot.id)}">打开项目</a></div>`,
          )
          .join("")
      : "还没有成片，先上传一组素材试试。";
  }
  window.scrollTo(0, 0);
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
        : `<div class="gallery">${goods.map((f, i) => `<div><img src="${local(f)}" alt="${esc(f.name)}"><button type="button" aria-label="删除商品图 ${i + 1}" data-remove="${i}">×</button></div>`).join("")}</div><div class="controls"><span>已选 ${goods.length} / 8 张</span>${goods.length < 8 ? `<button type="button" data-for="goods">${demo ? "换成自己的商品" : "继续添加"}</button>` : ""}<button type="button" data-clear="goods">移除全部</button></div>`;
  }
}
function discardDemo() {
  if (!demo) return;
  if ($("#product").value === demo[0]) $("#product").value = "";
  if ($("#claims").value === demo.slice(1).join("，")) $("#claims").value = "";
  demo = null;
}
function choose(kind, files) {
  if (!files.length || running) return;
  const video = kind === "ref";
  if (files.length > (video ? 1 : demo ? 8 : 8 - goods.length))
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
    if (demo) {
      discardDemo();
      goods = [];
    }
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
async function post(path, body) {
  const r = await fetch(path, {
    method: "POST",
    headers: { "x-shimu": "1" },
    body,
  });
  if (!r.ok) throw Error(await r.text());
  return r.json();
}
async function upload(f, detect = false) {
  const data = await post(
    "/upload?ext=" +
      encodeURIComponent(f.name.split(".").pop().toLowerCase()) +
      (detect ? "&detect=1" : ""),
    f,
  );
  return { ...data, name: f.name };
}
const png = (c) =>
  new Promise((resolve, reject) =>
    c.toBlob(
      (b) => (b ? resolve(b) : reject(Error("图像编码失败"))),
      "image/jpeg",
      0.95,
    ),
  );
const image = async (src) => {
  const im = new Image();
  im.src = src;
  await im.decode();
  return im;
};
function canvas(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}
async function example(i) {
  const im = await image("/samples.png"),
    [name, ...facts] = samples[i];
  const side = im.width / 3;
  const crop = (row, size, zoom = 1) => {
    const c = canvas(size, size),
      w = (side - 4) / zoom;
    c.getContext("2d").drawImage(
      im,
      i * side + (side - w) / 2,
      row * side + (side - w) / 2,
      w,
      w,
      0,
      0,
      size,
      size,
    );
    return c;
  };
  const photos = [crop(0, 512), crop(1, 512, 1.35), crop(1, 512)];
  const data = photos.map((pic, n) => {
    const c = canvas(360, 640),
      g = c.getContext("2d");
    g.drawImage(pic, -140, 0, 640, 640);
    return { seconds: [2, 2.5, 2][n], overlay: c.toDataURL() };
  });
  const { id } = await post("/render", JSON.stringify(data));
  const response = await fetch(fileUrl(id));
  if (!response.ok) throw Error("示例视频读取失败");
  ref = new File([await response.blob()], name + "示例.mp4", {
    type: "video/mp4",
  });
  goods = [
    new File([await png(photos[2])], name + ".jpg", { type: "image/jpeg" }),
  ];
  demo = samples[i];
  $("#product").value = name;
  $("#claims").value = facts.join("，");
  $("details").open = true;
  preview();
  $("#maker").scrollIntoView({ block: "center", behavior: "smooth" });
}
async function compose(pic, n) {
  const c = canvas(720, 1280),
    g = c.getContext("2d");
  const size = Math.max(720 / pic.width, 1280 / pic.height);
  const place = (scale, y) =>
    g.drawImage(
      pic,
      (720 - pic.width * scale) / 2,
      y - (pic.height * scale) / 2,
      pic.width * scale,
      pic.height * scale,
    );
  g.fillStyle = "#eee";
  g.fillRect(0, 0, 720, 1280);
  g.save();
  g.filter = "blur(48px)";
  place(size * 1.25, 640);
  g.restore();
  g.fillStyle = "#0003";
  g.fillRect(0, 0, 720, 1280);
  const scale = Math.min(720 / pic.width, 1200 / pic.height);
  place(scale * [1, 1.32, 0.87][n % 3], 600);
  return new File([await png(c)], "商品镜头-" + (n + 1) + ".jpg", {
    type: "image/jpeg",
  });
}
function progress(labels, index) {
  $("#progress ol").innerHTML = labels
    .map(
      (label, n) =>
        `<li class="${n === index ? "current" : ""}">${n < index ? "✓" : n + 1}　${esc(label)}</li>`,
    )
    .join("");
}
async function job(fn) {
  if (running) return;
  running = true;
  message();
  $("#refslot video")?.pause();
  $("#progress").showModal();
  try {
    await fn();
  } catch (e) {
    message(e.message || "处理出错，请更换文件重试");
  } finally {
    $("#progress").close();
    running = false;
  }
}
$("#progress").oncancel = (e) => e.preventDefault();
const modelChoice = $("#model");
function explain() {
  $("#scope").textContent = modelChoice.value
    ? "关键帧、商品缩略图与文案发送至 OpenAI，按量计费。输出无声图文样片。"
    : "仅本机编排商品图和字幕，不调用 GPT。";
}
async function loadModels() {
  try {
    const { models } = await (await fetch("/models")).json();
    for (const model of models) modelChoice.add(new Option(model, model));
    const saved = localStorage.getItem("shimu-model");
    modelChoice.value =
      saved === null ? models[0] || "" : models.includes(saved) ? saved : "";
    explain();
    if (!models.length)
      $("#scope").textContent =
        "当前仅用本机模板。如需 GPT，请配置服务器 .env。";
  } catch {
    $("#scope").textContent = "无法读取模型配置，当前仅本机生成。";
  } finally {
    modelChoice.disabled = false;
    $("#go").disabled = false;
  }
}
modelChoice.onchange = () => {
  localStorage.setItem("shimu-model", modelChoice.value);
  explain();
};
loadModels();
async function make() {
  const model = modelChoice.value;
  const steps = [
    "拆解参考视频，检测镜头切点",
    model
      ? model + " 分析关键帧，改编剧本与字幕"
      : "按原片节奏编排商品图与字幕",
    "合成 720 × 1280 商品样片",
  ];
  progress(steps, 0);
  const source = await upload(ref, true);
  steps[0] += " · " + source.cuts.length + " 段";
  progress(steps, 1);
  const pics = [];
  for (const f of goods) pics.push(await upload(f));
  const p = remix(
    source,
    pics,
    $("#product").value.trim(),
    $("#claims").value.trim(),
  );

  if (model) {
    const plan = await post(
      "/adapt",
      JSON.stringify({
        model,
        video: source.id,
        photos: pics.map((f) => f.id),
        brief: p.brief,
        segments: p.shots.map((s) => s.seconds),
      }),
    );
    p.adaptation = {
      summary: plan.summary,
      model: plan.model,
      sampled: plan.sampled,
      warnings: plan.warnings,
    };
    plan.shots.forEach(({ source, title, action, line, product }, n) => {
      Object.assign(p.shots[n], {
        source,
        title,
        action,
        line,
        clip: pics[product - 1],
        proof: p.brief
          ? "用户资料，待核对：" + p.brief
          : "商品图 " + product + "，待核对",
      });
    });
    for (const branch of Object.values(p.branches))
      branch[0] = { ...p.shots[0] };
  }
  const cache = new Map();
  for (const [i, s] of p.shots.entries()) {
    s.productIndex = pics.findIndex((pic) => pic.id === s.clip.id);
    const key = s.clip.id + "-" + (i % 3);
    if (!cache.has(key)) {
      const photo = await image(fileUrl(s.clip.id));
      cache.set(key, await upload(await compose(photo, i)));
    }
    s.clip = cache.get(key);
  }
  for (const first of Object.values(p.branches))
    first[0].clip = p.shots[0].clip;
  progress(steps, 2);
  const shots = view(p, "A").map((s, n) => ({
    seconds: s.seconds,
    clip: s.clip.id,
    overlay: overlay(s, n, false, false),
  }));
  const { id } = await post("/render", JSON.stringify(shots));
  const name = p.name + "-复刻样片.mp4",
    url = fileUrl(id);
  $("#result").innerHTML =
    `<button data-page="create" class="link">← 返回换素材</button><div class="box"><video src="${url}" playsinline controls autoplay muted></video><div><small>复刻样片　·　${source.duration.toFixed(1)} 秒　·　9:16</small><h2>${esc(p.name)}</h2><p>原片检测到 ${source.cuts.length} 段，${source.cuts.length !== shots.length ? "长镜头按时长等分，" : ""}使用 ${new Set(p.shots.map((s) => s.productIndex)).size} / ${pics.length} 张商品图，编排为 ${shots.length} 个镜头。点击分镜定位。</p>${model ? `<p class="analysis"><b>${esc(model)} · 抽取 ${p.adaptation.sampled.length} 帧</b><br>${esc(p.adaptation.summary)}${p.adaptation.warnings.length ? "　镜头 " + esc(p.adaptation.warnings.join("、")) + " 的字幕含未确认卖点，已留空。" : ""}</p>` : ""}<ol>${p.shots.map((s, n) => `<li><button data-time="${s.start}"><img width="42" height="42" src="${fileUrl(pics[s.productIndex].id)}" alt="商品图 ${s.productIndex + 1}"><small>${s.start.toFixed(1)}–${s.end.toFixed(1)}s</small>${esc(s.title)}　${esc(s.line)}</button></li>`).join("")}</ol><p>${model ? "已用 GPT 改编分镜和字幕。画面为商品图编排，进入精修查看原片分析及 Muse 提示词，发布前请核对商品事实。" : "本机模板沿用剪辑节奏。可进入精修改写剧情或准备 Muse 素材。"}</p><a class="primary" download="${esc(name)}" href="${url}">下载样片 MP4</a><a class="secondary" href="/studio.html?project=${p.id}">继续精修</a><p id="warning"></p></div></div>`;
  try {
    localStorage.remix1 = JSON.stringify([p, ...get("remix1")]);
    localStorage.films = JSON.stringify(
      [
        { id, name, at: new Date().toLocaleString(), snapshot: p },
        ...get("films"),
      ].slice(0, 12),
    );
  } catch {
    $("#warning").textContent = "本机存储空间不足，请直接下载样片。";
  }
  page("result");
}
$("#maker").onsubmit = (e) => {
  e.preventDefault();
  if (!ref || !goods.length) {
    message(!ref ? "请先上传参考视频" : "请添加至少一张商品图");
    return;
  }
  job(make);
};
document.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b || running) return;
  const d = b.dataset;
  if (d.page) page(d.page);
  if (d.for) $("#" + d.for).click();
  if (d.clear) {
    if (d.clear === "ref") ref = null;
    else {
      discardDemo();
      goods = [];
    }
    preview();
  }
  if (d.remove !== undefined) {
    goods.splice(+d.remove, 1);
    if (!goods.length) discardDemo();
    preview();
  }
  if (d.sample !== undefined) {
    if (
      (ref || goods.length || $("#product").value || $("#claims").value) &&
      !confirm("用示例替换当前所选素材与文案？")
    )
      return;
    progress(["准备示例视频和商品图"], 0);
    job(() => example(+d.sample));
  }
  if (d.time !== undefined) {
    let v = $("#result video");
    v.currentTime = +d.time;
    v.play().catch(() => {});
  }
});
