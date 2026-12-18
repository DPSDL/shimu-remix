import { dialogue, chunks, summary } from "./pace.mjs";
function layers(line, i, host, upper) {
  return dialogue(line, i, host).flatMap(({ text, speaker }) =>
    chunks(text).map((t) => caption(t, i, upper, host, speaker)),
  );
}
import { caption } from "./cafe.mjs";
import { timing, presenter, framePosition, shotSources } from "./alien.mjs";
const stage = document.querySelector("#film");
const last = "shimu-film-last";
let active = false;
const safe = (t) =>
  String(t)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
async function send(path, body) {
  const r = await fetch(path, {
    method: "POST",
    headers: { "x-shimu": "1" },
    body,
  });
  if (!r.ok) throw Error(await r.text());
  return r.json();
}
function show(j) {
  const { cast } = presenter(j.host);
  const durations = j.shots.map((s, i) => s.seconds ?? timing[i]);
  const who = (i) =>
    j.pace
      ? [
          ...new Set(
            dialogue(j.shots[i].line, i, j.host).map((t) => t.speaker),
          ),
        ].join(" / ")
      : cast[i];
  const n = j.shots.filter((x) => x.clip).length;
  stage.hidden = false;
  stage.innerHTML = `<h2>${cast[1]} × 阿禾 · ${safe(j.status)}</h2><p>${j.local ? "本机试听 · 静态分镜" : "动态画面 " + n + " / 8 镜"}　·　30 秒　·　9:16　·　${j.local ? "系统合成音" : "AI 双人配音"}</p><progress max="8" value="${n}"></progress><div class="takes">${j.shots.map((s, i) => `<span>0${i + 1} ${who(i)} · ${durations[i]}s<br>${safe(s.stage)}</span>`).join("")}</div>`;
  const link = document.createElement("a");
  link.textContent = "本机进度与回看链接 ↗";
  link.href =
    location.pathname + location.search + "#film=" + encodeURIComponent(j.id);
  link.target = "_blank";
  link.className = "sampleFilm";
  stage.append(link);
  if (j.output || j.preview) {
    const url = "/media/" + encodeURIComponent(j.output || j.preview);
    if (!j.output && !j.local)
      stage.innerHTML += `<p>配音预览 · ${n} 镜为 Muse 动态画面，静帧补位：${j.shots.flatMap((s, i) => (s.clip ? [] : [i + 1])).join("、")} 镜。参考图不计入生成完成数。</p>`;
    stage.innerHTML += `<video controls playsinline preload="metadata" src="${url}"></video><a class="compact" download="拾幕-双人科普.mp4" href="${url}">下载 30 秒${j.output ? "成片" : "预览"}</a><p>发布前请核对人物、商品、知识表述和配音。</p>`;
  }
  if ((j.output || j.preview) && j.shots.every((s) => s.image && s.line)) {
    const review = document.createElement("details");
    review.innerHTML =
      '<summary>逐镜对照参考图和成片 · 点击跳转</summary><div class="verify">' +
      j.shots
        .map(
          (s, i) =>
            `<button type="button"><img loading="lazy" src="/media/${encodeURIComponent(s.image)}" alt="第${i + 1}镜参考"><span>0${i + 1} · ${who(i)} · ${s.clip ? "动态" : "静帧"}<br>${safe(s.line)}</span></button>`,
        )
        .join("") +
      "</div>";
    stage.append(review);
    const subtitle = document.createElement("details");
    subtitle.innerHTML =
      '<summary>调整字幕位置 · 本机合成</summary><p>勾选要放在画面上方的镜头，其他镜头使用下方字幕。保留现有画面与配音。</p><div class="takes">' +
      j.shots
        .map(
          (s, i) =>
            `<label><input type="checkbox" ${i === 3 ? "checked" : ""}> 镜头 ${i + 1}</label>`,
        )
        .join("") +
      '</div><button class="compact">仅重新合成字幕</button>';
    stage.append(subtitle);
    subtitle.querySelector("button").onclick = () => {
      if (active) return;
      const overlays = Array.from(
        subtitle.querySelectorAll("input"),
        (el, i) =>
          j.pace
            ? layers(j.shots[i].line, i, j.host, el.checked)
            : caption(j.shots[i].line, i, el.checked, j.host),
      );
      stage.textContent = "正在本机合成字幕…";
      track({ op: "recaption", id: j.id, overlays });
    };
    const v = stage.querySelector("video");
    review.querySelectorAll("button").forEach(
      (b, i) =>
        (b.onclick = () => {
          v.currentTime = durations.slice(0, i).reduce((a, b) => a + b, 0);
          v.scrollIntoView({ block: "center" });
          v.play().catch(() => {});
        }),
    );
  }
  if (j.output) return;
  if (j.local && j.error) {
    const error = document.createElement("p");
    error.textContent = j.error;
    stage.append(error);
  }
  if (j.local) return;
  if (j.status === "暂停" || j.status === "预览就绪") {
    if (j.error) stage.innerHTML += "<p>" + safe(j.error) + "</p>";
    function add(text, op) {
      const b = document.createElement("button");
      b.textContent = text;
      b.className = "compact";
      b.onclick = () => {
        if (active) return;
        if (
          op === "retry" &&
          !confirm("仅重新提交明确失败的镜头，可能额外计费。确认额度已恢复？")
        )
          return;
        track({ id: j.id, op, confirmRetry: op === "retry" });
      };
      stage.append(b);
    }
    if (!j.preview) add("用参考图补齐配音预览（仅配音计费）", "preview");
    if (j.shots.some((s) => !s.clip) && j.failed < 8 - n)
      add("继续未完成镜头", "resume");
    if (j.failed) add("重建失败镜头并续做", "retry");
    if (n === 8) add("重新合成", "resume");
    return;
  }
  stage.innerHTML +=
    "<p>后台制作中，刷新页面可查看进度。请保持本机服务运行。</p>";
}
async function track(payload) {
  active = true;
  try {
    let j = await send("/film", JSON.stringify(payload));
    if (payload.op !== "status") localStorage.setItem(last, j.id);
    if (["start", "audition"].includes(payload.op))
      history.replaceState(null, "", "#film=" + j.id);
    show(j);
    if (location.hash.startsWith("#film=")) stage.scrollIntoView();
    while (!j.output && j.status !== "暂停" && j.status !== "预览就绪") {
      await new Promise((r) => setTimeout(r, 4500));
      j = await send("/film", JSON.stringify({ id: j.id, op: "status" }));
      show(j);
    }
  } catch (e) {
    stage.hidden = false;
    stage.textContent = e.message + " · 刷新查询上次任务，请勿重复提交。";
  } finally {
    active = false;
  }
}
export function restore() {
  const id =
    /^#film=([a-f0-9-]{36})$/.exec(location.hash)?.[1] ||
    localStorage.getItem(last);
  if (!id) return;
  if (!location.hash && new URLSearchParams(location.search).has("scene")) {
    const back = document.createElement("button");
    back.className = "compact";
    back.textContent = "查看上次制片进度";
    back.onclick = () => track({ id, op: "status" });
    stage.replaceChildren(back);
    stage.hidden = false;
  } else track({ id, op: "status" });
}
async function seed(im, i) {
  const c = document.createElement("canvas");
  c.width = 432;
  c.height = 768;
  const w = im.width / 4,
    h = im.height / 2;
  c.getContext("2d").drawImage(
    im,
    w * (i % 4) + 3,
    h * Math.floor(i / 4) + 4,
    w - 6,
    h - 8,
    0,
    0,
    432,
    768,
  );
  const jpg = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.95));
  return (await send("/upload?ext=jpg", jpg)).id;
}
export async function prepare(s, spec, showDialog, dialog) {
  if (active) {
    stage.scrollIntoView();
    return;
  }
  const host = presenter(spec.host),
    { cast } = host;
  if (s.board === "mint") host.image = "/mint.png";
  const fixed = s.board === "cafe" || s.board === "mint";
  let info;
  if (spec.pace) info = summary(s.shots, host.key, spec.pace);
  const sources = shotSources(host.key, fixed, s.productFirst);
  if (
    s.shots.some(
      (x) =>
        !x.action.trim() || !x.line.trim() || (!info && x.line.length > 42),
    )
  )
    return showDialog(
      "请检查分镜",
      "<p>每镜需要画面说明和 1 至 42 字的对白。</p>",
    );
  if (!fixed && !spec.photo)
    return showDialog(
      "需要商品图",
      "<p>请先用商品图写稿，或选用耳机导演版的完整参考图。</p>",
    );
  const { muse } = await (await fetch("/models")).json();
  if (!info && !muse.enabled && !muse.plain)
    return showDialog("无法制片", "请先配置 Muse。");
  showDialog(
    "确认 8 镜配音成片",
    `<p>${safe(s.title)} · 30 秒</p>
 ${info ? `<div class="paceStats">${info.label} · ${info.count} 字 · ${info.turns} 句 · ${info.rate} 字/秒 · ${info.note}</div><button id="listen" class="compact">本机试听 · 静态分镜 · 不调用云服务</button>` : ""}
 <div class="references" aria-label="八镜首帧预览"></div>
 <p>${fixed ? "本片使用上方八张分镜首帧。" : "默认前五镜使用栏目人物，后三镜使用商品图。逐镜替换后，请核对上方首帧。"} 阿禾女声，${host.name}${host.gender || "男声"}。AI 可能改变外观，需验片。</p>
 <details><summary>逐镜预览台词与替换参考图</summary>${s.shots.map((x, i) => `<label>0${i + 1} · ${info ? "" : cast[i]}　${safe(x.line)}<input type="file" accept="image/jpeg,image/png,image/webp" data-ref="${i}"></label>`).join("")}</details>
 <p>将发送对白至 OpenAI，发送参考图与动作至 Muse。最多 ${info?.turns ?? 8} 次语音和 8 次视频生成，按量计费。${muse.plain ? "当前为公网 HTTP，密钥及素材存在被截获风险。" : ""}</p><button class="primary" id="produce">确认付费生成 30 秒视频</button>`,
  );
  const box = dialog.querySelector(".references");
  for (const [index, i] of sources.entries()) {
    const thumb = document.createElement("span");
    if (i !== null) {
      thumb.style.backgroundImage = "url(" + host.image + ")";
      thumb.style.backgroundPosition = framePosition(i);
    } else
      thumb.style.background =
        "url(/media/" +
        encodeURIComponent(spec.photo) +
        ") center/contain no-repeat #f6f7fa";
    const input = dialog.querySelector('[data-ref="' + index + '"]');
    const initial = thumb.style.cssText;
    let url;
    input.onchange = () => {
      if (url) URL.revokeObjectURL(url);
      thumb.style.cssText = initial;
      const ref = input.files[0];
      if (ref) {
        url = URL.createObjectURL(ref);
        thumb.style.background =
          "url(" + url + ") center/contain no-repeat #f6f7fa";
      }
    };
    dialog.addEventListener(
      "close",
      () => {
        if (url) URL.revokeObjectURL(url);
      },
      { once: true },
    );
    box.append(thumb);
  }

  const start = async (e) => {
    const local = e.currentTarget.id === "listen";
    if (active) return;
    e.currentTarget.disabled = true;
    active = true;
    const refs = Array.from(
      dialog.querySelectorAll("[data-ref]"),
      (x) => x.files[0],
    );
    dialog.close();
    stage.hidden = false;
    stage.textContent = "正在准备八镜参考图和字幕…";
    stage.scrollIntoView();
    try {
      const im = new Image();
      im.src = host.image;
      await im.decode();
      const shots = [];
      for (const [i, x] of s.shots.entries()) {
        stage.textContent = "准备分镜 " + (i + 1) + " / 8 · 检查参考图与字幕";
        const f = refs[i];
        if (
          f &&
          (!/\.(jpg|jpeg|png|webp)$/i.test(f.name) || f.size > 20 * 1024 * 1024)
        )
          throw Error("请使用 20 MB 以内的 JPG、PNG、WebP 参考图");
        const image = f
          ? (
              await send(
                "/upload?ext=" + f.name.split(".").pop().toLowerCase(),
                f,
              )
            ).id
          : sources[i] !== null
            ? await seed(im, sources[i])
            : spec.photo;
        shots.push({
          image,
          action:
            (fixed && host.key === "cafe" ? "" : host.identity) + x.action,
          line: x.line,
          seconds: timing[i],
          ...(info
            ? { layers: layers(x.line, i, host.key) }
            : { overlay: caption(x.line, i, undefined, host.key) }),
        });
      }
      const id = crypto.randomUUID();
      await track({
        id,
        shots,
        op: local ? "audition" : "start",
        pace: spec.pace,
        bells: s.board === "cafe",
        host: host.key,
        product: [spec.name, spec.claims].join("，"),
        confirmPlain: !!muse.plain,
      });
    } catch (e) {
      stage.textContent = e.message;
      active = false;
    }
  };
  const produce = dialog.querySelector("#produce");
  produce.disabled = !muse.enabled && !muse.plain;
  produce.onclick = start;
  if (info) dialog.querySelector("#listen").onclick = start;
}
