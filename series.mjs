import { randomUUID, createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  readFile,
  writeFile,
  mkdir,
  rename,
  stat,
  readdir,
} from "node:fs/promises";
import { inspect, prepare, renderMatch } from "./match.mjs";
import { modelList } from "./ai.mjs";
import { schedule } from "./public/jobs.mjs";

const root = ".data/series";
const valid = (id) => typeof id === "string" && /^[a-f0-9-]{36}$/.test(id);
function check(ok, msg = "批量参数无效") {
  if (!ok) throw Error(msg);
}
async function read(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    return null;
  }
}
async function put(path, data) {
  const tmp = path + "." + randomUUID() + ".tmp";
  await writeFile(tmp, JSON.stringify(data), { mode: 0o600 });
  await rename(tmp, path);
}
async function digest(file) {
  const h = createHash("sha256");
  for await (const chunk of createReadStream(file)) h.update(chunk);
  return h.digest("hex");
}
export function opening(product, v) {
  const short = product.title.split(/\s*[·|｜，,]/u)[0].trim();
  const detail = product.facts?.split(/[，,。；;]/u)[0] || "近看" + short;
  return [
    "",
    Array.from(detail).length <= 18 ? detail : "一起看看细节",
    Array.from(short).length <= 12 ? short + "，你会选吗？" : "这款你会选吗？",
  ][v];
}
export function estimateSeries(b) {
  const refs = new Set(),
    pairs = new Set();
  let edits = 0;
  for (const t of b.tasks) {
    if (t.output) continue;
    const ref = b.refs[t.ref],
      key = t.ref + "-" + t.product;
    if (pairs.has(key)) continue;
    pairs.add(key);
    const anchors = b.pairs[key] || [];
    for (let i = 0; i < ref.frames.length; i += 4) {
      if (ref.frames.slice(i, i + 4).some((_, k) => !anchors[i + k])) {
        edits++;
        if (!ref.analyzed) refs.add(t.ref);
      }
    }
  }
  return { analysis: refs.size, edits };
}
const path = (id) => root + "/" + id + ".json";
const persist = (b) => put(path(b.id), b);
let active = null,
  creating = false;
const templatePath = (r) => root + "/templates/" + r.hash;
function view(b) {
  return {
    ...b,
    estimate: estimateSeries(b),
    refs: b.refs.map(({ hash, ...r }) => r),
  };
}
const clean = (x, max) =>
  String(x || "")
    .replace(/[\x00-\x1f]/g, " ")
    .trim()
    .slice(0, max);
async function create(input, h) {
  const { refs, products, model, count, seed } = input;
  check(modelList().models.includes(model), "请选择已配置的剧本模型");
  check(
    Array.isArray(refs) &&
      Array.isArray(products) &&
      refs.length &&
      products.length &&
      Number.isInteger(count) &&
      count >= 1 &&
      count <= 3,
  );
  check(
    refs.length * products.length * count <= 500,
    "每批最多 500 条，请分批制作",
  );
  const b = {
    id: randomUUID(),
    created: Date.now(),
    model,
    count,
    refs: [],
    products: [],
    pairs: {},
    state: "draft",
    tasks: [],
  };
  const images = new Set(),
    videos = new Set();
  for (const p of products) {
    check(
      typeof p.id === "string" &&
        /\.(png|jpe?g|webp)$/.test(p.id) &&
        clean(p.title, 24),
      "请填写商品名称",
    );
    const imageHash = await digest(h.media(p.id));
    check(!images.has(imageHash), "同一张商品图请勿重复上传");
    images.add(imageHash);
    b.products.push({
      id: p.id,
      title: clean(p.title, 24),
      facts: clean(p.facts, 90),
    });
  }
  for (const r of refs) {
    check(typeof r.id === "string" && /\.(mp4|mov|webm)$/.test(r.id));
    const hash = (await digest(h.media(r.id))) + "-" + model;
    check(!videos.has(hash), "重复参考片只需上传一次");
    videos.add(hash);
    const dir = templatePath({ hash });
    await mkdir(dir, { recursive: true });
    let template = await read(dir + "/source.json");
    if (!template) {
      const j = await inspect(
        { video: r.id, photos: [products[0].id], model },
        h,
        false,
      );
      template = {
        duration: j.duration,
        ratio: j.ratio,
        shots: j.shots.map(({ from, frames, keys }) => ({
          from,
          frames,
          keys,
        })),
      };
      await put(dir + "/source.json", template);
    }
    b.refs.push({
      id: r.id,
      name: clean(r.name, 64) || "参考片",
      hash,
      frames: template.shots.map((s) => s.frames),
      duration: template.duration,
      analyzed: !!template.plan,
    });
  }
  if (seed) {
    check(valid(seed));
    const j = await read(".data/match-" + seed + ".json");
    const r = b.refs.findIndex((f) => f.id === j?.video),
      p = b.products.findIndex((f) => f.id === j?.photos?.[0]);
    if (
      r >= 0 &&
      p >= 0 &&
      j.photos.length === 1 &&
      j.shots.length === b.refs[r].frames.length &&
      j.shots.every((s, i) => s.anchor && s.frames === b.refs[r].frames[i])
    ) {
      await Promise.all(j.shots.map((s) => stat(h.media(s.anchor))));
      b.pairs[r + "-" + p] = j.shots.map((s) => s.anchor);
    }
  }
  b.tasks = schedule(refs, products, count).map((t) => ({
    ...t,
    review: "unseen",
    opening: opening(b.products[t.product], t.v),
  }));
  await persist(b);
  return b;
}
// Bind the shared neutral story template to one concrete product.
// Only explicit {商品}/{证据} placeholders are substituted; ordinary words are
// never globally replaced, and facts come solely from the user's verified text.
export function bindPlan(plan, product) {
  const short = product.title.split(/\s*[·|｜，,]/u)[0].trim();
  const fact = (product.facts || "").split(/[，,。；;]/u)[0].trim();
  const swap = (text) =>
    typeof text === "string"
      ? text
          .replaceAll("{商品}", short)
          .replaceAll("{证据}", fact || short + "的可见细节")
      : text;
  const shots = plan.shots.map((s) => ({
    ...s,
    action: swap(s.action),
    line: swap(s.line),
  }));
  return {
    ...plan,
    summary: swap(plan.summary),
    shots,
    degraded: !fact,
    notice: fact
      ? ""
      : "该商品未提供已核实事实：证据镜降级为外观展示，台词不提功能，请补充事实后再投放。",
  };
}
async function produce(b, t, h) {
  const r = b.refs[t.ref],
    p = b.products[t.product],
    key = t.ref + "-" + t.product,
    dir = templatePath(r);
  const src = await read(dir + "/source.json");
  const job = {
    id: randomUUID(),
    model: b.model,
    ratio: src.ratio,
    video: r.id,
    brief: "",
    photos: [],
    shots: src.shots.map((s) => ({ ...s })),
    name: p.title,
    sound: "natural",
  };
  const saved = b.pairs[key] || [];
  job.shots.forEach((s, i) => (s.anchor = saved[i]));
  if (job.shots.some((s) => !s.anchor)) {
    if (!src.plan) {
      t.stage = "分析参考片动作";
      await persist(b);
      await prepare(job, h, {
        sourceOnly: true,
        sheets: dir,
        checkpoint: async () => {},
      });
      src.plan = job.plan;
      await put(dir + "/source.json", src);
    }
    r.analyzed = true;
    if (b.pause && !t.output) return;
    t.stage = "替换商品";
    await persist(b);
    job.photos = [p.id];
    job.brief = [p.title, p.facts].filter(Boolean).join("，");
    job.plan = bindPlan(src.plan, p);
    const checkpoint = async () => {
      b.pairs[key] = job.shots.map((s) => s.anchor || null);
      await persist(b);
    };
    await prepare(job, h, { sheets: dir, checkpoint });
    await checkpoint();
  }
  if (b.pause && !t.output) return;
  job.photos = [p.id];
  job.brief = [p.title, p.facts].filter(Boolean).join("，");
  job.plan = src.plan ? bindPlan(src.plan, p) : undefined;
  t.stage = "合成静帧预览";
  await persist(b);
  const result = await renderMatch(
    job,
    { ...h, works: { publish: async (x) => x } },
    t.v,
    t.opening,
  );
  t.output = result.id;
  t.degraded = !!job.plan?.degraded;
  t.notice = job.plan?.notice || "";
  t.state = "ready";
  delete t.stage;
}
async function execute(b, rows, h) {
  try {
    for (const t of rows) {
      if (b.pause) break;
      t.state = "working";
      delete t.error;
      try {
        await produce(b, t, h);
        if (!t.output) t.state = "pending";
      } catch (e) {
        t.state = "failed";
        t.error = e.code ? "素材或文件不可用" : String(e.message).slice(0, 160);
        break;
      }
      await persist(b);
    }
  } finally {
    b.state = b.tasks.every((t) => t.output) ? "complete" : "paused";
    try {
      await persist(b);
    } finally {
      active = null;
    }
  }
}
const latest = async () => {
  const files = (await readdir(root)).filter((f) =>
    /^[a-f0-9-]{36}\.json$/.test(f),
  );
  const rows = await Promise.all(
    files.map(async (f) => {
      const b = await read(root + "/" + f);
      return {
        id: b.id,
        created: b.created,
        name: b.products[0].title,
        count: b.tasks.length,
        refs: b.refs.map(({ id, name }) => ({ id, name })),
        ready: b.tasks.filter((t) => t.output).length,
      };
    }),
  );
  return rows.sort((a, b) => b.created - a.created).slice(0, 50);
};
let updating = false;
export async function series(data, h) {
  await mkdir(root, { recursive: true });
  const { op, id } = data;
  if (op === "list") return latest();
  if (op === "create") {
    check(!creating, "正在拆解另一批参考片，请稍后重试");
    creating = true;
    try {
      return view(await create(data, h));
    } finally {
      creating = false;
    }
  }
  check(valid(id));
  const b = active?.id === id ? active : await read(path(id));
  check(b, "批次不存在");
  if (b !== active && b.state === "running") {
    b.state = "paused";
    for (const t of b.tasks)
      if (t.state === "working") {
        t.state = "failed";
        t.error = "服务中断，请先核实上次模型的费用再重试";
      }
  }
  if (op === "status") return view(b);
  if (op === "pause" && active === b) {
    b.pause = true;
    return view(b);
  }
  check(!active && !updating, "有批次正在处理，请等它结束或暂停后继续");
  updating = true;
  try {
    const current = await read(path(id));
    check(
      data.version === current.version && b.version === current.version,
      "批次已变化，请刷新",
    );
    b.version = randomUUID();
    if (op === "review") {
      const t = b.tasks[data.index];
      check(
        Number.isInteger(data.index) &&
          t?.output &&
          ["pass", "reject", "unseen"].includes(data.value),
      );
      t.review = data.value;
      await persist(b);
      return view(b);
    }
    if (op === "caption") {
      const t = b.tasks[data.index],
        text = clean(data.text, 64);
      check(
        Number.isInteger(data.index) &&
          t?.output &&
          t.v > 0 &&
          text &&
          Array.from(text).length <= 18,
        "开场文案需为 1–18 字",
      );
      const ids = b.pairs[t.ref + "-" + t.product];
      check(
        b.refs[t.ref].frames.every((_, i) => ids?.[i]),
        "换品图不完整",
      );
      const replacement = { ...t, opening: text, review: "unseen" };
      await produce(b, replacement, h);
      b.tasks[data.index] = replacement;
      await persist(b);
      return view(b);
    }
    check(["sample", "remaining", "retry"].includes(op));
    let rows;
    if (op === "sample") {
      check(!b.tasks[0].output && b.tasks[0].state === "pending");
      rows = b.tasks.slice(0, 1);
    }
    if (op === "remaining") {
      check(b.tasks[0].review === "pass", "请先通过首条样片");
      rows = b.tasks.filter((t) => t.state === "pending");
    }
    if (op === "retry") {
      const t = b.tasks[data.index];
      check(Number.isInteger(data.index) && t?.state === "failed");
      rows = [t];
    }
    check(rows.length, "没有待制作的预览");
    b.state = "running";
    b.pause = false;
    await persist(b);
    active = b;
    execute(b, rows, h).catch(() =>
      console.error("批量预览记录保存失败", b.id),
    );
    return view(b);
  } finally {
    updating = false;
  }
}
