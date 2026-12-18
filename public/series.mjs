const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
const inputs = { refs: [], products: [] };
const seed = new URLSearchParams(location.search).get("seed");
const labels = {
  working: "制作中",
  pending: "待制作",
  ready: "待审核",
  unseen: "待审核",
  pass: "已通过",
  reject: "已淘汰",
  failed: "失败",
};
const versions = ["原构图", "细节特写", "提问开场"];
let batch,
  index = 0,
  uploads = 0,
  waiting = false,
  timer;
const msg = (s) => ($("alert").textContent = s);
async function post(url, data) {
  const r = await fetch(url, {
    method: "POST",
    headers: { "x-shimu": "1" },
    body: data instanceof Blob ? data : JSON.stringify(data),
  });
  if (!r.ok) throw Error(await r.text());
  return url === "/pack" ? r.blob() : r.json();
}
const call = (data) => post("/series", data);
function totals() {
  const r = inputs.refs.length,
    p = inputs.products.length,
    c = +$("count").value;
  $("total").textContent = uploads
    ? "正在上传…"
    : r +
      " 条参考片 × " +
      p +
      " 件商品 × " +
      c +
      " 版 = " +
      r * p * c +
      " 条预览";
  $("createBatch").disabled =
    !!uploads || waiting || !r || !p || !$("model").value;
}
function drawInputs() {
  for (const [kind, rows] of Object.entries(inputs)) {
    $(kind + "List").innerHTML = rows
      .map(
        (row, i) =>
          `<div class="entry">${kind === "refs" ? `<video muted playsinline preload="metadata" src="/media/${row.id}"></video><div>${esc(row.name)}</div>` : `<img src="/media/${row.id}" alt=""><div><input data-title="${i}" maxlength="24" aria-label="商品名称" value="${esc(row.title)}"><input data-facts="${i}" maxlength="90" aria-label="商品卖点" placeholder="已核实卖点，可选" value="${esc(row.facts)}"></div>`}<button aria-label="移除" data-del="${kind}:${i}">×</button></div>`,
      )
      .join("");
  }
  totals();
}
for (const kind of Object.keys(inputs)) {
  $(kind).onchange = async () => {
    const files = Array.from($(kind).files);
    $(kind).value = "";
    uploads++;
    totals();
    msg("");
    try {
      for (const f of files) {
        const ext = f.name.split(".").pop().toLowerCase();
        if (
          !(
            kind === "refs" ? /^(mp4|webm|mov)$/ : /^(jpg|jpeg|png|webp)$/
          ).test(ext)
        )
          throw Error("文件格式不支持");
        const data = await post("/upload?ext=" + ext, f);
        inputs[kind].push({
          id: data.id,
          name: f.name,
          title: f.name.replace(/\.[^.]+$/, "").slice(0, 24),
          facts: "",
        });
        drawInputs();
      }
    } catch (e) {
      msg(e.message);
    } finally {
      uploads--;
      totals();
    }
  };
}
$("setup").oninput = (e) => {
  const d = e.target.dataset;
  for (const k of ["title", "facts"])
    if (d[k] !== undefined) inputs.products[d[k]][k] = e.target.value;
  totals();
};
$("setup").onclick = (e) => {
  if (!e.target.dataset.del) return;
  const [kind, i] = e.target.dataset.del.split(":");
  inputs[kind].splice(+i, 1);
  drawInputs();
};
$("library").onchange = () => {
  const el = $("library");
  if (!el.value) return;
  if (!inputs.refs.some((r) => r.id === el.value))
    inputs.refs.push({ id: el.value, name: el.selectedOptions[0].text });
  el.value = "";
  drawInputs();
};
$("createBatch").onclick = async () => {
  waiting = true;
  totals();
  msg("");
  $("createBatch").textContent = "正在检查参考片…";
  try {
    const b = await call({
      op: "create",
      ...inputs,
      count: +$("count").value,
      model: $("model").value,
      seed,
    });
    location.href = "/series.html?id=" + b.id;
  } catch (e) {
    msg(e.message);
  } finally {
    waiting = false;
    totals();
    $("createBatch").textContent = "拆镜并估算用量";
  }
};
const button = (op, label, primary = false) =>
  `<button data-op="${op}" class="${primary ? "cta" : "outline"}">${label}</button>`;
const passed = () => batch.tasks.filter((t) => t.review === "pass" && t.output);
const title = (t) => batch.products[t.product].title + " · " + versions[t.v];
const state = (t) => (t.output ? t.review : t.state);
function draw() {
  const { tasks, refs, estimate } = batch,
    working = batch.state === "running",
    ready = tasks.filter((t) => t.output).length;
  const approved = passed().length;
  $("stats").textContent =
    "预览 " +
    ready +
    " / " +
    tasks.length +
    "　通过 " +
    approved +
    "　失败 " +
    tasks.filter((t) => t.state === "failed").length;
  $("meter").max = tasks.length;
  $("meter").value = ready;
  let actions = "";
  if (working)
    actions = button("pause", batch.pause ? "正在暂停" : "暂停后续制作");
  else if (tasks[0].state === "pending")
    actions = button("sample", "制作首条样片", true);
  else if (
    tasks[0].review === "pass" &&
    tasks.some((t) => t.state === "pending")
  )
    actions = button(
      "remaining",
      "制作剩余 " + tasks.filter((t) => t.state === "pending").length + " 条",
      true,
    );
  if (approved) actions += button("pack", "打包已通过 " + approved + " 条");
  $("actions").innerHTML = actions;
  $("usage").textContent =
    (working
      ? "服务器制作中，关页后可从最近批次查看。"
      : tasks[0].output && tasks[0].review !== "pass" && tasks.length > ready
        ? "请先审核通过第 1 条样片。"
        : "") +
    "待制作预计用量为 " +
    estimate.analysis +
    " 次参考片分析、" +
    estimate.edits +
    " 次换品图片编辑。";
  $("templates").innerHTML = refs
    .map(
      (r, i) =>
        `<span>片 ${i + 1} · ${esc(r.name)} · ${r.frames.length} 镜 · ${r.analyzed ? "模板已缓存" : "原片 " + r.duration.toFixed(2) + " 秒"}</span>`,
    )
    .join("");
  const visible = tasks
    .map((t, i) => i)
    .filter((i) => !$("filter").value || $("filter").value === state(tasks[i]));
  if (!visible.includes(index)) index = visible[0] ?? -1;
  const scroll = $("list").scrollTop;
  $("list").innerHTML =
    visible
      .map((i) => {
        const t = tasks[i],
          s = state(t);
        return `<button data-i="${i}" class="entry ${i === index ? "on" : ""}"><img src="/media/${batch.products[t.product].id}" alt=""><div>${i + 1}. ${esc(title(t))}<p>参考片 ${t.ref + 1} · ${esc(t.stage || refs[t.ref].name)}</p></div><span class="tag ${s === "pass" ? "done" : ["reject", "failed"].includes(s) ? "failed" : ""}">${labels[s]}</span></button>`;
      })
      .join("") || "<p>当前筛选没有任务</p>";
  $("list").scrollTop = scroll;
  const t = tasks[index],
    box = $("preview");
  if (!t) {
    box.innerHTML = "请选择其他筛选条件";
    delete box.dataset.key;
    return;
  }
  const frames = batch.pairs[t.ref + "-" + t.product]?.filter(Boolean) || [];
  const key = [
    index,
    t.output,
    t.state,
    t.review,
    working,
    t.stage,
    frames.length,
  ].join("/");
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.innerHTML = `<h2>${index + 1}. ${esc(title(t))}</h2>${t.output ? `<video controls muted playsinline src="/media/${t.output}"></video><p class="copy" role="note">静音静帧换品预览：无人声、无配乐，仅核对画面与节奏。</p>` : `<img class="mainPic" alt="目标商品" src="/media/${batch.products[t.product].id}">`}
 ${t.opening ? `<p class="copy">开场文案　${esc(t.opening)}</p>` : ""}${t.notice ? `<p class="copy" role="alert">${esc(t.notice)}</p>` : ""}<p>${esc(t.error || t.stage || labels[state(t)])} · ${frames.length} / ${refs[t.ref].frames.length} 张换品图</p>
 <div class="buttons">${!working && t.output ? button("pass", "通过", true) + button("reject", "淘汰") + button("unseen", "撤销审核") + (t.v ? button("caption", "改开场文案") : "") : ""}${!working && t.state === "failed" ? button("retry", "重试此条") : ""}
 <a href="/media/${refs[t.ref].id}" target="_blank" rel="noopener">参考原片</a>${t.output ? `<a href="/media/${t.output}" download="${esc(title(t))}.mp4">下载预览</a>` : ""}</div>
 <div id="frames">${frames.map((id) => `<a href="/media/${id}" target="_blank" rel="noopener"><img alt="换品图" src="/media/${id}"></a>`).join("")}</div>`;
}
async function pack() {
  const rows = passed().map((t, i) => ({
    id: t.output,
    name:
      "ref" +
      (t.ref + 1) +
      "/item" +
      (t.product + 1) +
      "/" +
      versions[t.v] +
      ".mp4",
    review: title(t),
    shots: batch.refs[t.ref].frames.map((frames, n) => ({
      frames,
      anchor: batch.pairs[t.ref + "-" + t.product][n],
    })),
  }));
  const link = document.createElement("a");
  link.href = URL.createObjectURL(await post("/pack", rows));
  link.download = "通过的预览.zip";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}
const id = new URLSearchParams(location.search).get("id");
async function update(op = "status") {
  if (waiting) return;
  clearTimeout(timer);
  waiting = true;
  msg("");
  try {
    if (op === "pack") return await pack();
    if (
      ["retry", "sample", "remaining"].includes(op) &&
      !confirm(
        (op === "retry" ? "重试中断的步骤可能重复计费。" : "") +
          "只制作静音换品预览。未缓存的参考分析、换品编辑将按量计费，不调用 Muse。确认继续？",
      )
    )
      return;
    let text;
    if (op === "caption") {
      text = prompt(
        "修改前两秒文案（1–18 字），只重新合成，完成后回到待审核。",
        batch.tasks[index].opening,
      );
      if (!text || text === batch.tasks[index].opening) return;
      msg("正在重新合成预览…");
    }
    const review = ["pass", "reject", "unseen"].includes(op);
    batch = await call({
      id,
      op: review ? "review" : op,
      index,
      value: op,
      text,
      version: batch?.version,
    });
    msg("");
    draw();
  } catch (e) {
    msg(e.message + "　请刷新查看最新进度。");
  } finally {
    waiting = false;
    if (batch?.state === "running") timer = setTimeout(() => update(), 3000);
  }
}
$("queue").onclick = (e) => {
  const d = e.target.closest("button")?.dataset;
  if (d?.i !== undefined) {
    index = +d.i;
    draw();
  }
  if (d?.op) update(d.op);
};
$("filter").onchange = draw;
async function init() {
  if (id) {
    $("setup").hidden = true;
    $("queue").hidden = false;
    $("new").hidden = false;
    return update();
  }
  const { models } = await (await fetch("/models")).json();
  for (const m of models) $("model").add(new Option(m, m));
  if (seed) {
    const j = await post("/match", { op: "status", id: seed });
    inputs.refs.push({ id: j.video, name: j.name + " 原片" });
    inputs.products.push({
      id: j.photos[0],
      title: j.name.slice(0, 24),
      facts: "",
    });
  }
  drawInputs();
  const list = await call({ op: "list" });
  $("recent").innerHTML =
    list
      .map(
        (b) =>
          `<a class="entry" href="?id=${b.id}">${esc(b.name)} · ${b.ready}/${b.count}　${new Date(b.created).toLocaleString()}</a>`,
      )
      .join("") || "<p>制作首条样片后可在这里继续。</p>";
  for (const b of list)
    for (const r of b.refs)
      if (![...$("library").options].some((o) => o.value === r.id))
        $("library").add(new Option(r.name, r.id));
}
init().catch((e) => msg(e.message));
