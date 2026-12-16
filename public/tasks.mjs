const request = async (data) => {
  const r = await fetch("/background", {
    method: "POST",
    headers: { "x-shimu": "1" },
    body: JSON.stringify(data),
  });
  if (!r.ok) throw Error(await r.text());
  return r.json();
};
const prefix = "shimu-task:";
export async function submit(data) {
  const id = crypto.randomUUID();
  localStorage.setItem(prefix + id, String(Date.now()));
  const j = await request({ ...data, id, op: "submit" });
  return j;
}
export function monitor(esc, refreshFilms) {
  const $ = (s) => document.querySelector(s);
  let timer,
    seen = new Set(),
    loading = false;
  async function refresh() {
    if (loading) return;
    loading = true;
    clearTimeout(timer);
    try {
      const ids = Object.keys(localStorage)
        .filter((k) => k.startsWith(prefix))
        .sort((a, b) => +localStorage[b] - localStorage[a])
        .map((k) => k.slice(prefix.length));
      const jobs = ids.length
        ? await request({ op: "list", ids: ids.slice(0, 100) })
        : [];
      const busy = jobs.filter((j) => ["queued", "running"].includes(j.state));
      const stopped = jobs.filter((j) =>
        ["paused", "failed"].includes(j.state),
      );
      const done = jobs.filter((j) => j.output);
      for (const j of done)
        if (j.hasNotes)
          localStorage.setItem("shimu-notes:" + j.output.id, "#report=" + j.id);
      const fresh = done.some((j) => !seen.has(j.id));
      seen = new Set(done.map((j) => j.id));
      const label = busy.length
        ? "后台制作中 · " + busy.length + " 条，提交成功后可关闭页面"
        : stopped.length
          ? "有 " + stopped.length + " 条任务需要处理"
          : "";
      $("#activity").hidden = !label;
      $("#activity span").textContent = label || "制作完成，成片已可查看";
      $("#tasks").innerHTML = [
        ...busy,
        ...stopped,
        ...done.filter((j) => !j.output.saved),
      ]
        .map((j) => {
          const btn = (op, label) =>
            '<button class="link" data-command="' +
            op +
            '">' +
            label +
            "</button>";
          const action = j.output
            ? '<a href="/media/' + j.output.id + '" download>下载未入库成片</a>'
            : busy.includes(j)
              ? j.pause
                ? "正在暂停"
                : btn("pause", "暂停")
              : j.failed
                ? btn("retry", "重试失败镜头") + btn("fill", "商品图补齐")
                : btn("resume", "继续制作");
          return (
            '<div class="taskline" data-id="' +
            j.id +
            '"><div><b>' +
            esc(j.name) +
            "</b><small>" +
            esc(j.stage) +
            (j.error ? " · " + esc(j.error) : "") +
            '</small></div><a class="link" href="#report=' +
            j.id +
            '">查看制作详情</a>' +
            action +
            "</div>"
          );
        })
        .join("");
      $("#network").textContent = "";
      if (fresh && !$("#works").hidden) refreshFilms();
      if (busy.length) timer = setTimeout(refresh, 3000);
    } catch {
      $("#network").textContent = "暂时无法读取任务，正在重新连接。";
      timer = setTimeout(refresh, 8000);
    } finally {
      loading = false;
    }
  }
  $("#tasks").onclick = async (e) => {
    const op = e.target.dataset.command;
    if (!op) return;
    if (
      op !== "pause" &&
      !confirm(
        "继续执行剩余任务可能产生模型费用。已完成的镜头会保留，确认继续？",
      )
    )
      return;
    e.target.disabled = true;
    try {
      await request({ op, id: e.target.closest("[data-id]").dataset.id });
    } catch (e) {
      alert(e.message);
    }
    refresh();
  };
  window.addEventListener("storage", refresh);
  window.addEventListener("pageshow", refresh);
  refresh();
  return refresh;
}
