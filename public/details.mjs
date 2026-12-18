const url = (id) => "/media/" + encodeURIComponent(id);
const esc = (value) =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const image = (id, label) =>
  '<a href="' +
  url(id) +
  '" target="_blank" rel="noopener"><img loading="lazy" alt="' +
  esc(label) +
  '" src="' +
  url(id) +
  '"></a>';
const field = (key, text) =>
  "<p><strong>" + key + "</strong>" + esc(text) + "</p>";
export function storyboard(box, n) {
  const open = new Set(
    [...box.querySelectorAll("details[open]")].map((el) => el.dataset.n),
  );
  const match = n.mode === "match";
  const rows = n.shots;
  const lines = rows.map((s) => s.line).filter(Boolean);
  const title = match
    ? "按原片换品"
    : n.mode === "muse-video"
      ? "商品图生成"
      : n.mode
        ? "卡点合成"
        : "图文合成";
  const shotList = rows
    .map((s, i) => {
      const sample = s.sampled === false ? "此镜未单独抽帧" : s.source;
      return (
        '<article class="shotnote"><header><b>' +
        String(i + 1).padStart(2, "0") +
        "　" +
        esc(s.title || "待分析") +
        "</b><small>" +
        s.start.toFixed(2) +
        "–" +
        s.end.toFixed(2) +
        " 秒 · " +
        esc(s.stage) +
        (s.stage === "生成中" && Number.isFinite(s.progress)
          ? " " + s.progress + "%"
          : "") +
        "</small></header>" +
        (s.strip
          ? '<div class="strip">' +
            image(s.strip, "原片首、中、尾三帧") +
            "<small>原片首帧　/　中帧　/　尾帧</small></div>"
          : "") +
        '<div class="shotbody">' +
        (s.anchor
          ? "<figure>" +
            image(s.anchor, "换品首帧") +
            "<figcaption>换品首帧</figcaption></figure>"
          : "") +
        "<div>" +
        field("原片", sample || "等待画面分析") +
        (s.flow
          ? field(
              "场景 " +
                s.flow.scene +
                " · " +
                { continue: "动作延续", cut: "同场切镜", scene: "场景起点" }[
                  s.flow.link
                ],
              s.flow.cast + " / " + s.flow.setting,
            ) + field("动作", s.flow.start + " → " + s.flow.end)
          : "") +
        (s.warning ? field("核对", s.warning) : "") +
        field("改编", s.action || "等待剧本生成") +
        field(
          "台词",
          s.action
            ? s.line ||
                (n.sound === "source" ? "沿用原片音轨，未转录" : "无新增台词")
            : "待生成",
        ) +
        (s.caption && s.caption !== s.line ? field("字幕", s.caption) : "") +
        (s.product ? field("商品", "图 " + s.product) : "") +
        '<div class="shotlinks"><a href="' +
        url(n.video) +
        "#t=" +
        s.start +
        "," +
        s.end +
        '" target="_blank" rel="noopener">播放原片此段 ↗</a>' +
        (s.seed
          ? '<a href="' +
            url(s.seed) +
            '" target="_blank" rel="noopener">继承的上一段尾帧 ↗</a>'
          : "") +
        (s.clip
          ? '<a href="' +
            url(s.clip) +
            (s.range ? "#t=" + s.range : "") +
            '" target="_blank" rel="noopener">查看生成镜头 ↗</a>'
          : "") +
        "</div></div></div>" +
        (s.prompt
          ? '<details data-n="' +
            i +
            '" ' +
            (open.has(String(i)) ? "open" : "") +
            "><summary>Muse 生成提示词</summary><p>" +
            esc(s.prompt) +
            "</p></details>"
          : "") +
        "</article>"
      );
    })
    .join("");
  box.innerHTML =
    '<div class="notes"><h3>01　素材与拆镜</h3><p>' +
    esc(title) +
    " · " +
    Number(n.duration).toFixed(2) +
    " 秒 · " +
    (rows.length ? rows.length + " 镜" : "等待编排") +
    " · " +
    esc(n.model) +
    '</p><div class="inputs"><a href="' +
    url(n.video) +
    '" target="_blank" rel="noopener">查看原片 ↗</a>' +
    n.photos.map((id, i) => image(id, "商品图 " + (i + 1))).join("") +
    "</div>" +
    "<h3>02　改编剧本</h3><p>" +
    esc(
      n.summary ||
        (rows[0]?.action
          ? "按下方各镜动作与字幕编排。"
          : "生成后会显示全片概要、动作和台词。"),
    ) +
    "</p>" +
    (lines.length
      ? field("全文", lines.join("　"))
      : rows[0]?.action
        ? n.sound === "source"
          ? "<p>保留原片音轨，未转录对白或校正口型。</p>"
          : "<p>本片没有新增口播台词，按画面动作展示。</p>"
        : "") +
    (n.warnings?.length
      ? field(
          "核对",
          "第 " + n.warnings.join("、") + " 镜存在未证实卖点，已隐藏对应台词。",
        )
      : "") +
    "<h3>03　逐镜对照</h3>" +
    shotList +
    "</div>";
}
export function watchReport(post, page) {
  const panel = document.querySelector("#report");
  let timer;
  async function refresh(id) {
    clearTimeout(timer);
    try {
      const j = await post("/background", JSON.stringify({ op: "notes", id }));
      if (location.hash !== "#report=" + id) return;
      const top = panel.querySelector(".reporthead");
      top.innerHTML =
        "<h2>" +
        esc(j.name) +
        "</h2><p>" +
        esc(j.stage) +
        (j.error ? " · " + esc(j.error) : "") +
        "</p>";
      if (j.notes) storyboard(panel.querySelector(".sheet"), j.notes);
      else panel.querySelector(".sheet").textContent = "旧任务没有保留剧本。";
      const result = panel.querySelector(".export");
      if (j.output && !result.children.length) {
        result.innerHTML =
          '<h3>04　合成结果</h3><video controls playsinline preload="metadata" src="' +
          url(j.output.id) +
          '"></video><a href="' +
          url(j.output.id) +
          '" download>下载 MP4</a><button type="button" class="link">有声重播</button>' +
          (j.output.silent
            ? '<p role="note">此成片无人声台词' +
              (j.output.sound === "beat" ? "，仅合成配乐。" : "。") +
              "</p>"
            : "");
        const v = result.querySelector("video");
        result.querySelector("button").onclick = async () => {
          v.muted = false;
          v.currentTime = 0;
          try {
            await v.play();
          } catch {
            result.querySelector("button").textContent =
              "请再点一次播放器，声音已开启";
          }
        };
      }
      if (["queued", "running"].includes(j.state))
        timer = setTimeout(() => refresh(id), 3500);
    } catch {
      panel.querySelector(".reporthead").textContent =
        "无法读取制作详情，请刷新重试。";
    }
  }
  function open() {
    const id = location.hash.match(/^#report=([a-f0-9-]{36})$/)?.[1];
    if (!id) return;
    page("report");
    history.replaceState(null, "", "#report=" + id);
    panel.querySelector(".reporthead").textContent = "正在读取制作详情…";
    panel.querySelector(".sheet").replaceChildren();
    panel.querySelector(".export").replaceChildren();
    refresh(id);
  }
  window.addEventListener("hashchange", open);
  open();
}
