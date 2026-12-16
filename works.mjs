import { readdir, readFile, writeFile, rename, stat } from "node:fs/promises";
import { join } from "node:path";

// Only provision this directory for a single trusted workspace.
// Index final homepage exports, never infer works by enumerating uploaded media.
export function library(data) {
  const dir = join(data, "works");
  async function record(id, name, ref) {
    if (
      !/^[a-f0-9-]{36}\.mp4$/.test(id) ||
      !/^[a-f0-9-]{36}\.(mp4|mov|webm)$/.test(ref) ||
      typeof name !== "string" ||
      !name.trim()
    )
      throw Error("作品信息无效");
    const { mtimeMs: created } = await stat(join(data, id));
    return { id, name: name.slice(0, 160), ref, created };
  }
  return {
    async publish(result, headers) {
      if (!headers["x-work-name"]) return result;
      try {
        const work = await record(
          result.id,
          decodeURIComponent(headers["x-work-name"]),
          headers["x-work-ref"],
        );
        const path = join(dir, result.id + ".json");
        await writeFile(path + ".tmp", JSON.stringify(work), { mode: 0o600 });
        await rename(path + ".tmp", path);
        return { ...result, saved: true };
      } catch (e) {
        if (e.code === "ENOENT") return result;
        return { ...result, saved: false };
      }
    },
    async list() {
      let files;
      try {
        files = await readdir(dir);
      } catch (e) {
        if (e.code === "ENOENT") return [];
        throw e;
      }
      const works = [];
      for (const file of files) {
        if (!/^[a-f0-9-]{36}\.mp4\.json$/.test(file)) continue;
        try {
          const { name, ref } = JSON.parse(
            await readFile(join(dir, file), "utf8"),
          );
          works.push(await record(file.slice(0, -5), name, ref));
        } catch {
          /* A missing output or broken record must not hide other works. */
        }
      }
      return works.sort((a, b) => b.created - a.created);
    },
  };
}
