import { genres as styles } from "./genres.mjs";
import { remix } from "./remix.mjs";
import { submit } from "./tasks.mjs";
const $ = (id) => document.getElementById(id);
const selected = new Set(styles.slice(0, 3).map((s) => s[0]));
const files = { refs: [], products: [] };
let gateway;
function update() {
  const n = files.refs.length * files.products.length * selected.size;
  $("hint").textContent = n
    ? files.refs.length +
      " 条参考 × " +
      files.products.length +
      " 件商品 × " +
      selected.size +
      " 种风格" +
      " · Muse 原声，按量计费"
    : "已选 " + selected.size + " 种风格 · Muse 动态视频与原声";
  $("go").textContent = n ? "一键生成 " + n + " 条" : "开始批量复刻";
  $("all").textContent = selected.size === styles.length ? "恢复推荐" : "全选";
  for (const btn of $("styles").children)
    btn.setAttribute("aria-pressed", selected.has(btn.dataset.style));
}
for (const [id, label, hook] of styles) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.dataset.style = id;
  btn.innerHTML =
    '<span class="scene"><b>' +
    label +
    "</b><small>" +
    hook +
    "</small></span>";
  btn.onclick = () => {
    if (selected.has(id)) selected.delete(id);
    else selected.add(id);
    update();
  };
  $("styles").append(btn);
}
$("all").onclick = () => {
  const n = selected.size === styles.length ? 3 : styles.length;
  selected.clear();
  styles.slice(0, n).forEach(([id]) => selected.add(id));
  update();
};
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
    "/upload?ext=" +
      f.name.split(".").pop().toLowerCase() +
      (ref ? "&detect=1" : ""),
    { method: "POST", headers: { "x-shimu": "1" }, body: f },
  );
  if (!r.ok) throw Error(await r.text());
  const { id, duration, cuts } = await r.json();
  if (ref && duration > 60) throw Error("参考视频最长 60 秒");
  return { id, duration, cuts, name: f.name };
}
$("simple").onsubmit = async (e) => {
  e.preventDefault();
  const n = files.refs.length * files.products.length * selected.size;
  const model = $("model").value;
  $("error").textContent = "";
  if (!n || n > 36)
    return ($("error").textContent = n
      ? "每批最多 36 条，请减少素材或风格。"
      : "请上传参考视频、商品图，并至少保留一种风格。");
  if (!gateway?.enabled && !gateway?.plain)
    return ($("error").textContent = "当前未配置 Muse，请检查视频服务。");
  $("simple").inert = true;
  $("notice").hidden = true;
  try {
    $("go").textContent = "上传中，请勿关页…";
    const [refs, products] = await Promise.all(
      Object.values(files).map(async (items, i) => {
        const result = [];
        for (const f of items) result.push(await upload(f, i === 0));
        return result;
      }),
    );
    const counts = refs.map(
      (ref) => remix(ref, [products[0]], "", "").shots.length,
    );
    const shots =
      counts.reduce((a, b) => a + b, 0) * products.length * selected.size;
    if (
      !confirm(
        "共 " +
          n +
          " 条视频，将提交 " +
          shots +
          " 个 Muse 镜头" +
          (model ? "、" + n + " 次剧本改编" : "") +
          "，按量计费。" +
          (gateway.plain
            ? "当前网关使用明文 HTTP，密钥与素材可能被截获。"
            : "") +
          "确认提交？",
      )
    )
      return;
    $("go").textContent = "提交中，请勿关页…";
    const jobs = [];
    for (const [r, ref] of refs.entries())
      for (const [i, pic] of products.entries())
        for (const theme of selected) {
          const title = $("title").value.trim();
          jobs.push(
            submit({
              mode: "muse-video",
              genre: theme,
              confirmed: counts[r],
              confirmPlain: !!gateway.plain,
              video: ref.id,
              filename: "参考" + (r + 1) + "-商品" + (i + 1),
              photos: [pic.id],
              title,
              claims: "",
              model,
            }),
          );
        }
    const results = await Promise.allSettled(jobs);
    const failed = results.filter((r) => r.status === "rejected");
    $("notice").hidden = false;
    $("notice").querySelector("span").textContent =
      "已提交 " +
      (n - failed.length) +
      " / " +
      n +
      " 条，可关闭页面或继续制作。";
    if (failed.length)
      throw Error(failed[0].reason.message + "，请先查看进度，避免重复提交。");
  } catch (e) {
    $("error").textContent = e.message;
  } finally {
    $("simple").inert = false;
    update();
  }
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
