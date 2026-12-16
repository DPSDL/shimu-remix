import {
  schedule,
  estimate,
  fileName,
  planFor,
  applyPlan,
  versions,
} from "./jobs.mjs";
import { renderKinetic, templateName } from "./kinetic.mjs";
import { overlay } from "./art.mjs";
const $ = (id) => document.getElementById(id);
const escape = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const url = (id) => "/media/" + encodeURIComponent(id);
const key = "shimu-factory-v1";
let batch = JSON.parse(localStorage.getItem(key) || "null"),
  busy = false,
  stop = false,
  active = 0,
  selected = 0,
  uploads = 0;
const inputs = { refs: [], products: [] };
let gateway = {};
const message = (t) => ($("alert").textContent = t);
function save() {
  localStorage.setItem(key, JSON.stringify(batch));
}
async function post(path, data = {}) {
  const r = await fetch(path, {
    method: "POST",
    headers: { "x-shimu": "1" },
    body: data instanceof Blob ? data : JSON.stringify(data),
  });
  if (!r.ok) throw Error(await r.text());
  return path === "/pack" ? r.blob() : r.json();
}
const states = {
  done: "已完成",
  review: "待核对",
  failed: "失败",
  pending: "待制作",
  running: "制作中",
};
function assets(kind) {
  const refs = kind === "refs";
  $(kind + "List").innerHTML = inputs[kind]
    .map(
      (f, i) =>
        `<div class="entry">${refs ? `<video src="${url(f.id)}" muted preload="metadata"></video><div>${escape(f.name)}<p>${f.duration.toFixed(1)} 秒 · ${templateName(f.rhythm.style)} · ${f.rhythm.bpm} BPM${f.rhythm.detected ? "" : "（内置）"}</p></div>` : `<img alt="" src="${url(f.id)}"><div><input aria-label="商品名称" maxlength="24" data-title="${i}" value="${escape(f.title)}"><input aria-label="已核实卖点" data-facts="${i}" maxlength="90" placeholder="已核实卖点，可选" value="${escape(f.facts)}"></div>`}<button data-del="${kind}:${i}" title="移除">×</button></div>`,
    )
    .join("");
}
function draft() {
  const mode = $("mode").value;
  const refs = inputs.refs.map((f) => ({
    ...f,
    rhythm: {
      ...f.rhythm,
      style: ["slide", "palette"].includes(mode) ? mode : f.rhythm.style,
    },
  }));
  const products = inputs.products;
  const tasks =
    refs.length && products.length
      ? schedule(refs, products, +$("count").value)
      : [];
  return {
    refs,
    products,
    mode,
    tasks,
    model: $("model").value,
    narration: mode !== "muse" && $("narration").checked,
    audit: !!$("model").value && $("audit").checked,
    identity: $("identity").value.trim(),
  };
}
function cost(b, tasks) {
  const e = estimate(b, tasks);
  return e.gpt || e.muse
    ? `预计 ${e.gpt} 次 GPT 请求 · ${e.muse} 次 Muse 生成（申请 ${e.seconds} 秒）。实际费用以服务商结算为准。`
    : "本机制作，不调用付费模型。";
}
function totals() {
  const b = draft();
  $("audit").disabled = !b.model;
  $("cast").hidden = b.mode !== "muse";
  $("narration").parentElement.hidden =
    b.mode === "muse" || !gateway.localVoice;
  $("hint").textContent =
    (b.mode === "muse"
      ? "直接使用 Muse 原声，不叠加配音或音乐。请核对台词与商品。" +
        (gateway.plain ? "注意：网关为公网 HTTP，密钥和素材可能被截获。" : "")
      : "按参考片节奏生成动效，配乐由本机合成。") +
    (b.model ? "参考帧、商品图和说明将发送到 配置的 GPT 服务。" : "") +
    (b.audit ? "每条成片加查四帧。" : "");
  $("total").textContent = uploads
    ? "正在读取素材…"
    : `${b.refs.length} 条参考片 × ${b.products.length} 件商品 × ${$("count").value} 版 ＝ ${b.tasks.length} 条`;
  $("cost").textContent = cost(b, b.tasks);
  $("sample").disabled = !!uploads || !b.tasks.length;
}
async function upload(kind, files) {
  uploads++;
  totals();
  message("");
  try {
    for (const file of files) {
      const ext = file.name.split(".").pop().toLowerCase();
      const ref = kind === "refs";
      if (!(ref ? /^(mp4|webm|mov)$/ : /^(png|jpe?g|webp)$/).test(ext))
        throw Error("素材类型不匹配");
      const f = await post(
        "/upload?ext=" + ext + (ref ? "&detect=1" : ""),
        file,
      );
      f.name = file.name;
      if (ref) f.rhythm = await post("/rhythm?mode=auto&video=" + f.id);
      else {
        f.title = file.name.replace(/\.[^.]+$/, "").slice(0, 24);
        f.facts = "";
      }
      inputs[kind].push(f);
      assets(kind);
    }
  } catch (e) {
    message(e.message);
  } finally {
    uploads--;
    totals();
  }
}
for (const kind of Object.keys(inputs)) {
  $(kind).onchange = () => {
    const files = [...$(kind).files];
    $(kind).value = "";
    upload(kind, files);
  };
  const drop = $(kind).parentElement;
  drop.ondragover = (e) => e.preventDefault();
  drop.ondrop = (e) => {
    e.preventDefault();
    upload(kind, [...e.dataTransfer.files]);
  };
}
$("setup").oninput = (e) => {
  const d = e.target.dataset;
  if (d.title != null) inputs.products[d.title].title = e.target.value;
  if (d.facts != null) inputs.products[d.facts].facts = e.target.value;
  totals();
};
$("setup").onclick = (e) => {
  const del = e.target.dataset.del;
  if (del) {
    const [kind, i] = del.split(":");
    inputs[kind].splice(+i, 1);
    assets(kind);
    totals();
  }
};
function info(t) {
  const ref = batch.refs[t.ref],
    pic = batch.products[t.product];
  return {
    ref,
    pic,
    title: pic.title + " · " + versions[t.v],
    details:
      ref.name +
      " · " +
      (batch.mode === "muse" ? "Muse" : templateName(ref.rhythm.style)),
  };
}
function preview() {
  const t = batch.tasks[selected],
    { title, pic, details } = info(t);
  $("preview").innerHTML =
    `<h2>${escape(title)}</h2><p>${escape(details)}</p>` +
    (t.id
      ? `<video controls playsinline src="${url(t.id)}"></video><a class="outline" download="${escape(fileName(batch, t).replaceAll("/", "-"))}" href="${url(t.id)}">下载 MP4</a>`
      : `<img src="${url(pic.id)}" style="display:block;width:100%;height:185px;object-fit:contain" alt="商品参考图">`) +
    (t.error ? `<p class="warn">${escape(t.error)}</p>` : "") +
    (t.warnings || []).map((w) => `<p class="warn">${escape(w)}</p>`).join("") +
    (t.qc
      ? `<p>${t.qc.duration.toFixed(2)} 秒 · 已检查画面和音轨${t.audit ? " · 已抽帧审核" : " · 外观和字幕需人工核对"}</p>`
      : "") +
    (t.state === "failed" && !busy
      ? '<button class="outline" id="retry">重试此任务</button>'
      : "") +
    (t.id
      ? "<details><summary>查看分镜</summary>" +
        lines(t)
          .map(
            (s, i) =>
              `<p>${i + 1} · ${s.seconds}s　${escape(s.line || s.action)}</p>`,
          )
          .join("") +
        "</details>"
      : "");
}
function lines(t) {
  const p = applyPlan(planFor(batch, t), t.plan);
  return p.shots.map((s) => ({
    seconds: s.seconds,
    line: s.line,
    action: s.action,
    caption: s.caption,
  }));
}
const complete = (t) => ["done", "review"].includes(t.state);
function draw() {
  $("setup").hidden = !!batch;
  $("queue").hidden = !batch;
  if (!batch) return;
  const tasks = batch.tasks,
    remaining = tasks.filter((t) => t.state === "pending"),
    done = tasks.filter(complete),
    failed = tasks.filter((t) => t.state === "failed");
  $("counter").textContent =
    `已完成 ${done.length} / ${tasks.length}　待核对 ${done.filter((t) => t.state === "review").length}　失败 ${failed.length}`;
  $("fresh").hidden = busy;
  $("pause").hidden = !busy;
  $("pause").disabled = stop;
  $("run").hidden =
    busy ||
    !remaining.length ||
    (!batch.approved && !complete(tasks[0]) && tasks[0].state === "failed");
  $("run").textContent = !batch.approved
    ? complete(tasks[0])
      ? "确认样片，制作剩余 " + remaining.length + " 条"
      : "继续样片"
    : "继续剩余 " + remaining.length + " 条";
  $("pack").disabled = !done.length;
  $("status").textContent = busy
    ? stop
      ? "正在暂停，已提交的请求不会撤销"
      : `第 ${active + 1} 条 · ${tasks[active].stage || "准备中"}`
    : remaining.length
      ? cost(batch, remaining)
      : "请逐条核对商品、字幕与人物后再发布。";
  $("list").innerHTML =
    tasks
      .map((t, i) => {
        if ($("filter").value && $("filter").value !== t.state) return "";
        const { title, pic, details } = info(t);
        return `<button class="entry ${selected === i ? "on" : ""}" data-i="${i}"><img src="${url(pic.id)}" alt=""><div>${i + 1}. ${escape(title)}<p>${escape(details)}</p></div><span class="tag ${t.state}">${states[t.state]}</span></button>`;
      })
      .join("") || "<p>当前筛选没有任务</p>";
}
$("list").onclick = (e) => {
  const b = e.target.closest("[data-i]");
  if (b) {
    selected = +b.dataset.i;
    draw();
    preview();
  }
};
$("filter").onchange = draw;
function stage(t, label) {
  t.stage = label;
  save();
  draw();
}
const pauseSignal = Symbol("pause");
function checkpoint() {
  if (stop) throw pauseSignal;
}
async function muse(t, p) {
  t.clips ??= [];
  t.tokens ??= [];
  const lock = batch.identity
    ? "每镜保持同一个人物、五官、发型与服装。" + batch.identity
    : "只拍商品，不出现人物。";
  for (const [i, s] of p.shots.entries()) {
    if (!t.clips[i]) {
      t.tokens[i] ??= crypto.randomUUID();
      stage(t, "Muse 镜头 " + (i + 1) + " / " + p.shots.length);
      while (!t.clips[i]) {
        checkpoint();
        const result = await post("/muse", {
          op: "create",
          token: t.tokens[i],
          confirmPlain: !!gateway.plain,
          image: p.products[0].id,
          seconds: s.seconds,
          action: s.action,
          line: s.line,
          brief: lock + " " + p.brief,
        });
        if (result.status === "failed") {
          t.tokens[i] = null;
          save();
          throw Error(
            "第 " +
              (i + 1) +
              " 镜生成失败，重试会重新计费。" +
              (result.limit ? "额度受限，请检查网关。" : ""),
          );
        }
        if (result.status === "succeeded") {
          t.clips[i] = result.clip;
          save();
        } else await new Promise((resolve) => setTimeout(resolve, 5000));
      }
    }
    s.clip = t.clips[i];
  }
  checkpoint();
  stage(t, "合成字幕");
  return post(
    "/render",
    p.shots.map((s, i) => ({
      clip: s.clip.id,
      seconds: s.seconds,
      overlay: overlay(s, i, false, false),
    })),
  );
}
async function produce(t) {
  const p = planFor(batch, t),
    { ref, pic } = info(t);
  if (batch.model && !t.plan) {
    stage(t, "改编剧本");
    t.plan = await post("/adapt", {
      model: batch.model,
      originalSound: batch.mode === "muse",
      video: ref.id,
      photos: [pic.id],
      segments: p.shots.map((s) => s.seconds),
      brief: (
        p.brief +
        "。创意方向：" +
        versions[t.v] +
        "。" +
        batch.identity
      ).slice(0, 200),
    });
    save();
  }
  checkpoint();
  applyPlan(p, t.plan);
  if (!t.raw) {
    stage(t, "制作画面");
    const output =
      batch.mode === "muse"
        ? await muse(t, p)
        : await renderKinetic(p, {
            post,
            progress: (n) => {
              checkpoint();
              if (!stop)
                $("status").textContent =
                  "第 " +
                  (active + 1) +
                  " 条 · " +
                  (n === 100 ? "合成视频" : "渲染 " + n + "%");
            },
          });
    t.raw = output.id;
    save();
  }
  checkpoint();
  if (!t.id) {
    if (batch.narration && batch.mode !== "muse") {
      stage(t, "合成配音与音乐");
      const result = await post("/master", {
        id: t.raw,
        narration: batch.narration,
        music: false,
        ...p.rhythm,
        shots: p.shots.map((s) => ({ seconds: s.seconds, line: s.line })),
      });
      t.id = result.id;
      t.voiceNotes = result.warnings;
    } else t.id = t.raw;
    save();
  }
  if (!t.qc) {
    stage(t, "检查尺寸、时长与重复画面");
    t.qc = await post("/inspect", { id: t.id, duration: ref.duration });
    save();
  }
  if (batch.audit && !t.audit) {
    checkpoint();
    stage(t, "模型检查商品与字幕");
    t.audit = await post("/audit", {
      photo: pic.id,
      id: t.id,
      model: batch.model,
      duration: t.qc.duration,
    });
  }
  t.warnings = [...(t.voiceNotes || []), ...t.qc.warnings, ...(t.audit || [])];
  if (batch.mode === "muse" && t.clips?.some((c) => !c?.originalAudio))
    t.warnings.push("部分镜头没有原声音轨");
  if (t.plan?.warnings?.length)
    t.warnings.push("已隐藏未经核实的卖点，请核对文案");
  if (batch.tasks.some((other) => other !== t && other.qc?.hash === t.qc.hash))
    t.warnings.push("与其他成片文件完全相同");
  t.state = t.warnings.length ? "review" : "done";
}
async function run(which, index) {
  message("");
  try {
    await navigator.locks.request(key, { ifAvailable: true }, async (lock) => {
      if (!lock) throw Error("另一个页面正在制作此批次");
      if (JSON.stringify(batch) !== (localStorage.getItem(key) || "null"))
        throw Error("其他页面已更新任务，请刷新");
      const b = which === "sample" ? draft() : batch;
      if (!b.tasks.length || b.products.some((pic) => !pic.title.trim()))
        throw Error("请填写商品名");
      const rows =
        which === "retry"
          ? [b.tasks[index]]
          : which === "sample" || (!b.approved && !complete(b.tasks[0]))
            ? [b.tasks[0]]
            : b.tasks.filter((t) => t.state === "pending");
      const e = estimate(b, rows);
      if (
        (e.gpt || e.muse) &&
        !confirm(
          cost(b, rows) +
            "\n" +
            (e.gpt ? "会向 配置的 GPT 服务 发送抽帧与商品资料。" : "") +
            (e.muse
              ? "将向 Muse 提交商品图和分镜。" +
                (gateway.plain ? "公网 HTTP 有拦截风险。" : "")
              : "") +
            "确认继续？",
        )
      )
        return;
      batch = b;
      if (which === "run" && complete(b.tasks[0])) b.approved = true;
      busy = true;
      stop = false;
      try {
        for (const task of rows) {
          if (stop) break;
          active = b.tasks.indexOf(task);
          task.state = "running";
          delete task.error;
          stage(task, "准备制作");
          if (selected === active) preview();
          try {
            await produce(task);
          } catch (err) {
            if (err === pauseSignal) task.state = "pending";
            else {
              task.state = "failed";
              task.error = err.message;
              if (b.model || b.mode === "muse") stop = true;
            }
          }
          if (task.state === "failed") selected = active;
          save();
          draw();
          if (selected === active) preview();
        }
      } finally {
        busy = false;
        stop = false;
        draw();
        preview();
      }
    });
  } catch (err) {
    message(err.message);
  }
}
$("sample").onclick = () => run("sample");
$("pause").onclick = () => {
  stop = true;
  draw();
};
$("run").onclick = () => run("run");
$("preview").onclick = (e) => {
  if (
    e.target.id === "retry" &&
    confirm("重试未完成的步骤？未确认结果的模型请求可能再次产生费用。")
  )
    run("retry", selected);
};
$("fresh").onclick = async () => {
  if (!confirm("清空当前批次清单？请先打包保存，服务器上的媒体文件会保留。"))
    return;
  await navigator.locks.request(key, { ifAvailable: true }, (lock) => {
    if (!lock || localStorage.getItem(key) !== JSON.stringify(batch))
      return message("任务已变更，请刷新");
    localStorage.removeItem(key);
    location.reload();
  });
};
$("pack").onclick = async () => {
  const rows = batch.tasks.filter(complete).map((t) => ({
    id: t.id,
    name: fileName(batch, t),
    review: t.warnings,
    shots: lines(t),
  }));
  const btn = $("pack");
  btn.disabled = true;
  btn.textContent = "正在打包…";
  try {
    const file = await post("/pack", rows);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(file);
    a.download = "拾幕-批量复刻.zip";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  } catch (e) {
    message(e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "打包下载";
  }
};
try {
  const cfg = await (await fetch("/models")).json();
  gateway = cfg.muse;
  for (const m of cfg.models) $("model").add(new Option(m, m));
  $("mode").querySelector("[value=muse]").disabled = !(
    gateway.enabled || gateway.plain
  );
  if (!batch && gateway.defaultVideo && gateway.enabled)
    $("mode").value = "muse";
  if (batch) {
    await navigator.locks.request(key, { ifAvailable: true }, (lock) => {
      if (!lock) {
        throw Error("其他页面正在执行任务，结束后刷新查看。");
      }
      batch = JSON.parse(localStorage.getItem(key));
      if (batch) {
        for (const t of batch.tasks)
          if (t.state === "running") {
            if (batch.model && (!t.plan || (batch.audit && t.qc && !t.audit))) {
              t.state = "failed";
              t.error = "上次模型请求被中断，结果未确认；请核对费用后再重试";
            } else t.state = "pending";
          }
        save();
      }
    });
  }
  draw();
  if (batch) preview();
  else totals();
} catch (e) {
  message(e.message);
}
