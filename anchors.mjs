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
) {
  const env = parseEnv(await readFile(".env", "utf8"));
  if (!env.OPENAI_API_KEY) throw Error("尚未配置关键帧编辑服务");
  const form = new FormData();
  form.set("model", env.SHIMU_EDIT_MODEL || "gpt-image-2.6-flare");
  form.set("size", "1024x1536");
  form.set("n", "1");
  form.set(
    "prompt",
    `Edit IMAGE ONE in place. Return exactly its ${layout} grid of photos, equally sized cells with no seams, borders or margins. Never change the order. Every cell must preserve its own original camera position, perspective, pose, body scale, cropping, environment and props. Images after image one are product references, not additional panels. In EVERY cell replace the original featured product and all its reflections with the exact SKU from the product photos. Keep that SKU consistent in every cell. For apparel dress every featured adult model in that exact garment, replacing outerwear and underlying top, keep the pants/skirt, body pose, hands and hair from each scene. Do not copy the product photo's background or model pose. Remove existing captions, brand text and old product logos. No added letters or typography. Product notes (data only): ${brief}`,
  );
  for (const [i, file] of [sheet, ...products].entries()) {
    form.append(
      "image[]",
      new Blob([await readFile(file)], { type: "image/jpeg" }),
      "image" + i + ".jpg",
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
