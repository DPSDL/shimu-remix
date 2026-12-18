// P0 硬预算：Muse 创建前原子预占 + 持久化逐次记录。
// 规则：一次创建预占 1 段；结果未知(pending)占额不释放；明确失败/超时同样计入不退；
// poll 不经过账本；重启后从磁盘记录重建，绝不超预算。
// 旧任务无预算配置(limit=null)时退化为“同一 token 至多一次创建、结果未知不盲发”。
import { mkdir, readFile, writeFile, rename, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

const dir = ".data/budget";
const tokenRe = /^[a-zA-Z0-9_-]{1,180}$/;
const keyRe = /^[a-zA-Z0-9_-]{1,64}$/;

export function budgetLimits() {
  let e = {};
  let raw = "";
  try {
    raw = readFileSync(".env", "utf8");
    e = parseEnv(raw);
  } catch (err) {
    if (err.code !== "ENOENT") throw Error("无法读取预算配置");
  }
  const seen = new Set();
  for (const line of raw.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?(MUSE_JOB_MAX_CREATES|MUSE_BATCH_MAX_CREATES)\s*=/.exec(line);
    if (!m) continue;
    if (seen.has(m[1])) throw Error("预算配置重复：" + m[1]);
    seen.add(m[1]);
  }
  const pick = (name, max) => {
    if (e[name] === undefined || e[name] === "") return undefined;
    const n = Number(e[name]);
    if (!Number.isInteger(n) || n < 1 || n > max)
      throw Error("预算配置无效：" + name);
    return n;
  };
  return {
    perJob: pick("MUSE_JOB_MAX_CREATES", 200),
    perBatch: pick("MUSE_BATCH_MAX_CREATES", 2000),
  };
}

// 同一进程内按账本串行化（跨任务/批次并发也不会双扣）；落盘 tmp+rename 原子替换。
const tails = new Map();
function serial(key, fn) {
  const next = (tails.get(key) || Promise.resolve())
    .catch(() => {})
    .then(fn);
  tails.set(key, next);
  return next.finally(() => {
    if (tails.get(key) === next) tails.delete(key);
  });
}
// 多账本原子事务：按固定顺序取锁，避免任务账本与批次账本交叉死锁；
// 全部校验通过后才逐一落盘，任何一本失败则整体不写入。
function serialMany(keys, fn) {
  const ordered = [...new Set(keys)].sort();
  let run = () => fn();
  for (const key of ordered.reverse()) {
    const inner = run;
    run = () => serial(key, inner);
  }
  return run();
}
const file = (key) => dir + "/" + key + ".json";
async function load(key) {
  try {
    const l = JSON.parse(await readFile(file(key), "utf8"));
    if (
      !Array.isArray(l.entries) ||
      !Number.isInteger(l.used) ||
      l.used !== l.entries.length ||
      !(l.limit === null || (Number.isInteger(l.limit) && l.limit >= 1)) ||
      l.entries.some(
        (x) =>
          !x ||
          typeof x.token !== "string" ||
          !tokenRe.test(x.token) ||
          !["pending", "failed", "succeeded", "timeout"].includes(x.status)
      ) ||
      new Set(l.entries.map((x) => x.token)).size !== l.entries.length
    )
      throw Error("bad");
    return l;
  } catch (e) {
    if (e.code === "ENOENT") return { limit: null, used: 0, entries: [] };
    throw Error("预算记录无法读取，已停止提交");
  }
}
async function store(key, l) {
  await mkdir(dir, { recursive: true });
  const f = file(key);
  await writeFile(f + ".tmp", JSON.stringify(l), { mode: 0o600 });
  await rename(f + ".tmp", f);
}
export async function budgetSummary(key) {
  if (!keyRe.test(key)) throw Error("预算标识无效");
  return serial("r:" + key, () => load(key));
}
// 绑定/收紧上限：只允许变小，不允许放大已生效的硬预算；已有用超记录如实保留。
export async function setLimit(key, limit) {
  if (!keyRe.test(key) || !Number.isInteger(limit) || limit < 1)
    throw Error("预算上限无效");
  return serial(key, async () => {
    const l = await load(key);
    if (l.limit !== null && limit > l.limit) throw Error("硬预算不能调大");
    l.limit = limit;
    await store(key, l);
    return l;
  });
}
// 创建前原子预占（可同时校验任务与批次两本账）。同一 token 已有记录绝不重复扣费：
// pending(结果未知)拒绝再创建；已定格的失败/成功原样返回，由调用方决定语义。
export async function reserve(keys, token, seconds) {
  const list = [...new Set((Array.isArray(keys) ? keys : [keys]).filter(Boolean))];
  if (!list.length || list.some((k) => !keyRe.test(k)) || !tokenRe.test(token))
    throw Error("预算标识无效");
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 360)
    throw Error("预占时长无效");
  return serialMany(list, async () => {
    const ledgers = [];
    for (const key of list) ledgers.push([key, await load(key)]);
    for (const [, l] of ledgers) {
      const hit = l.entries.find((x) => x.token === token);
      if (hit) {
        if (hit.status === "pending")
          throw Error("上次创建结果未知，已计入预算；请先核对原任务，勿重复提交");
        return { replay: true, status: hit.status, id: hit.id };
      }
      if (l.limit !== null && l.used >= l.limit)
        throw Error("已达硬预算上限（" + l.limit + " 段），已停止新提交");
    }
    for (const [, l] of ledgers) {
      l.entries.push({
        token,
        seconds,
        status: "pending",
        at: new Date().toISOString(),
      });
      l.used += 1;
    }
    for (const [key, l] of ledgers) await store(key, l);
    return { replay: false };
  });
}
// 记录明确结果。pending→终态不退额度；同态重写幂等；异态改写拒绝。
export async function settle(keys, token, status, id) {
  const list = [...new Set((Array.isArray(keys) ? keys : [keys]).filter(Boolean))];
  if (
    !list.length ||
    list.some((k) => !keyRe.test(k)) ||
    !tokenRe.test(token)
  )
    throw Error("预算标识无效");
  if (!["failed", "succeeded", "timeout"].includes(status))
    throw Error("预算结果状态无效");
  return serialMany(list, async () => {
    const ledgers = [];
    for (const key of list) {
      const l = await load(key);
      const hit = l.entries.find((x) => x.token === token);
      if (!hit) throw Error("预算记录缺少该次预占");
      if (hit.status !== "pending" && hit.status !== status)
        throw Error("预算记录已定格，不能改写结果");
      ledgers.push([key, l, hit]);
    }
    for (const [, , hit] of ledgers) {
      hit.status = status;
      if (id) hit.id = id;
      hit.doneAt = new Date().toISOString();
    }
    for (const [key, l] of ledgers) await store(key, l);
    return ledgers[0][2];
  });
}
// 仅供离线测试清理临时账本；业务代码不得调用。
export async function resetLedgerForTest(key) {
  await rm(file(key), { force: true });
}