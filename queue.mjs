import { productionNotes } from "./public/reports.mjs";
import { mkdir, readdir, readFile, writeFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

export function limit(n) {
  const wait = [];
  let free = n;
  return async (fn) => {
    if (free) free--;
    else await new Promise((resolve) => wait.push(resolve));
    try {
      return await fn();
    } finally {
      if (wait.length) wait.shift()();
      else free++;
    }
  };
}

// Acknowledgement follows the atomic write. Never repeat an interrupted paid call on boot.
export async function queue(dir, execute, concurrency = 3) {
  await mkdir(dir, { recursive: true });
  const jobs = new Map(),
    pending = [],
    writes = new Map();
  let active = 0;
  const filename = (id) => join(dir, id + ".json");
  function save(j) {
    const path = filename(j.id),
      text = JSON.stringify(j);
    const next = (writes.get(j.id) || Promise.resolve())
      .catch(() => {})
      .then(async () => {
        await writeFile(path + ".tmp", text, { mode: 0o600 });
        await rename(path + ".tmp", path);
      });
    writes.set(j.id, next);
    return next;
  }
  function pump() {
    while (active < concurrency && pending.length) {
      const j = pending.shift();
      if (j.state !== "queued") continue;
      active++;
      j.state = "running";
      j.stage = "准备素材";
      (async () => {
        try {
          await save(j);
          const output = await execute(j, async (stage) => {
            j.stage = stage;
            await save(j);
          });
          if (output) {
            j.notes = productionNotes(j);
            delete j.input;
            delete j.project;
            delete j.tokens;
            j.output = output;
            j.state = "done";
            j.stage = "已完成";
          } else {
            j.state = "paused";
            j.stage = "已暂停";
          }
        } catch (e) {
          if (e.paused) {
            j.state = "paused";
            j.stage = "已暂停";
          } else {
            j.state = "failed";
            j.stage = "处理失败";
            j.error = e.code
              ? "素材或文件不可用"
              : String(e.message).slice(0, 160);
          }
        } finally {
          try {
            await save(j);
          } finally {
            active--;
            pump();
          }
        }
      })().catch(() => console.error("任务进度写入失败", j.id));
    }
  }
  for (const file of await readdir(dir)) {
    if (!/^[a-f0-9-]{36}\.json$/.test(file)) continue;
    const j = JSON.parse(await readFile(join(dir, file), "utf8"));
    if (j.state === "running") {
      j.state = "paused";
      j.stage = "服务重启，已暂停";
      await save(j);
    }
    jobs.set(j.id, j);
    if (j.state === "queued") pending.push(j);
  }
  pending.sort((a, b) => a.created - b.created);
  pump();
  function view(j) {
    const {
      id,
      name,
      created,
      state,
      stage,
      error,
      output,
      pause,
      mode,
      failed,
      done,
      total,
    } = j;
    return {
      hasNotes: !!j.notes,
      id,
      name,
      created,
      state,
      stage,
      error,
      output,
      pause,
      mode,
      failed,
      done,
      total,
    };
  }
  return async function command({ op, id, ids, input }) {
    if (op === "list")
      return ids
        .slice(0, 100)
        .map((id) => jobs.get(id))
        .filter(Boolean)
        .map(view);
    let j = jobs.get(id);
    if (op === "notes" && j) return { ...view(j), notes: productionNotes(j) };
    if (op === "submit") {
      if (!/^[a-f0-9-]{36}$/.test(id) || typeof id !== "string")
        throw Error("任务编号无效");
      if (j) {
        await writes.get(id);
        return view(j);
      }
      if (pending.length >= 60) throw Error("等待任务过多，请稍后再试");
      j = {
        id,
        input,
        name: input.name,
        mode: input.mode,
        created: Date.now(),
        state: "queued",
        stage: "等待空位",
        done: 0,
      };
      jobs.set(id, j);
      try {
        await save(j);
      } catch (e) {
        jobs.delete(id);
        throw e;
      }
      if (j.state === "queued") pending.push(j);
      pump();
    } else if (!j) throw Error("找不到任务");
    else if (op === "pause") {
      if (j.state === "queued") {
        j.state = "paused";
        j.stage = "已暂停";
        if (pending.includes(j)) pending.splice(pending.indexOf(j), 1);
      } else if (j.state === "running") j.pause = true;
      await save(j);
    } else if (
      ["resume", "retry", "fill"].includes(op) &&
      ["paused", "failed"].includes(j.state)
    ) {
      if (!!j.failed !== (op !== "resume")) throw Error("请刷新任务状态");
      if (j.failed) {
        if (op === "retry") j.tokens[j.done] = randomUUID();
        else j.project.shots[j.done++].filled = true;
        delete j.failed;
      }
      j.pause = false;
      delete j.error;
      j.state = "queued";
      j.stage = "等待空位";
      await save(j);
      if (j.state === "queued" && !pending.includes(j)) {
        pending.push(j);
        pump();
      }
    }
    return view(j);
  };
}

// Shared across single and batch jobs, including manual audits.
export const imageSlot = limit(3);
export async function pool(items, count, fn, stop = () => false) {
  let cursor = 0,
    failure;
  async function worker() {
    while (cursor < items.length && !stop() && !failure) {
      const item = items[cursor++];
      try {
        await fn(item);
      } catch (e) {
        failure = e;
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(count, items.length) }, worker),
  );
  if (failure) throw failure;
}
