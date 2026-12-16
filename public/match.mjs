import { matchNotes } from "./reports.mjs";
import { storyboard } from "./details.mjs";
const key = "shimu-match";
const labels = {
  quote: "已识别切点",
  planning: "分析动作 · 关键帧换品",
  checking: "核对人物、背景和动作",
  review: "有差异待确认",
  checked: "已核对动态片段",
  ready: "检查换品效果",
  generating: "Muse 分段生成",
  rendering: "按原片切点合成",
  paused: "已暂停",
  partial: "部分镜头生成失败",
  done: "成片已导出",
};
const active = (s) =>
  ["checking", "planning", "generating", "rendering"].includes(s);

export function matchUI({ post, page, esc }) {
  const $ = (s) => document.querySelector(s);
  const base = $("#match");
  const banner = $("#lastMatch");
  let timer,
    current,
    busy = false;
  const send = (data) => post("/match", JSON.stringify(data));
  function remember(id) {
    banner.hidden = false;
    banner.href = "#match=" + id;
    try {
      localStorage.setItem(key, id);
    } catch {}
  }
  function draw(j) {
    const { shots, state } = j,
      count = shots.length,
      done = shots.filter((s) => s.clip).length,
      n = shots.filter((s) => s.anchor).length,
      failed = shots.filter((s) => s.failed).length;
    const action = (op, text) =>
      `<button class="primary" data-op="${op}">${text}</button>`;
    let controls = "";
    if (state === "quote" || (state === "paused" && (!j.plan || n < count)))
      controls = action("prepare", n ? "继续关键帧换品" : "生成剧本与换品首帧");
    else if (state === "review")
      controls = action("approve", "已核对，接受所列差异");
    else if (state === "checked")
      controls = action("finish", "合成已核对的片段");
    else if (
      state === "paused" &&
      j.continuity &&
      (!j.preflight || done === count)
    )
      controls = action("audit", "重新检查连贯性");
    else if (["ready", "partial", "paused"].includes(state)) {
      if (failed)
        controls = action(
          "retry",
          "重试失败并继续剩余 " + (count - done) + " 镜",
        );
      else
        controls = action(
          "generate",
          state === "ready" ? "确认分镜，开始生成" : "继续未完成镜头",
        );
      if (!j.preview || j.preview.missing !== count - done)
        controls += action("preview", "先看节奏预览 · 不调用 Muse");
    } else if (active(state) && state !== "rendering")
      controls = action("pause", j.pause ? "正在等待在途任务" : "暂停后续提交");
    const sound =
      j.sound === "source"
        ? "原片音轨"
        : j.sound === "beat"
          ? "自动配乐＋动作原声"
          : "仅动作原声";
    const casting =
      j.cast === "product" ? "优先使用商品图 1 的模特" : "保留原片人物";
    const notice =
      state === "quote"
        ? "预计 1 次剧本分析、" +
          Math.ceil(count / 4) +
          " 次图片编辑" +
          (j.continuity ? "、1 次首帧检查" : "") +
          "。确认换品效果后才提交 Muse。"
        : (j.plan ? "剧本已生成，可在下方逐镜核对。" : "") ||
          "保留原片画幅，按起始、中间、结束三帧分析每个镜头。";
    const output = j.output || j.preview;
    const note =
      j.error ||
      (output?.missing
        ? output.missing === count
          ? "当前是静帧分镜预览，不展示连续动作。"
          : "预览含 " + output.missing + " 个静帧补位镜头。"
        : "");
    try {
      for (const work of [j.preview, j.output])
        if (work?.id)
          localStorage.setItem("shimu-notes:" + work.id, "#match=" + j.id);
      const historyKey = key + ":" + j.id;
      if (!localStorage.getItem(historyKey))
        localStorage.setItem(historyKey, j.name);
    } catch {}
    $("#matchTop").innerHTML =
      `<small>按原片换品　/　${j.duration.toFixed(2)} 秒　/　${count} 镜</small><h2>${esc(j.name)}</h2><b>${labels[state]}　·　换品 ${n}/${count}　·　视频 ${done}/${count}</b><progress max="${count * 2}" value="${n + done}"></progress><p>${esc(notice)}${j.requests ? " " + j.requests + " 段动态任务，连续动作按顺序生成。" : ""}</p>${j.review?.warnings?.length ? "<p role='alert'>" + (j.review.accepted ? "已接受差异" : "请核对下方标记") + " · " + j.review.warnings.map((w) => "第 " + w.index + " 镜 " + esc(w.reason)).join(" / ") + "</p>" : ""}<p>后台执行，可关页或返回复刻继续制作。每镜 3 个参考帧 · ${casting} · ${sound}</p>${note ? `<p role="alert">${esc(note)}</p>` : ""}<div class="matchActions">${controls}<a href="/media/${j.video}" target="_blank" rel="noopener">查看原片</a>${n === count && j.photos.length === 1 ? `<a href="/series.html?seed=${j.id}">旧版批量静帧预览 →</a>` : ""}</div>`;
    if (output && $("#matchOutput video")?.dataset.id !== output.id)
      $("#matchOutput").innerHTML =
        `<video data-id="${output.id}" src="/media/${output.id}" controls playsinline></video><a download="${esc(output.name)}" href="/media/${output.id}">${j.output ? "下载成片" : "下载节奏预览"}</a>`;
    storyboard($("#matchGrid"), matchNotes(j));
  }
  async function refresh(op = "status") {
    if (busy || !current) return;
    const id = current;
    busy = true;
    clearTimeout(timer);
    try {
      const j = await send({ op, id });
      if (id !== current) return;
      $("#matchError").textContent = "";
      draw(j);
      if (active(j.state)) timer = setTimeout(() => refresh(), 5000);
    } catch (e) {
      $("#matchError").textContent =
        e.message + " · 刷新页面查询原任务，不会重新提交。";
    } finally {
      busy = false;
      if (id !== current) refresh();
    }
  }
  function open(id) {
    if (!/^[a-f0-9-]{36}$/.test(id)) return;
    current = id;
    remember(id);
    page("match");
    history.replaceState(null, "", "#match=" + id);
    $("#matchOutput").innerHTML = "";
    $("#matchTop").textContent = "正在读取分镜…";
    $("#matchGrid").innerHTML = "";
    refresh();
  }
  base.onclick = (e) => {
    const btn = e.target.closest("[data-op]");
    if (!btn || busy) return;
    const op = btn.dataset.op;
    if (
      op === "audit" &&
      !confirm("将调用一次剧本模型检查连贯性，可能计费。继续？")
    )
      return;
    const total = $("#matchGrid").querySelectorAll(".shotnote").length;
    if (
      op === "prepare" &&
      !confirm(
        "将参考帧和商品图发给配置的模型做分析、图片编辑和连贯性检查，可能计费。请确认拥有素材和人物肖像的使用授权。",
      )
    )
      return;
    if (
      ["generate", "retry"].includes(op) &&
      !confirm(
        "全片 " +
          total +
          " 镜，连续短镜可共用一段，每段申请 5 秒，完成后用剧本模型核对接点。仅提交待生成镜头，明确失败后重试会重新计费。公网 HTTP 网关可能泄露密钥和素材。继续？",
      )
    )
      return;
    refresh(op);
  };
  banner.onclick = (e) => {
    e.preventDefault();
    open(banner.hash.slice(7));
  };
  try {
    const old = localStorage.getItem(key);
    if (old) remember(old);
  } catch {}
  if (location.hash.startsWith("#match=")) open(location.hash.slice(7));
  window.addEventListener("hashchange", () => {
    if (location.hash.startsWith("#match=")) open(location.hash.slice(7));
  });
  return async (data) => {
    const j = await send({ op: "inspect", ...data });
    try {
      localStorage.setItem(
        key + ":" + j.id,
        j.name + " · " + new Date().toLocaleString(),
      );
    } catch {}
    open(j.id);
  };
}
