export const prefix = "orbit-v1:";
export async function request(data, path = "/orbit") {
  const r = await fetch(path, {
    method: "POST",
    headers: { "x-shimu": "1" },
    body:
      typeof data === "string" || data instanceof Blob
        ? data
        : JSON.stringify(data),
  });
  if (!r.ok) {
    const body = await r.text();
    throw Error(
      r.status === 403
        ? "当前网络没有工作台访问权限，请核对网络授权。"
        : body.trim().startsWith("<")
          ? "服务暂时不可用（" + r.status + "）"
          : body,
    );
  }
  return r.json();
}
export async function startOrbit(files, model, notice, length = "auto") {
  if (!model) throw Error("请选剧本模型");
  if (
    !files.length ||
    files.length > 36 ||
    files.some(
      (f) =>
        !f.size ||
        f.size > 32 * 1024 ** 2 ||
        !/[.](jpe?g|png|webp)$/i.test(f.name),
    )
  )
    throw Error("请选 1–36 张 JPG、PNG 或 WebP，每张不超过 32 MB");
  if (
    !confirm(
      "为 " +
        files.length +
        " 件商品分别查资料、写剧本、画分镜。每件最多生成 6 页分镜，" +
        (length === "51"
          ? "经典固定模板"
          : "含独立编剧审核，未过时最多自动修正 3 次") +
        "。文字、检索和图片可能计费。只做分镜，不调用 Muse。确认拥有图片使用权限并开始？",
    )
  )
    return;
  const duration =
    length === "51" ? undefined : length === "auto" ? "auto" : Number(length);
  const list = [...files],
    errors = [];
  let done = 0,
    first;
  async function upload() {
    while (list.length) {
      const file = list.shift();
      try {
        const { id: photo } = await request(
          file,
          "/upload?ext=" + file.name.split(".").pop().toLowerCase(),
        );
        const id = crypto.randomUUID();
        localStorage.setItem(
          prefix + id,
          JSON.stringify({
            name: file.name,
            created: Date.now(),
            duration,
            photo,
            model,
          }),
        );
        first ??= id;
        await request({ op: "create", photo, model, id, duration });
      } catch (e) {
        errors.push(file.name + " · " + e.message);
      }
      notice.textContent =
        "已处理 " + ++done + " / " + files.length + "，上传完成前请保留页面。";
    }
  }
  await Promise.all([upload(), upload(), upload()]);
  if (errors.length)
    throw Error(
      "部分提交未确认，请先查看任务，避免重复计费。" + errors.join(" / "),
    );
  if (first) {
    if (location.pathname === "/science.html") {
      history.replaceState(null, "", "#" + first);
      location.reload();
    } else location.assign("/science.html#" + first);
  }
}
