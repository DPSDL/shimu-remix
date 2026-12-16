import { angles } from "./outline.mjs";
const $ = (id) => document.getElementById(id);

const files = { refs: [], products: [] };
let gateway;
function update() {
  const n = files.refs.length * files.products.length;
  $("hint").textContent = n
    ? files.refs.length +
      " 条参考 × " +
      files.products.length +
      " 件商品 · 先看换品分镜和检查结果"
    : "每个组合生成一条视频";
  $("go").textContent = n ? "生成分镜 · " + n + " 条" : "开始批量复刻";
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
      (video ? "参考视频" : "商品图") + " × " + items.length + " · 更换";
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
  review: "有差异待确认",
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
          ? " · " + j.shots.length + " 镜 / " + j.requests + " 段"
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
        "提交 " +
          ready.reduce((n, j) => n + j.requests, 0) +
          " 段 Muse 视频，每段 5 秒，每条成片另有一次模型检查，均可能计费。" +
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
async function submitJobs(jobs, op) {
  const res = await Promise.allSettled(jobs.map(({ id }) => api({ op, id })));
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
  const n = files.refs.length * files.products.length,
    model = $("model").value;
  $("error").textContent = "";
  if (!n || n > 36 || !model)
    return ($("error").textContent =
      "请上传参考片、商品图并选择剧本模型。每批最多 36 条。");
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
        video: ref.id,
        photos: products,
        brief: $("title").value.trim(),
        cast: $("cast").value,
        sound: $("sound").value,
        model,
        name: i + 1 + " · " + ref.name.slice(0, 36),
      });
      jobs.push(...group);
      for (const j of group) localStorage["shimu-match:" + j.id] = j.name;
      ids = jobs.map((j) => j.id);
      localStorage[key] = JSON.stringify(ids);
    }
    if (
      !confirm(
        n +
          " 条，共 " +
          n +
          " 次剧本分析、" +
          jobs.reduce((n, j) => n + Math.ceil(j.count / 4), 0) +
          " 次图片编辑、" +
          n +
          " 次首帧检查，可能计费。请确认有素材与肖像授权。此步不调用 Muse。",
      )
    )
      return;
    await submitJobs(jobs, "prepare");
  } catch (e) {
    $("error").textContent = e.message;
  } finally {
    $("simple").inert = false;
    update();
    refresh();
  }
};
refresh();
function node(parent, tag, text) {
  const el = document.createElement(tag);
  el.textContent = text;
  parent.append(el);
  return el;
}
$("research").onclick = async () => {
  const pics = files.products,
    model = $("model").value;
  if (!pics.length || pics.length > 36 || !model)
    return alert("请选择 1–36 张商品图和剧本模型");
  if (
    !confirm(
      "将逐件检索 " +
        pics.length +
        " 件商品的知识点，逐页核对并写剧本，可能产生模型费用。无需参考片，不调用 Muse。请保持页面打开。",
    )
  )
    return;
  $("research").disabled = true;
  const list = $("stories");
  list.replaceChildren();
  for (const f of pics) {
    const box = node(list, "article", ""),
      title = node(box, "h3", f.name),
      status = node(box, "p", "正在检索并复核出处…");
    try {
      const photo = (await upload(f, false)).id;
      const { topics, name, claims } = await api({ photo }, "/research");
      title.textContent = name + " · " + f.name;
      status.textContent = "正在写双人分镜…";
      const sections = topics.map((t) => {
        const section = node(box, "details", "");
        node(section, "summary", t.fact);
        node(section, "blockquote", t.quote);
        if (/^https?:\/\//i.test(t.url)) {
          const a = node(section, "a", t.title || "查看来源");
          a.href = t.url;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
        }
        return section;
      });
      const { scripts } = await api(
        {
          photo,
          model,
          scene: "alien",
          name,
          claims,
          host: "yabao",
          audience: "",
          ban: "",
          seconds: 30,
          directions: angles.slice(0, topics.length),
          facts: topics.map((t) => t.fact),
          knowledge: topics[0].fact,
          source: topics[0].url,
          revision:
            "真人阿禾先提生活疑问，芽宝用一个可拍的对照解释，阿禾追问再带出商品。区分类别常识和单品证据，不虚构实测。",
        },
        "/scripts",
      );
      scripts.forEach((s, i) => {
        const section = sections[i];
        section.open = i === 0;
        node(section, "h4", s.title);
        s.shots.forEach((shot, k) => {
          node(section, "p", k + 1 + " · " + shot.action);
          node(section, "b", shot.line);
        });
      });
      status.textContent =
        scripts.length + " 个知识点 · 展开查看出处与分镜，发布前请核对原文。";
    } catch (e) {
      status.textContent = e.message;
    }
  }
  $("research").disabled = false;
};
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
