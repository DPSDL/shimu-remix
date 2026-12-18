import { cameraNote } from "./muse-cues.mjs";

export function mountLibrary(root) {
  const button = root.querySelector("button");
  const clear = root.querySelector("[data-muse-clear]");
  let selected, dialog;
  function choose(note) {
    selected = note;
    button.textContent = note ? "镜头参考 · " + note.title : "浏览 Muse 提示词库";
    clear.hidden = !note;
    root.querySelector("span").textContent = note ? note.cue : "可选 · 默认跟随原片";
  }
  clear.onclick = () => choose(null);
  button.onclick = async () => {
    try {
      const { catalog } = await import("./muse-catalog.mjs");
      dialog ??= library(catalog, choose);
      dialog.showModal();
    } catch {
      root.querySelector("span").textContent = "加载失败，请刷新后再试";
    }
  };
  return () => selected ? { musePrompt: selected.slug } : {};
}

function library(catalog, choose) {
  const dialog = document.createElement("dialog");
  dialog.className = "muse-dialog";
  dialog.setAttribute("aria-label", "Muse 提示词库");
  dialog.innerHTML = `
    <header><strong>Muse 提示词库</strong><button aria-label="关闭">×</button></header>
    <div class="muse-filter"><input type="search" aria-label="搜索提示词" placeholder="搜索标题、标签或提示词" autofocus>
    <select aria-label="筛选分类"><option value="">全部分类</option></select></div>
    <section><div class="muse-list"></div>
    <article><small></small><h2></h2><p></p>
    <div class="muse-actions"><button class="use">套用镜头建议</button><button class="copy">复制原文</button>
    <a target="_blank" rel="noopener noreferrer">看原作 ↗</a></div>
    <pre></pre></article></section>
    <footer><span role="status"></span><a href="https://github.com/museaigen/awesome-muse-prompts/blob/main/README_ZH.md" target="_blank" rel="noopener noreferrer">来源 · Awesome Muse Prompts ↗</a></footer>`;
  document.body.append(dialog);
  const $ = selector => dialog.querySelector(selector);
  const list = $(".muse-list"), filter = $("select"), search = $("input");
  for (const name of new Set(catalog.map(row => row[2])))
    filter.add(new Option(name, name));
  $("header button").onclick = () => dialog.close();
  function preview(row, button) {
    const [slug, title, topic, ratio, tags, text] = row;
    const note = cameraNote(row);
    list.querySelector("[aria-pressed=true]")?.setAttribute("aria-pressed", "false");
    button.setAttribute("aria-pressed", "true");
    $("small").textContent = [topic, ratio, ...tags].join(" · ");
    $("h2").textContent = title;
    $("p").textContent = note ? "实际套用 · " + note.cue : "图片提示词可复制，不能套用到视频。";
    $("pre").textContent = text;
    $("article").scrollTop = 0;
    $("article a").href = "https://www.museaigen.com/zh/gallery/" + slug;
    $(".use").hidden = !note;
    $(".use").onclick = () => { choose(note); dialog.close(); };
    $(".copy").textContent = "复制原文";
    $(".copy").onclick = async () => {
      try {
        await navigator.clipboard.writeText(text);
        if ($("pre").textContent === text) $(".copy").textContent = "已复制";
      } catch {
        const range = document.createRange();
        range.selectNodeContents($("pre"));
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        $(".copy").textContent = "已选中，请手动复制";
      }
    };
  }
  function render() {
    const term = search.value.trim().toLowerCase();
    const rows = catalog.filter(([, title, topic, , tags, text]) =>
      (!filter.value || filter.value === topic) &&
      [title, topic, ...tags, text].some(s => s.toLowerCase().includes(term)));
    list.replaceChildren();
    list.scrollTop = 0;
    $("footer span").textContent = rows.length + " / " + catalog.length + " 条";
    $("article").hidden = !rows.length;
    if (!rows.length) list.textContent = "没有匹配结果，试试更短的关键词";
    for (const row of rows) {
      const b = document.createElement("button");
      b.textContent = row[1];
      b.onclick = () => preview(row, b);
      list.append(b);
      if (row === rows[0]) preview(row, b);
    }
  }
  search.oninput = filter.onchange = render;
  render();
  return dialog;
}
