import { videoEstimate } from "./estimate.mjs";
import { mountLibrary } from "./muse-library.mjs";
const chosenPrompt = mountLibrary(document.querySelector(".muse-entry"));
const $ = (id) => document.getElementById(id);

for (let s = 5; s < 30; s++) $("segmentMax")?.add(new Option(s + " 秒", s));
const files = { refs: [], products: [] };
let gateway;
function update() {
  const n = files.refs.length * files.products.length;
  $("hint").textContent = n
    ? files.refs.length + " 条参考 × " + files.products.length + " 张照片"
    : "每个组合生成一条视频";
  $("go").textContent = n ? "批量复刻 · " + n + " 条" : "开始批量复刻";
}
for (const kind of Object.keys(files)) {
  const field = $(kind),
    box = field.parentNode,
    video = kind === "refs";
  const thumb = box.querySelector(".thumb"),
    caption = box.querySelector("strong");
  let url;
  function change(items) {
    if (!items.length || $("simple").inert) return;
    $("error").textContent = "";
    if (
      [...items].some(
        (f) =>
          !f.size ||
          f.size > 320 * 1024 ** 2 ||
          !(video ? /\.(mp4|mov|webm)$/i : /\.(png|jpg|jpeg|webp)$/i).test(
            f.name,
          ),
      )
    )
      return ($("error").textContent = "请检查文件格式，单个文件最大 320 MB。");
    files[kind] = [...items];
    if (url) URL.revokeObjectURL(url);
    const el = document.createElement(video ? "video" : "img");
    el.muted = true;
    el.playsInline = true;
    el.src = url = URL.createObjectURL(items[0]);
    thumb.replaceChildren(el);
    caption.textContent =
      (video ? "参考视频" : "照片") + " × " + items.length + " · 更换";
    update();
  }
  field.onchange = () => {
    change(field.files);
    field.value = "";
  };
  box.ondragover = (e) => {
    e.preventDefault();
    box.classList.add("over");
  };
  box.ondragleave = () => box.classList.remove("over");
  box.ondrop = (e) => {
    e.preventDefault();
    box.classList.remove("over");
    change(e.dataTransfer.files);
  };
}
async function upload(f, ref) {
  const r = await fetch(
    "/upload?ext=" + f.name.split(".").pop().toLowerCase(),
    { method: "POST", headers: { "x-shimu": "1" }, body: f },
  );
  if (!r.ok) throw Error(await r.text());
  const { id, duration, cuts } = await r.json();
  if (ref && duration > 60) throw Error("参考视频最长 60 秒");
  return { id, duration, cuts, name: f.name };
}
async function api(data, path = "/match") {
  const r = await fetch(path, {
    method: "POST",
    headers: { "x-shimu": "1" },
    body: JSON.stringify(data),
  });
  if (!r.ok) throw Error(await r.text());
  return r.json();
}
const key = "shimu-match-batch";
let ids = JSON.parse(localStorage.getItem(key) || "[]"),
  timer,
  version = 0;
const states = {
  quote: "待确认分镜",
  planning: "制作分镜",
  checking: "检查连贯性",
  review: "AI 复审未通过",
  ready: "分镜已核对",
  generating: "生成中",
  partial: "部分失败",
  paused: "已暂停",
  checked: "可合成",
  rendering: "合成中",
  done: "查看成片",
};
async function refresh() {
  clearTimeout(timer);
  const v = ++version;
  if (!ids.length) return;
  const jobs = await Promise.all(
    ids.map(async (id) => {
      try {
        return await api({ op: "status", id });
      } catch {
        return { id, name: localStorage["shimu-match:" + id] };
      }
    }),
  );
  if (v !== version) return;
  $("results").hidden = false;
  $("jobs").replaceChildren(
    ...jobs.map((j) => {
      const a = document.createElement("a");
      a.className = "taskline";
      a.href = "/#match=" + j.id;
      a.textContent =
        j.name +
        " · " +
        (states[j.state] || "读取失败") +
        (j.requests
          ? " · " + j.shots.length + " 镜 / " + j.requests + " 段" + (j.segmentStarts ? " · 预计 " + j.requests + " 次 Muse 请求" : "")
          : "") +
        " →";
      return a;
    }),
  );
  const ready = jobs.filter((j) => j.state === "ready" && j.preflight);
  $("start").hidden = !ready.length;
  $("start").textContent = "生成已核对的 " + ready.length + " 条";
  $("start").onclick = async () => {
    if (!gateway?.enabled) return alert("未启用 Muse");
    if (
      !confirm(
        videoEstimate(ready) + "提交 " +
          ready.reduce((n, j) => n + j.requests, 0) +
          " 段 Muse 视频，按各自分段计划申请时长，旧任务沿用原设置。每条成片另有模型检查和必要的复审，均可能计费。" +
          (gateway.plain ? "公网 HTTP 可能泄露密钥和素材。" : "") +
          "继续？",
      )
    )
      return;
    ++version;
    clearTimeout(timer);
    $("start").hidden = true;
    await submitJobs(ready, "generate");
    refresh();
  };
  if (
    jobs.some(
      (j) =>
        !j.state ||
        ["planning", "checking", "rendering", "generating"].includes(j.state),
    )
  )
    timer = setTimeout(refresh, 6000);
}
async function submitJobs(jobs, op, autoRun = false) {
  const res = await Promise.allSettled(
    jobs.map(({ id }) => api({ op, id, autoRun })),
  );
  const fail = res.filter((r) => r.status === "rejected");
  $("notice").hidden = false;
  $("notice").querySelector("span").textContent =
    "已提交 " +
    (jobs.length - fail.length) +
    " / " +
    jobs.length +
    " 条，可关闭页面。";
  if (fail.length)
    $("error").textContent = fail[0].reason.message + "，请查看对应任务。";
}
$("simple").onsubmit = async (e) => {
  e.preventDefault();
  const reference = chosenPrompt();
  const segmentMax = Number($("segmentMax")?.value || 30);
  const n = files.refs.length * files.products.length,
    model = $("model").value;
  $("error").textContent = "";
  if (!n || n > 36 || !model)
    return ($("error").textContent =
      "请上传参考片和照片，并确认制片模型可用。每批最多 36 条。");
  $("simple").inert = true;
  $("notice").hidden = true;
  try {
    $("go").textContent = "上传并识别切点…";
    const products = [];
    for (const f of files.products) products.push((await upload(f, false)).id);
    const jobs = [];
    for (const [i, f] of files.refs.entries()) {
      const ref = await upload(f, true);
      const group = await api({
        op: "inspectBatch",
        ...reference,
        segmentMax,
        video: ref.id,
        photos: products,
        director: true,
        model,
        name: i + 1 + " · " + ref.name.slice(0, 36),
      });
      jobs.push(...group);
    }
    const dense = jobs.filter(j => j.smartCuts);
    const autoRun = !!gateway?.enabled && !dense.length;
    if (
      !confirm(
        (dense.length ? "本批含快切视频，剧本模型将先分析缩略帧，最多增加 " + dense.length + " 次拆镜分析。全批分镜就绪后请确认视频用量。\n" : "") +
        n +
          " 条，共 " +
          n +
          " 次剧本分析、最多 " +
          jobs.reduce((n, j) => n + Math.ceil(Math.min(80, j.count) / 4), 0) +
          " 次图片编辑、" +
          n +
          " 次首帧检查。有差异的分镜每镜最多额外修图两次并复审。" +
          (autoRun
            ? "检查通过后自动生成，最多 " +
              jobs.reduce((sum, j) => sum + j.count, 0) +
              " 段 Muse 视频，每段最多 " + segmentMax + " 秒，完成后检查连贯性。" +
              (gateway.plain ? "公网 HTTP 可能泄露密钥与素材。" : "")
            : "仅生成分镜。") +
          "按量计费，请确认有素材与肖像授权。",
      )
    )
      return;
    for (const j of jobs) localStorage["shimu-match:" + j.id] = j.name;
    ids = jobs.map((j) => j.id);
    localStorage[key] = JSON.stringify(ids);
    await submitJobs(jobs, "prepare", autoRun);
  } catch (e) {
    $("error").textContent = e.message;
  } finally {
    $("simple").inert = false;
    update();
    refresh();
  }
};
refresh();
$("model").onchange = update;
fetch("/models")
  .then((r) => r.json())
  .then(({ models, muse }) => {
    gateway = muse;
    models.forEach((m) => $("model").add(new Option(m, m)));
    $("model").value = models.includes("gpt-6.3-astra")
      ? "gpt-6.3-astra"
      : models[0] || "";
    update();
  })
  .catch(() => {
    $("error").textContent = "读取模型配置失败，请刷新。";
  });
update();
