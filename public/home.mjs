import { matchUI } from "./match.mjs";
import { labelShots, renderKinetic, templateName } from "./kinetic.mjs";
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
  history.replaceState(
    null,
    "",
    id === "works" ? "#works" : location.pathname + location.search,
  );
  if (id === "works") showWorks();
  window.scrollTo(0, 0);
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
      const cloud = films.get(f.id);
      films.set(f.id, cloud ? { ...cloud, snapshot: f.snapshot } : f);
    }
  } catch {
    warning += "本机记录无法读取。";
  }
  box.innerHTML =
    warning +
    ([...films.values()]
      .map(
        (f) =>
          `<div class="record"><video controls playsinline preload="metadata" src="${fileUrl(f.id)}"></video><b>${esc(f.name)}</b><small>${f.created ? "云端 · " + esc(new Date(f.created).toLocaleString()) : esc(f.at)}</small><a href="${fileUrl(f.id)}" download="${esc(f.name)}">下载 MP4</a>${f.ref ? `<a href="${fileUrl(f.ref)}" target="_blank" rel="noopener">查看原片</a>` : ""}${f.snapshot?.id ? `<a href="/studio.html?project=${encodeURIComponent(f.snapshot.id)}">打开项目</a>` : ""}</div>`,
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
async function post(path, body, headers = {}) {
  const r = await fetch(path, {
    method: "POST",
    headers: { "x-shimu": "1", ...headers },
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
  paused = false;
  $("#pause").hidden = true;
  $("#pause").textContent = "暂停后续镜头";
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
    resumeBanner();
  }
}
$("#progress").oncancel = (e) => e.preventDefault();
const modelChoice = $("#model");
const motion = $("#motion");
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
const kinetic = () => ["auto", "slide", "palette"].includes(motion.value);
function explain() {
  if (motion.value === "match") {
    $("#scope").textContent =
      "分析首中尾动作，先替换商品再用 Muse 并行生成。支持 1–60 秒、最多 24 镜。按量计费，原片与商品须有权使用。";
    return;
  }
  const info = modelChoice.value
    ? "关键帧、商品缩略图与文案发送至配置的 GPT 服务，按量计费。"
    : "本机编排脚本。";
  $("#scope").textContent =
    info +
    (kinetic()
      ? "1–60 秒 · 本机生成动效和配乐，跟随参考片节拍，无稳定节拍时用内置节奏。"
      : motion.value
        ? "每镜向 Muse 提交商品图与描述，消耗额度，保留 Muse 原声。" +
          (gateway.plain ? "当前网关为明文 HTTP。" : "")
        : "本机合成无声图文样片。" +
          (!gateway.enabled
            ? gateway.plain
              ? "选择 Muse 时需确认 HTTP 风险。"
              : "Muse 未配置。"
            : ""));
}
motion.onchange = () => {
  if (!gateway.defaultVideo) localStorage.setItem("shimu-motion", motion.value);
  explain();
};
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
    motion.disabled = false;
    motion.querySelector('[value="match"]').disabled =
      !gateway.enabled || !models.length;
    motion.querySelector('[value="muse-video"]').disabled =
      !gateway.enabled && !gateway.plain;
    if (gateway.defaultVideo && gateway.enabled) {
      motion.value = "muse-video";
    } else {
      const previous = localStorage.getItem("shimu-motion");
      if (
        ["auto", "slide", "palette", ""].includes(previous) ||
        (gateway.enabled && previous === "muse-video")
      )
        motion.value = previous;
    }
    for (const model of models) modelChoice.add(new Option(model, model));
    const saved = localStorage.getItem("shimu-model");
    modelChoice.value =
      saved === null ? models[0] || "" : models.includes(saved) ? saved : "";
    explain();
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
  const model = modelChoice.value;
  if (motion.value === "match" && !model)
    throw Error("高相似度复刻需要选择剧本模型");
  const muse = motion.value === "muse-video";
  if (muse && loadJob()) throw Error("请先继续已有的 Muse 任务，或移除进度");
  if (muse) confirmTransport();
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
  if (kinetic() && source.duration > 60)
    throw Error("卡点模式支持 1–60 秒，长视频请选图文或 Muse 模式");
  const rhythm = kinetic()
    ? await post(
        "/rhythm?" +
          new URLSearchParams({ video: source.id, mode: motion.value }),
        "",
      )
    : null;
  if (rhythm) {
    steps[0] +=
      " · " + templateName(rhythm.style) + " · " + rhythm.bpm + " BPM";
    progress(steps, 1);
  }
  const pics = [];
  for (const f of goods) pics.push(await upload(f));
  if (motion.value === "match")
    return inspectMatch({
      video: source.id,
      photos: pics.map((f) => f.id),
      model,
      brief: [$("#product").value, $("#claims").value]
        .filter(Boolean)
        .join("，"),
      name: $("#product").value,
    });
  const p = remix(
    rhythm ? { ...source, cuts: rhythm.anchors } : source,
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
        originalSound: muse,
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
  if (rhythm) {
    p.rhythm = rhythm;
    p.ref = source;
    p.shots.forEach(
      (s) => (s.productIndex = pics.findIndex((pic) => pic.id === s.clip.id)),
    );
    labelShots(p, $("#product").value.trim());
    return finish(p, steps, model);
  }
  if (muse) {
    if (
      p.shots.length > 5 &&
      !confirm(
        "已拆为 " +
          p.shots.length +
          " 个镜头，将顺序创建 " +
          p.shots.length +
          " 个 Muse 任务，可能消耗较多额度。继续吗？",
      )
    )
      return;
    const task = {
      p,
      done: 0,
      tokens: p.shots.map(() => crypto.randomUUID()),
      model,
      steps,
    };
    p.videoModel = "muse-video";
    p.shots.forEach(
      (s) => (s.productIndex = pics.findIndex((pic) => pic.id === s.clip.id)),
    );
    saveJob(task);
    return generate(task, true);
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
  return finish(p, steps, model);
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

  const url = fileUrl(id);
  $("#result").innerHTML =
    `<button data-page="create" class="link">← 返回换素材</button><div class="box"><video src="${url}" playsinline controls autoplay muted></video><div><small>${r ? templateName(r.style) : filled ? "商品图补齐预览" : p.videoModel ? "Muse Video 动态样片" : "图文样片"}　·　${source.duration.toFixed(1)} 秒　·　9:16</small><h2>${esc(p.name)}</h2>${summary || `<p>原片检测到 ${source.cuts.length} 段，${source.cuts.length !== shots.length ? "长镜头按时长等分，" : ""}使用 ${new Set(p.shots.map((s) => s.productIndex)).size} / ${pics.length} 张商品图，编排为 ${shots.length} 个镜头。点击分镜定位。</p>`}${model ? `<p class="analysis"><b>${esc(model)} · 抽取 ${p.adaptation.sampled.length} 帧</b><br>${esc(p.adaptation.summary)}${p.adaptation.warnings.length ? "　镜头 " + esc(p.adaptation.warnings.join("、")) + " 的字幕含未确认卖点，已留空。" : ""}</p>` : ""}<ol>${p.shots.map((s, n) => `<li><button data-time="${s.start}"><img width="42" height="42" src="${fileUrl(pics[s.productIndex].id)}" alt="商品图 ${s.productIndex + 1}"><small>${s.start.toFixed(1)}–${s.end.toFixed(1)}s</small>${esc(s.title)}　${esc(s.caption ?? s.line)}</button></li>`).join("")}</ol><p>${r ? "进入精修可修改分镜，再选「导出卡点样片」保留模板与配乐。" : filled ? "Muse 成功 " + dynamic + " 镜，商品图静音补齐 " + filled + " 镜。请核对画面和声音。" : p.videoModel ? (p.shots.every((s) => s.clip.originalAudio) ? "已保留 Muse 原声音轨，请核对台词。" : "部分镜头没有返回原声音轨，请检查声音。") : model ? "已用 GPT 改编分镜和字幕。画面为商品图编排，进入精修查看原片分析及 Muse 提示词，发布前请核对商品事实。" : "本机模板沿用剪辑节奏。可进入精修改写剧情或准备 Muse 素材。"}</p>${!r && p.videoModel ? '<button type="button" id="unmute" class="link">开启 Muse 原声重播</button>' : ""}<a class="primary" download="${esc(name)}" href="${url}">下载样片 MP4</a><a class="secondary" href="/studio.html?project=${p.id}">继续精修</a><p id="warning"></p></div></div>`;
  try {
    if ($("#unmute"))
      $("#unmute").onclick = async () => {
        const v = $("#result video");
        v.muted = false;
        v.currentTime = 0;
        await v.play();
      };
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
  if (saved === false)
    $("#warning").textContent = "云端作品登记失败，请下载样片保存。";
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

if (location.hash === "#works") page("works");

const inspectMatch = matchUI({ post, page, esc });
