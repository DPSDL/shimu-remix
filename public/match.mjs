import { videoEstimate } from "./estimate.mjs";
import { active, workspace, taskTitle } from "./matchview.mjs";
const key = "shimu-match";
export function matchUI({ post, page, esc }) {
  const $ = (s) => document.querySelector(s);
  const base = $("#match");
  const ui = workspace(base);
  const banner = $("#lastMatch");
  let timer,
    current,
    busy = false,
    failedCount = 0,
    remainingCount = 0,
    retryPlan, estimate, cap;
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
      failed = shots.filter((s) => s.failed && !s.clip).length;
    retryPlan = j.retryPlan;
    cap = j.segmentMax || 30;
    estimate = (j.cutReview || j.segmentStarts) && state === "ready" ? videoEstimate([j]) : "";
    failedCount = retryPlan?.failed ?? failed;
    remainingCount = count - done;
    const action = (op, text) =>
      `<button class="${op === "pause" || op === "preview" ? "mv-secondary" : "primary"}" data-op="${op}" ${op === "pause" && j.pause ? "disabled" : ""}>${text}</button>`;
    let controls = "";
    if (state === "quote" || (state === "paused" && (!j.plan || n < count)))
      controls = action("prepare", n ? "继续关键帧换品" : "生成剧本与分镜");
    else if (state === "review") controls = action("audit", "AI 重新检查");
    else if (state === "checked")
      controls = action("finish", "合成已核对的片段");
    else if (
      state === "paused" &&
      j.continuity &&
      (!j.preflight ||
        (j.preflight.warnings.length && !j.preflight.accepted) ||
        done === count)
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
          state === "ready" ? "生成视频" : "继续未完成镜头",
        );
      if (failed && retryPlan?.cuts.length)
        controls += action("splitRetry", "拆短失败长段再重试");
      if (!j.preview || j.preview.missing !== count - done)
        controls += action("preview", "先看节奏预览 · 不调用 Muse");
    } else if (active(state) && state !== "rendering")
      controls = action(
        "pause",
        j.pause ? "等待已提交请求返回" : "暂停后续提交",
      );
    for (const [i, s] of shots.entries()) {
      if (s.shortClip)
        controls +=
          '<a target="_blank" rel="noopener" href="/media/' +
          encodeURIComponent(s.shortClip.id) +
          '">查看第 ' +
          (i + 1) +
          " 镜起的短片段</a>";
    }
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
      const currentName = localStorage.getItem(historyKey);
      if (!currentName || currentName.startsWith(j.name))
        localStorage.setItem(
          historyKey,
          taskTitle(j) + (currentName?.slice(j.name.length) || ""),
        );
    } catch {}
    ui.render(j, controls, note);
    const silentNote = output
      ? output.silent
        ? "本片无人声：Muse 未返回原声，配乐不会替代台词。"
        : output.sound === "beat" && output.voice === false
          ? "仅合成配乐，无人声台词。"
          : output.sound === "natural" && output.voice
            ? "点击播放器即可收听动作原声；浏览器可能拦截自动出声。"
            : ""
      : "";
    const outBox = $("#matchOutput");
    if (output && outBox.querySelector("video")?.dataset.id !== output.id)
      outBox.innerHTML = `<video data-id="${output.id}" src="/media/${output.id}" controls playsinline></video><a download="${esc(output.name)}" href="/media/${output.id}">${j.output ? "下载成片" : output.audit ? "下载审片版" : "下载节奏预览"}</a><button type="button" class="link" data-replay>有声重播</button>${silentNote ? `<p role="note">${silentNote}</p>` : ""}`;
    const replay = outBox.querySelector("[data-replay]");
    if (replay && !replay.onclick)
      replay.onclick = async () => {
        const v = outBox.querySelector("video");
        v.muted = false;
        v.currentTime = 0;
        try {
          await v.play();
        } catch {
          replay.textContent = "请再点一次播放器，声音已开启";
        }
      };
  }
  setInterval(() => {
    if (!base.hidden) ui.tick();
  }, 1000);
  async function refresh(op = "status", split = false) {
    if (busy || !current) return;
    const id = current;
    busy = true;
    clearTimeout(timer);
    try {
      const j = await send({
        op, id,
        ...(op === "retry" && retryPlan ? { revision: retryPlan.revision } : {}),
        ...(split ? { splitFailed: true } : {}),
      });
      if (id !== current) return;
      $("#matchError").textContent = "";
      draw(j);
      if (active(j.state)) timer = setTimeout(() => refresh(), 5000);
    } catch (e) {
      if (id !== current) return;
      $("#matchError").textContent =
        (e.message?.includes("<html") ? "当前网络无法访问工作台" : e.message) +
        " · 暂时无法同步，下次只查状态，不会重新提交。";
      timer = setTimeout(() => refresh(), 15000);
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
    $("#matchError").textContent = "";
    $("#matchTop").textContent = "正在读取分镜…";
    $("#matchGrid").innerHTML = "";
    refresh();
  }
  base.onclick = (e) => {
    const btn = e.target.closest("[data-op]");
    if (!btn || busy) return;
    const split = btn.dataset.op === "splitRetry";
    const op = split ? "retry" : btn.dataset.op;
    if (
      op === "audit" &&
      !confirm(
        "AI 将重新检查。未通过的分镜每镜累计最多修图两次，可能计费，不重发视频。继续？",
      )
    )
      return;
    const total = ui.total();
    if (
      op === "prepare" &&
      !confirm(
        "将参考帧和商品图发给配置的模型做分析、图片编辑和连贯性检查，可能计费。请确认拥有素材和人物肖像的使用授权。",
      )
    )
      return;
    if (
      op === "retry" &&
      !confirm(
        "全片 " +
          total +
          " 镜：失败 " +
          failedCount +
          " 镜，其余待生成 " +
          (Math.max(0, remainingCount - failedCount)) +
          " 镜（含待查询）。" +
          (retryPlan ? (split ? "拆分后" : "") +
            "预计最多新增 " + (retryPlan.seconds.length + (split ? retryPlan.cuts.length : 0)) +
            " 个请求，共申请 " + retryPlan.seconds.reduce((a,b) => a+b,0) + " 秒，不等于实际计费。" : "") +
          "进行中任务仅查询，不会重发已成功镜头。每组时长向上取整、至少 5 秒，重试可能重新计费。公网 HTTP 网关可能泄露密钥和素材。继续？",
      )
    )
      return;
    if (
      op === "generate" &&
      !confirm(
        estimate + "全片 " +
          total +
          " 镜，新任务使用 Muse Video 2.0，按原片节奏合并连续动作，每段申请 " + (cap === 5 ? "5" : "5–" + cap) + " 秒，旧任务沿用原设置。完成后用剧本模型核对接点。仅提交待生成镜头，明确失败后重试会重新计费。公网 HTTP 网关可能泄露密钥和素材。继续？",
      )
    )
      return;
    refresh(op, split);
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
  return async (data, gateway) => {
    const j = await send({ op: "inspect", ...data });
    const autoRun = !!gateway?.enabled && !j.cutReview;
    const cost =
      (j.cutReview ? "识别到 " + j.shots.length + " 个候选镜头。先由剧本模型分析缩略帧并合并连续动作。分镜就绪后另行确认视频请求数与用量。\n" : "") +
      "将分析参考片、编辑最多 " +
      Math.ceil(Math.min(80, j.shots.length) / 4) +
      " 组图片并检查分镜。有差异的分镜每镜最多额外修图两次并复审，按量计费。" +
      (autoRun
        ? "检查通过后自动生成，最多 " +
          j.shots.length +
          " 段 Muse 视频，每段最多 " + (j.segmentMax || 30) + " 秒，完成后检查连贯性，按量计费。" +
          (gateway.plain ? "公网 HTTP 传输可能暴露密钥和素材。" : "")
        : "文字和图片可能计费，暂不调用 Muse。");
    if (!confirm(cost + "请确认拥有素材与肖像使用授权，继续？")) return false;
    try {
      localStorage.setItem(
        key + ":" + j.id,
        taskTitle(j) + " · " + new Date().toLocaleString(),
      );
    } catch {}
    remember(j.id);
    try {
      localStorage.setItem("match-start:" + j.id, String(Date.now()));
    } catch {}
    try {
      await send({ op: "prepare", id: j.id, autoRun });
    } catch (e) {
      open(j.id);
      throw e;
    }
    return true;
  };
}
