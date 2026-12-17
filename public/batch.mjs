import { mint } from "./mint.mjs";
import { summary, modes, defaultMode } from "./pace.mjs";
import { prepare, restore } from "./film.mjs";
import { cafe } from "./cafe.mjs";
import {
  shotSources,
  framePosition,
  presenter,
  hostSample,
  hostKey,
  timing,
  stages,
  example,
} from "./alien.mjs";
import episode from "./episode.mjs";
import { angles, beats, review, markdown } from "./outline.mjs";
import trials from "./trials.mjs";
const $ = (q) => document.querySelector(q),
  all = (q) => [...document.querySelectorAll(q)];
const esc = (x) =>
  String(x ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const dialog = $("dialog"),
  key = "shimu-batches-v1";
const fields = ["name", "claims", "ban", "audience"];
const saved = () => JSON.parse(localStorage.getItem(key) || "[]");
let researchCache = null;
let batch = null,
  photo = null,
  file = null,
  models = [],
  busy = false;
const chosen = () => all("#angles input:checked").map((el) => el.value);
const selected = () => batch.scripts.filter((x) => x.selected);
const say = (msg) => {
  $("#status").hidden = !msg;
  $("#status").textContent = msg;
};
const automatic = () => $("#scene").value === "auto";
function sync() {
  $("#write").textContent = busy
    ? "正在写作…"
    : automatic()
      ? photo
        ? researchCache
          ? "沿用已查资料再写一批"
          : "识图查证并生成剧本"
        : "选图并自动写稿"
      : "生成 " + chosen().length + " 条剧本";
  $("#write").disabled =
    busy || !models.length || (!automatic() && !chosen().length);
  $("fieldset").disabled = busy;
  $("#drafts").inert = busy;
  for (const id of ["new", "history", "example", "replace"])
    $("#" + id).disabled = busy;
}
function save() {
  if (!batch) return;
  try {
    localStorage.setItem(
      key,
      JSON.stringify(
        [batch, ...saved().filter((b) => b.id !== batch.id)].slice(0, 20),
      ),
    );
  } catch {
    say("存储空间不足，请下载选中的剧本。");
  }
}
function show(title, html) {
  $("#dialogBody").innerHTML = "<h2>" + esc(title) + "</h2>" + html;
  dialog.showModal();
  dialog.scrollTop = 0;
}
function clearExample(clearName) {
  const sample =
    batch?.scripts[0]?.board === "mint"
      ? mint.spec
      : batch?.scripts[0]?.board === "cafe"
        ? cafe.spec
        : example;
  if (batch?.spec.name !== sample.name) return;
  for (const f of [
    "ban",
    "audience",
    "knowledge",
    "source",
    "claims",
    ...(clearName ? ["name"] : []),
  ]) {
    if ($("#" + f).value === sample[f]) $("#" + f).value = "";
  }
}
$("#name").oninput = () => {
  if ($("#name").value !== batch?.spec.name) clearExample(false);
};
function pick(f) {
  if (busy) return;
  if (
    f &&
    (!/\.(png|jpe?g|webp)$/i.test(f.name) ||
      !f.size ||
      f.size > 20 * 1024 * 1024)
  )
    return say("请选择 20 MB 以内的 JPG、PNG 或 WebP 商品图");
  if (file) URL.revokeObjectURL($("#picture").src);
  if (f) clearExample(true);
  researchCache = null;
  file = f;
  photo = null;
  $("#picture").hidden = $("#remove").hidden = !f;
  if (f) $("#picture").src = URL.createObjectURL(f);
  if (f && automatic() && models.length) $("#form").requestSubmit();
}
$("#file").onchange = (e) => {
  pick(e.target.files[0]);
  e.target.value = "";
};
$(".photoZone").ondragover = (e) => e.preventDefault();
$(".photoZone").ondrop = (e) => {
  e.preventDefault();
  pick(e.dataTransfer.files[0]);
};
$("#remove").onclick = () => pick(null);
$("#angles").innerHTML = angles
  .map(
    (x, i) =>
      `<label><input type="checkbox" value="${x}" ${i < 3 ? "checked" : ""}>${x}</label>`,
  )
  .join("");
$("#angles").onchange = sync;
$(".close").onclick = () => dialog.close();
for (const [id, [label, min, max]] of Object.entries(modes)) {
  $("#pace").add(
    new Option(
      label + " · " + min + "–" + max + " 字",
      id,
      id === defaultMode,
      id === defaultMode,
    ),
  );
}
function stats(s) {
  try {
    const { label, count, turns, rate, note } = summary(
      s.shots,
      batch.spec.host ?? "cafe",
      s.pace || batch.spec.pace,
    );
    return [label, count + " 字", turns + " 句", rate + " 字/秒", note].join(
      "　·　",
    );
  } catch (e) {
    return e.message;
  }
}
let choice = hostKey(new URLSearchParams(location.search).get("host"));
function hostControls() {
  $("#hosts").hidden = $("#scene").value === "standard";
  for (const el of all("[data-host]"))
    el.setAttribute("aria-pressed", el.dataset.host === choice);
  $(".sampleFilm").href = "/batch.html?scene=cafe&host=" + choice;
  $("#hostHelp").textContent =
    batch?.spec.scene === "alien" && batch.spec.host !== choice
      ? "下次写稿用" +
        presenter(choice).name +
        "，当前稿保留" +
        presenter(batch.spec.host ?? "cafe").name +
        "。"
      : "每条只出现一位外星人，阿禾听讲、追问和试用。";
}
function director() {
  load({
    ...hostSample(cafe, choice),
    id: crypto.randomUUID(),
    date: "耳机导演版",
    sample: "cafe",
  });
}
for (const el of all("[data-host]"))
  el.onclick = () => {
    if (choice === el.dataset.host) return;
    choice = el.dataset.host;
    const url = new URL(location.href);
    if (url.searchParams.has("scene") && !batch?.edited) {
      url.searchParams.set("host", choice);
      history.replaceState(null, "", url);
    }
    if (batch?.sample && !file && !photo && !batch.edited) {
      const next =
        batch.sample === "cafe"
          ? hostSample(cafe, choice)
          : hostSample({ spec: example, scripts: episode }, choice);
      batch = { ...batch, ...next, id: crypto.randomUUID() };
    }
    hostControls();
    draw();
  };
function setScene() {
  hostControls();
  const auto = automatic();
  $(".photoZone span").textContent = auto ? "＋ 选图自动写稿" : "＋ 添加商品图";
  $("#autoInfo").hidden = $("#cost").hidden = !auto;
  $("#manual").hidden =
    $("#directionBox").hidden =
    $("#manualCost").hidden =
      auto;
  const alien = $("#scene").value === "alien";
  $("#science").hidden = !alien;
  $("#knowledge").required =
    $("#source").required =
    $("#claims").required =
      alien;
  $("#seconds").disabled = alien || auto;

  const option = all("#angles input").at(-1);
  option.disabled = alien || auto;
  if (alien || auto) {
    $("#seconds").value = 30;
    option.checked = false;
  }
  sync();
}
$("#scene").onchange = () => {
  setScene();
  draw();
  if ($("#scene").value !== "standard" && models.includes(example.model))
    $("#model").value = example.model;
};
function demo() {
  load({
    ...hostSample({ spec: example, scripts: episode }, choice),
    sample: "cup",
    date: "示例商品 · 需实拍核验",
    id: crypto.randomUUID(),
  });
  $(".board").scrollIntoView({ block: "start" });
}
$("#demo").onclick = demo;
$("#replace").onclick = () => {
  load(null);
  $("#scene").value = "auto";
  $("#scene").onchange();
  $(".photoZone").scrollIntoView({ block: "center" });
};
function load(b) {
  batch = b;
  pick(null);
  say("");
  if (b) {
    const s = b.spec;
    $("#pace").value = s.pace || defaultMode;
    if (s.host === "yabao" || s.host === "waiwai" || s.host === "lan")
      choice = s.host;
    $("#scene").value = s.auto ? "auto" : s.scene || "standard";
    $("#knowledge").value = s.knowledge || "";
    $("#source").value = s.source || "";
    for (const f of fields) $("#" + f).value = s[f];
    $("#seconds").value = s.seconds;
    if (models.includes(s.model)) $("#model").value = s.model;
    all("#angles input").forEach(
      (el) => (el.checked = s.directions.includes(el.value)),
    );
    photo = s.photo;
    if (photo) {
      $("#picture").hidden = $("#remove").hidden = false;
      $("#picture").src = "/media/" + encodeURIComponent(photo);
    }
  } else {
    $("#form").reset();
    if (models.length)
      $("#model").value = models.includes("gpt-6.2-sol")
        ? "gpt-6.2-sol"
        : models[0];
  }
  setScene();
  draw();
}
function warnings(s) {
  const { seconds, claims, ban } = batch.spec;
  const notes = review(
    s,
    seconds,
    claims,
    ban,
    batch.spec.scene,
    batch.spec.host ?? "cafe",
    s.pace || batch.spec.pace,
  );
  if (
    batch.scripts.some(
      (x) => x !== s && x.shots[0].line && x.shots[0].line === s.shots[0].line,
    )
  )
    notes.push("与另一条开场对白相同");
  return notes.length
    ? '<div class="warnings">' + notes.map(esc).join("<br>") + "</div>"
    : "";
}
function evidence(topic) {
  if (!topic || !/^https:\/\//i.test(topic.url)) return "";
  return `<aside class="citation"><small>AI 原文复核 · ${esc(topic.checked)}　仅支持科普原理</small><strong>${esc(topic.fact)}</strong><q>${esc(topic.quote)}</q><a target="_blank" rel="noreferrer" href="${esc(topic.url)}">${esc(topic.title)} ↗</a></aside>`;
}
function inspectShot(start, host, sources) {
  const shots = batch.scripts[0].shots;
  show(
    "静态分镜预览",
    `<div class="frameView"><div class="frameArt" role="img"></div><section>
  <small></small><h3></h3><p></p><div class="tools"><button type="button" class="compact">上一镜</button><button type="button" class="compact">下一镜</button></div></section></div>`,
  );
  const art = $(".frameArt");
  const [prev, next] = all(".frameView button");
  art.style.backgroundImage = "url(" + host.image + ")";
  function go(i) {
    const t = timing.slice(0, i).reduce((a, b) => a + b, 0);
    const shot = shots[i];
    art.style.backgroundPosition = framePosition(sources[i]);
    art.setAttribute("aria-label", shot.action);
    $(".frameView small").textContent =
      "0" +
      (i + 1) +
      " / 08　" +
      t +
      "–" +
      (t + timing[i]) +
      " 秒　·　" +
      (batch.scripts[0].pace || batch.spec.pace ? "预估时长" : host.cast[i]);
    $(".frameView h3").textContent = shot.line;
    $(".frameView p").textContent = shot.action;
    prev.disabled = i === 0;
    next.disabled = i === shots.length - 1;
    prev.onclick = () => go(i - 1);
    next.onclick = () => go(i + 1);
  }
  go(start);
}
function draw() {
  const alien = batch?.spec.scene === "alien";
  const host = presenter(alien ? (batch.spec.host ?? "cafe") : choice),
    { cast } = host;
  hostControls();
  const poster = $("#poster");
  poster.querySelector("p").textContent = host.name + "讲科学，阿禾问到底。";
  poster.classList.toggle("pair", host.key !== "cafe");
  poster.style.setProperty("--scene", "url(" + host.image + ")");
  const strip = $("#strip");
  strip.hidden = !batch?.scripts?.[0]?.board;
  if (batch?.scripts?.[0]?.board === "mint") host.image = "/mint.png";
  strip.replaceChildren();
  if (!strip.hidden) {
    const sources = shotSources(host.key, true, batch.scripts[0].productFirst);
    for (let i = 0; i < 8; i++) {
      const a = document.createElement("button");
      a.type = "button";
      a.onclick = () => inspectShot(i, host, sources);
      a.setAttribute("aria-label", "查看第" + (i + 1) + "镜 · " + cast[i]);
      a.style.backgroundImage = "url(" + host.image + ")";
      a.style.backgroundPosition = framePosition(sources[i]);
      a.textContent = "0" + (i + 1) + " " + cast[i];
      strip.append(a);
    }
  }
  $("#poster").classList.toggle(
    "directed",
    batch?.scripts?.[0]?.board === "cafe",
  );
  $("#poster").hidden =
    !alien && !(!batch && (automatic() || $("#scene").value === "alien"));
  $("#replace").hidden = !batch;
  if (!batch && (automatic() || $("#scene").value === "alien")) {
    $("#drafts").innerHTML =
      '<div class="welcome"><small>单品图 → 科普选题 → 双人短剧</small><h2>同一件商品，讲三个不同的故事</h2><p>比如一副耳机，可以讲人耳如何辨别方向、声音怎样传播，或为什么有高低音。每条都附原文与出处，实际条数以查证结果为准。</p><button id="showSample" class="compact">先看杯垫样稿 →</button></div>';
    $("#showSample").onclick = demo;
    return;
  }
  if (!batch) {
    $("#drafts").innerHTML =
      `<div class="welcome"><div class="stills">${[0, 1, 2, 3].map((i) => '<span style="background-position:' + (i * 100) / 3 + '% 50%"></span>').join("")}</div><small>同题试写　/　通勤包　·　20 秒</small><h2>一串钥匙，四种写法</h2><p>同样是“内侧有独立钥匙袋”，可以让一对情侣误以为要分手，也可以让赶地铁的上班族差点把包倒进豆浆里。</p><button class="compact" id="trial">对比 12 份试写稿 →</button></div>`;
    $("#trial").onclick = () => $("#example").click();
    return;
  }
  const { spec, scripts } = batch;
  $("#drafts").innerHTML =
    `<div class="bar"><div><h2>${esc(spec.name || "商品图")} · ${spec.seconds} 秒</h2><small>共 ${scripts.length} 条 · 本机草稿　${esc(batch.date)}</small></div><div class="tools"><button id="all">全选 / 取消</button><button id="download">导出入选稿 (${selected().length})</button></div></div>` +
    (spec.auto
      ? `<aside class="citation">识图结果 · 待核对　${esc(spec.claims)}<br><small>${scripts.length < 3 ? "部分选题未通过复核，仅保留有出处的稿件。" : ""}发布前请对照原文、实物和最终对白。</small></aside>`
      : "") +
    scripts
      .map((s, i) => {
        const pace = s.pace || spec.pace;
        let start = 0;
        const edits = s.shots
          .map((shot, n) => {
            const from = start;
            start += (alien ? timing : beats(spec.seconds))[n];
            return `<div class="rowline"><small>${from}–${start} 秒${alien ? "<br>" + stages[n] : ""}</small>${[
              ["action", "画面与动作"],
              [
                "line",
                pace
                  ? "分角色对白"
                  : alien
                    ? cast[n] + " · 对白"
                    : "对白 / 字幕",
              ],
              ["evidence", alien ? "依据" : "卖点依据"],
            ]
              .map(
                ([field, label]) =>
                  `<label>${label}<textarea data-index="${n}" data-field="${field}">${esc(shot[field])}</textarea></label>`,
              )
              .join("")}</div>`;
          })
          .join("");
        const reading = alien
          ? '<div class="reading">' +
            s.shots
              .map(
                (t, k) =>
                  `<div><small>${timing.slice(0, k).reduce((a, b) => a + b, 0)}s</small><b>${pace ? "0" + (k + 1) : cast[k]}</b><span>${esc(t.line)}</span></div>`,
              )
              .join("") +
            "</div>"
          : "";
        return `<div class="card" data-n="${i}"><div class="cardTop"><label><input type="checkbox" data-select ${s.selected ? "checked" : ""}>${esc(s.title)}</label><b>${esc(s.angle)}</b></div><small>${esc(s.model)}</small><p>${esc(s.idea)}</p>${evidence(s.topic)}${pace ? '<div class="paceStats">' + esc(stats(s)) + "</div>" : ""}${reading}<div class="hook" ${alien ? "hidden" : ""}>前 3 秒　${esc(s.shots[0].line || s.shots[0].action)}</div><div class="check">${warnings(s)}</div><details><summary>查看并编辑 ${s.shots.length} 个分镜</summary>${edits}</details><div class="tools">${alien ? "<button data-film>预览制片设置 · 30 秒</button>" : ""}<button data-rewrite>单条精修</button>${s.previous ? "<button data-undo>恢复上一稿</button>" : ""}</div></div>`;
      })
      .join("");
  $("#all").onclick = () => {
    const on = selected().length < scripts.length;
    scripts.forEach((x) => (x.selected = on));
    save();
    draw();
  };
  $("#download").onclick = () => {
    if (!selected().length) return say("请先勾选要导出的剧本");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([markdown(batch)], { type: "text/markdown;charset=utf-8" }),
    );
    link.download = (spec.name || "商品") + "-剧本.md";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
}
$("#drafts").oninput = (e) => {
  const card = e.target.closest(".card");
  if (!card) return;
  const s = batch.scripts[+card.dataset.n],
    el = e.target;
  if (el.hasAttribute("data-select")) {
    s.selected = el.checked;
    $("#download").textContent = "导出入选稿 (" + selected().length + ")";
  } else if (el.dataset.field) {
    batch.edited = true;
    s.shots[+el.dataset.index][el.dataset.field] = el.value;
    if (batch.spec.scene === "alien" && el.dataset.field === "line")
      card.querySelectorAll(".reading span")[+el.dataset.index].textContent =
        el.value;
    if (s.pace || batch.spec.pace)
      card.querySelector(".paceStats").textContent = stats(s);
    card.querySelector(".hook").textContent =
      "前 3 秒　" + (s.shots[0].line || s.shots[0].action);
    all(".check").forEach((x, j) => (x.innerHTML = warnings(batch.scripts[j])));
  }
  save();
};
async function post(path, body) {
  const res = await fetch(path, {
    method: "POST",
    headers: { "x-shimu": "1" },
    body,
  });
  if (!res.ok) throw Error(await res.text());
  return res.json();
}
async function work(fn) {
  if (busy) return;
  busy = true;
  sync();
  say("正在写剧本和分镜，请保持此页打开…");
  $(".board").scrollIntoView({ block: "start" });
  try {
    await fn();
    say("");
    save();
    draw();
  } catch (e) {
    say(e.message);
  } finally {
    busy = false;
    sync();
  }
}
$("#form").onsubmit = (e) => {
  e.preventDefault();
  if (automatic() && !file && !photo) return $("#file").click();
  if (!file && !photo && !$("#name").value.trim()) {
    say("商品图和名称至少填一项");
    $("#name").focus();
    return;
  }
  work(async () => {
    if (file) {
      const f = await post(
        "/upload?ext=" + file.name.split(".").pop().toLowerCase(),
        file,
      );
      URL.revokeObjectURL($("#picture").src);
      photo = f.id;
      file = null;
      $("#picture").src = "/media/" + encodeURIComponent(f.id);
    }
    const spec = {
      photo,
      ...($("#scene").value === "standard"
        ? {}
        : { host: choice, pace: $("#pace").value }),
      scene: $("#scene").value,
      ...($("#scene").value === "alien"
        ? {
            knowledge: $("#knowledge").value.trim(),
            source: $("#source").value.trim(),
          }
        : {}),
      seconds: +$("#seconds").value,
      model: $("#model").value,
      directions: chosen(),
    };
    for (const f of fields) spec[f] = $("#" + f).value.trim();
    let topics;
    if (automatic()) {
      say("正在识图、检索科学资料并逐页复核，可能需要几分钟…");
      const info = (researchCache ??= await post(
        "/research",
        JSON.stringify({ photo }),
      ));
      topics = info.topics;
      Object.assign(spec, {
        auto: true,
        scene: "alien",
        name: info.name,
        claims: info.claims,
        audience: "",
        ban: "",
        directions: angles.slice(0, topics.length),
        facts: topics.map((t) => t.fact),
        knowledge: topics[0].fact,
        source: topics[0].url,
      });
      say(
        "已识别" +
          spec.name +
          "，通过 " +
          topics.length +
          " 个知识点，正在写 30 秒双人分镜…",
      );
    }
    const data = await post("/scripts", JSON.stringify(spec));
    batch = {
      spec,
      id: crypto.randomUUID(),
      date: new Date().toLocaleString(),
      scripts: data.scripts.map((x, i) => ({
        topic: topics?.[i],
        ...x,
        model: data.model,
        selected: !!topics,
      })),
    };
  });
};
$("#drafts").onclick = (e) => {
  const card = e.target.closest(".card");
  if (!card) return;
  const i = +card.dataset.n,
    s = batch.scripts[i];
  if (e.target.hasAttribute("data-film"))
    return prepare(
      structuredClone(s),
      { ...batch.spec, pace: s.pace || batch.spec.pace },
      show,
      dialog,
    ).catch((e) => say(e.message));
  if (e.target.hasAttribute("data-undo")) {
    batch.scripts[i] = { ...s.previous, selected: s.selected };
    save();
    draw();
  }
  if (!e.target.hasAttribute("data-rewrite")) return;
  show(
    "精修 · " + s.title,
    `<p>沿用这份稿件的商品资料和时长，单独请求一次模型。保留上一个版本。</p><label>精修模型<select id="refiner">${models.map((m) => "<option>" + esc(m) + "</option>").join("")}</select></label><label>修改意见<textarea id="note" maxlength="250">增强前三秒的悬念，核查人物动机、场景连续性和商品事实，让收尾回应开场。</textarea></label><button id="revise" class="primary">只重写这一条</button>`,
  );
  if (models.includes("gpt-6.3-astra")) $("#refiner").value = "gpt-6.3-astra";
  $("#revise").onclick = () => {
    const { previous, ...old } = s;
    const spec = {
      ...batch.spec,
      model: $("#refiner").value,
      ...(batch.spec.scene === "alien" ? { pace: $("#pace").value } : {}),
      directions: [s.angle],
      ...(s.topic
        ? {
            knowledge: s.topic.fact,
            source: s.topic.url,
            facts: [s.topic.fact],
          }
        : {}),
      revision:
        $("#note").value + "\n原稿：" + JSON.stringify(old).slice(0, 1200),
    };
    dialog.close();
    work(async () => {
      const data = await post("/scripts", JSON.stringify(spec));
      batch.edited = true;

      batch.scripts[i] = {
        ...data.scripts[0],
        pace: spec.pace,
        board: s.board,
        productFirst: s.productFirst,
        topic: s.topic,
        model: data.model,
        selected: s.selected,
        previous: old,
      };
    });
  };
};
$("#new").onclick = () => {
  if (automatic()) $("#replace").click();
  else load(null);
};
$("#history").onclick = () => {
  const list = saved();
  show(
    "历史草稿",
    list.length
      ? list
          .map(
            (b, n) =>
              `<button class="saved" data-open="${n}">${esc(b.spec.name || "商品图")} · ${b.scripts.length} 条<small>${esc(b.date)}</small></button>`,
          )
          .join("")
      : "<p>生成后自动保留最近 20 批。</p>",
  );
  all("[data-open]").forEach(
    (el) =>
      (el.onclick = () => {
        load(list[+el.dataset.open]);
        dialog.close();
      }),
  );
};
$("#example").onclick = () => {
  show(
    "四模型同题试写",
    `<p>深棕通勤包，内侧有独立钥匙袋。面向地铁通勤族，20 秒，禁用防水、秒取、轻盈。以下是已完成的文字试验，不会再次调用模型。</p><select id="direction">${angles
      .slice(0, 3)
      .map((a) => "<option>" + a + "</option>")
      .join("")}</select><div id="versions"></div>`,
  );
  const compare = () =>
    ($("#versions").innerHTML = trials
      .map((t) => {
        const s = t.scripts[$("#direction").selectedIndex];
        return (
          "<h3>" +
          esc(t.model) +
          " · " +
          esc(s.title) +
          "</h3>" +
          s.shots
            .map(
              (x, i) =>
                "<p><small>" +
                [0, 3, 8, 16][i] +
                " 秒</small>　" +
                esc(x.action) +
                " <b>" +
                esc(x.line) +
                "</b></p>",
            )
            .join("") +
          "<hr>"
        );
      })
      .join(""));
  $("#direction").onchange = compare;
  compare();
};
try {
  models = (await (await fetch("/models")).json()).models;
  for (const m of models) $("#model").add(new Option(m, m));
  const page = new URLSearchParams(location.search).get("scene");
  if (page === "mint")
    load({
      ...structuredClone(mint),
      id: crypto.randomUUID(),
      date: "虚构样品 · 不含功效承诺",
    });
  else if (page === "cafe") {
    director();
  } else if (page === "auto") {
    load(null);
    $("#scene").value = "auto";
    $("#scene").onchange();
  } else if (page === "alien") demo();
  else load(saved()[0] || null);
  restore();
  if (!models.length) say("未配置 OpenAI，仍可查看同题样稿。");
} catch {
  say("加载失败，请检查本机服务和浏览器存储。");
}
