import { styles } from "./styles.mjs";
import { renderKinetic } from "./kinetic.mjs";
import { submit } from "./tasks.mjs";
const $ = (id) => document.getElementById(id);
const selected = new Set(styles.slice(0, 3).map((s) => s[0]));
const files = { refs: [], products: [] };
let version = 0;
const mode = (id) => (id === "palette" ? "palette" : "slide");
async function previews(file) {
  const revision = ++version;
  const pic = new Image();
  pic.src = file ? URL.createObjectURL(file) : "/samples.png";
  try {
    await pic.decode();
    const base = document.createElement("canvas");
    const side = pic.width / 3;
    base.width = 480;
    base.height = file
      ? Math.max(1, Math.min(1600, Math.round((480 * pic.height) / pic.width)))
      : 480;
    const ctx = base.getContext("2d");
    if (file) ctx.drawImage(pic, 0, 0, base.width, base.height);
    else ctx.drawImage(pic, 2, side + 2, side - 4, side - 4, 0, 0, 480, 480);
    for (const [id] of styles) {
      if (revision !== version) return;
      const frame = await renderKinetic(
        {
          rhythm: { bpm: 120, phase: 0, style: mode(id), theme: id },
          shots: [
            {
              start: 0,
              end: 3,
              seconds: 3,
              productIndex: 0,
              caption: "今日精选",
              line: "",
            },
          ],
          ref: { duration: 3 },
          products: [{}],
        },
        { preview: true, load: async () => base },
      );
      $(id).getContext("2d").drawImage(frame, 0, 280, 720, 720, 0, 0, 300, 300);
    }
  } finally {
    if (file) URL.revokeObjectURL(pic.src);
  }
}
function update() {
  const n = files.refs.length * files.products.length * selected.size;
  $("hint").textContent = n
    ? files.refs.length +
      " 条参考 × " +
      files.products.length +
      " 件商品 × " +
      selected.size +
      " 种风格" +
      ($("model").value ? " · 模型按量计费" : " · 模板合成")
    : "已选 " + selected.size + " 种风格 · 自动卡点配乐";
  $("go").textContent = n ? "一键生成 " + n + " 条" : "开始批量复刻";
  $("all").textContent = selected.size === styles.length ? "恢复推荐" : "全选";
  for (const btn of $("styles").children)
    btn.setAttribute("aria-pressed", selected.has(btn.dataset.style));
}
for (const [id, label] of styles) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.dataset.style = id;
  btn.innerHTML =
    '<canvas width="300" height="300" id="' + id + '"></canvas>' + label;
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
    if (!video)
      previews(items[0]).catch(() => {
        $("error").textContent = "商品图预览失败，请检查图片";
      });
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
  const { id, duration } = await r.json();
  if (ref && duration > 60) throw Error("参考视频最长 60 秒");
  return { id, name: f.name };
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
  if (
    model &&
    !confirm(
      "将进行 " + n + " 次剧本改编，会发送参考帧和商品图并按量计费，继续吗？",
    )
  )
    return;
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
    $("go").textContent = "提交中，请勿关页…";
    const jobs = [];
    for (const [r, ref] of refs.entries())
      for (const [i, pic] of products.entries())
        for (const theme of selected) {
          const title = $("title").value.trim();
          jobs.push(
            submit({
              mode: mode(theme),
              theme,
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
  .then(({ models }) => models.forEach((m) => $("model").add(new Option(m, m))))
  .catch(() => {});
update();
previews().catch(() => {});
