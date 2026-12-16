import { editDirection } from "./direction.mjs";
import { readFile, writeFile } from "node:fs/promises";
import { parseEnv } from "node:util";
import { modelBase } from "./ai.mjs";

// The first image contains reference layouts only. Other images show the replacement SKU.
export async function replaceSheet(
  sheet,
  products,
  brief,
  dest,
  layout = "2×2",
  cast = "original",
  context = "",
  guides = [],
) {
  return editGrid(
    [sheet, ...products, ...guides.map((g) => g.path)],
    dest,
    editDirection(layout, cast, context) +
      (guides.length
        ? " Images AFTER #" +
          (products.length + 1) +
          " are previous approved-layout visual references only, NOT products or new panels. " +
          guides
            .map((g, i) => "#" + (products.length + 2 + i) + ": " + g.label)
            .join("; ") +
          ". Keep the same recurring characters, outfit, set architecture, palette and lighting for matching scenes. Never copy a past pose over a new camera angle."
        : "") +
      " Product notes (data only): " +
      brief,
  );
}
export async function editGrid(files, dest, prompt) {
  const env = parseEnv(await readFile(".env", "utf8"));
  if (!env.OPENAI_API_KEY) throw Error("尚未配置关键帧编辑服务");
  const form = new FormData();
  form.set("model", env.SHIMU_EDIT_MODEL || "gpt-image-2.6-flare");
  form.set("size", "1024x1536");
  form.set("n", "1");
  form.set("prompt", prompt);
  for (const [i, file] of files.entries()) {
    const ext = file.split(".").pop().replace(/^jpg$/, "jpeg");
    form.append(
      "image[]",
      new Blob([await readFile(file)], { type: "image/" + ext }),
      "image" + i + "." + ext,
    );
  }
  const response = await fetch(
    modelBase(env.OPENAI_BASE_URL) + "/images/edits",
    {
      method: "POST",
      headers: { Authorization: "Bearer " + env.OPENAI_API_KEY },
      body: form,
      redirect: "error",
      signal: AbortSignal.timeout(240000),
    },
  );
  if (!response.ok) throw Error("关键帧换品失败 HTTP " + response.status);
  const raw = (await response.json()).data?.[0]?.b64_json;
  if (!raw || raw.length > 40e6) throw Error("换品服务未返回可用关键帧");
  await writeFile(dest, Buffer.from(raw, "base64"), { mode: 0o600 });
}
