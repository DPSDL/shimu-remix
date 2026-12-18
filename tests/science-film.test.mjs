// 成片详情回归：刷新后 filmJobs 为空不得崩溃，恢复只发 status 续查，不重复计费。
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { beats } from "../orbit.mjs";
import { orbitFilm } from "../orbit-film.mjs";

function node(tag) {
  return {
    tag,
    children: [],
    style: {},
    hidden: false,
    disabled: false,
    checked: false,
    textContent: "",
    classList: { toggle() {}, add() {}, remove() {} },
    append(n) {
      this.children.push(n);
    },
    replaceChildren() {
      this.children = [];
    },
    querySelectorAll() {
      return [];
    },
    querySelector(sel) {
      if (sel === "input:checked") {
        const radios = collect(this).filter((n) => n.type === "radio");
        return radios.find((r) => r.checked) ?? null;
      }
      return (this._qs ??= {})[sel] ??= node("span");
    },
    scrollIntoView() {},
    add() {},
    click() {},
  };
}
const collect = (n) => [n, ...n.children.flatMap(collect)];
const texts = (n) =>
  [n.textContent, ...n.children.flatMap(texts)].filter(Boolean);
const buttons = (n) => [
  ...(n.tag === "button" ? [n] : []),
  ...n.children.flatMap(buttons),
];
function makeDom() {
  const ids = {};
  const document = {
    createElement: node,
    querySelector: (s) => (ids[s] ??= node("div")),
    getElementById: () => null,
  };
  return { document, ids };
}
function makeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    dump: (k) => map.get(k),
  };
}
const settle = async () => {
  for (let k = 0; k < 60; k++) await wait(5);
};
// 用真实 orbit-film 后端（Muse 发送替换为计数桩）驱动页面脚本，隔离网络。
async function setup(t, send) {
  const root = await mkdtemp(join(tmpdir(), "science-film-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const sourceDir = join(root, "orbit");
  await mkdir(sourceDir, { recursive: true });
  const source = randomUUID();
  const clean = beats.map(() => randomUUID() + ".jpg");
  await writeFile(
    join(sourceDir, source + ".json"),
    JSON.stringify({
      id: source,
      phase: "done",
      issues: [],
      panels: clean.slice(),
      clean,
      play: {
        layout: "inset",
        setting: "实验室",
        experiment: "演示",
        words: 120,
        source: {
          fact: "知识点",
          url: "https://example.edu/x",
          title: "来源",
          quote: "原文",
          checked: "2026-01-01",
        },
        panels: beats.map((b) => ({
          ...b,
          action: "动作" + b.index,
          camera: "中景",
          cue: "提示" + b.index,
          phase: "阶段",
          sfx: "音效",
        })),
        dialogue: [
          { shot: 1, role: "甲", line: "台词一", from: 0, to: 90 },
          { shot: 11, role: "乙", line: "台词二", from: 700, to: 800 },
        ],
      },
    }),
  );
  for (const p of clean) await writeFile(join(root, p), "img");
  const work = orbitFilm(
    join(root, "film"),
    {
      sourceDir,
      media: (id) => join(root, id),
      frame: async () => "data:image/jpeg;base64,x",
      normalize: async () => ({ id: randomUUID() + ".mp4" }),
    },
    {
      send,
      sleep: async () => {},
      readDialogue: async () => ({ title: "测试", dialogue: [] }),
      // 契约：lastFrame 返回持久化本机媒体编号 uuid.jpg，不是 data URL。
      lastFrame: async () => randomUUID() + ".jpg",
      slice: async () => ({ id: randomUUID() + ".mp4" }),
      cut: async (job) => ({
        id: randomUUID() + ".mp4",
        name: "测试.mp4",
        missing: job.shots.filter((s) => !s.clip).length,
        sound: "dub",
        saved: true,
      }),
    },
  );
  const calls = [];
  const { document, ids } = makeDom();
  const storage = makeStorage();
  const fetch = async (path, opts) => {
    if (path === "/models")
      return { ok: true, json: async () => ({ models: ["m"], muse: {} }) };
    const data = JSON.parse(opts.body);
    calls.push({ path, ...data });
    try {
      const result =
        path === "/orbit-film"
          ? await work(data)
          : data.op === "status"
            ? JSON.parse(
                await readFile(join(sourceDir, data.id + ".json"), "utf8"),
              )
            : assert.fail("意外的 /orbit 操作 " + data.op);
      return { ok: true, json: async () => result };
    } catch (e) {
      return { ok: false, text: async () => e.message };
    }
  };
  const globals = {
    document,
    localStorage: storage,
    location: {
      hash: "#" + source,
      origin: "http://x",
      pathname: "/science.html",
    },
    history: { replaceState() {} },
    confirm: () => true,
    crypto: { randomUUID },
    Option: class {
      constructor(text, value) {
        this.text = text;
        this.value = value;
      }
    },
    fetch,
  };
  const saved = {};
  for (const [k, v] of Object.entries(globals)) {
    saved[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    Object.defineProperty(globalThis, k, {
      value: v,
      writable: true,
      configurable: true,
    });
  }
  t.after(() => {
    for (const [k, d] of Object.entries(saved))
      if (d) Object.defineProperty(globalThis, k, d);
      else delete globalThis[k];
  });
  const confirms = [];
  globalThis.confirm = (msg) => {
    confirms.push(msg);
    return true;
  };
  const reload = async () => {
    await import("../public/science.mjs?case=" + randomUUID());
    await settle();
  };
  await reload();
  return { source, work, calls, ids, storage, fetch, reload, confirms, root };
}
const filmCalls = (calls) => calls.filter((c) => c.path === "/orbit-film");
const noSend = async () => assert.fail("不应提交 Muse 付费请求");

test("filmJobs为空渲染成片详情不崩溃，恢复只发status且去重", async (t) => {
  const { source, work, calls, ids, storage, reload } = await setup(t, noSend);
  // 预置一个已暂停的成片任务并落盘任务号，模拟上次会话中断。
  const filmId = randomUUID();
  await work({ op: "create", id: filmId, source });
  storage.setItem(
    "orbit-film-v1:" + source,
    JSON.stringify({ id: filmId, created: Date.now() }),
  );
  calls.length = 0;
  await reload(); // 新模块实例，filmJobs 为空，走恢复路径。
  const all = texts(ids["#detail"]).join(" ");
  assert.ok(all.includes("51 秒成片"), "应渲染成片面板而非崩溃");
  assert.ok(all.includes("已暂停"), "应恢复出任务状态");
  assert.deepEqual(
    filmCalls(calls).map((c) => [c.op, c.id]),
    [["status", filmId]],
    "恢复只允许一次 status 续查，不得 create/generate/preview，也不重复",
  );
  // 再触发多次重绘（再刷新一次），恢复请求不应重复发出。
  calls.length = 0;
  await reload();
  assert.deepEqual(
    filmCalls(calls).map((c) => [c.op, c.id]),
    [["status", filmId]],
  );
});

test("生成前先落盘任务号，generate中断后刷新走status不重复付费", async (t) => {
  let sends = 0;
  const send = async () => {
    sends++;
    return { status: "queued", id: "remote-" + sends };
  };
  const { source, calls, ids, storage, fetch, reload } = await setup(t, send);
  const gen = buttons(ids["#detail"]).find((b) =>
    b.textContent.includes("生成动态成片"),
  );
  assert.ok(gen, "无任务时应提供生成入口");
  // 让 generate 请求失败，模拟中断；任务号应已落盘。
  globalThis.fetch = async (path, opts) => {
    const data = JSON.parse(opts.body);
    if (path === "/orbit-film" && data.op === "generate") {
      calls.push({ path, ...data });
      return { ok: false, text: async () => "网络中断" };
    }
    return fetch(path, opts);
  };
  await gen.onclick({ target: gen });
  globalThis.fetch = fetch;
  const saved = JSON.parse(storage.dump("orbit-film-v1:" + source));
  assert.ok(saved?.id, "generate 前任务号必须已写入 localStorage");
  assert.equal(sends, 0, "generate 未到达后端，不应有 Muse 提交");
  assert.ok(ids["#notice"].textContent.includes("网络中断"));
  // 刷新：新模块实例，filmJobs 为空，只应 status 续查同一任务。
  calls.length = 0;
  await reload();
  assert.deepEqual(
    filmCalls(calls).map((c) => [c.op, c.id]),
    [["status", saved.id]],
    "刷新只续查原任务，不重新 create/generate",
  );
  assert.equal(sends, 0, "恢复过程不得产生 Muse 付费提交");
  assert.ok(
    texts(ids["#detail"]).join(" ").includes("已暂停"),
    "中断任务恢复为暂停态",
  );
  // generate 已中断后不得再次发出 create/generate。
  assert.ok(
    !filmCalls(calls).some((c) => ["create", "generate"].includes(c.op)),
  );
});

test("status网络失败保留任务号，仅重查入口，重查成功不新建", async (t) => {
  const { source, work, calls, ids, storage, fetch, reload } = await setup(
    t,
    noSend,
  );
  const filmId = randomUUID();
  await work({ op: "create", id: filmId, source });
  const key = "orbit-film-v1:" + source;
  storage.setItem(key, JSON.stringify({ id: filmId, created: Date.now() }));
  // 恢复 status 网络失败。
  globalThis.fetch = async (path, opts) => {
    const data = JSON.parse(opts.body);
    calls.push({ path, ...data });
    if (path === "/orbit-film" && data.op === "status")
      return { ok: false, text: async () => "网络不可达" };
    return fetch(path, opts);
  };
  calls.length = 0;
  await reload();
  assert.equal(storage.dump(key) != null, true, "网络错误不得删任务号");
  let all = texts(ids["#detail"]).join(" ");
  assert.ok(all.includes("恢复失败") && all.includes("网络不可达"));
  assert.ok(
    !buttons(ids["#detail"]).some((b) => b.textContent.includes("生成动态成片")),
    "失败态禁用新建",
  );
  const retry = buttons(ids["#detail"]).find((b) =>
    b.textContent.includes("重查成片任务"),
  );
  assert.ok(retry, "应提供仅重查入口");
  // 重查仍失败：不发 create/generate。
  calls.length = 0;
  await retry.onclick({ target: retry });
  await settle();
  assert.deepEqual(
    filmCalls(calls).map((c) => [c.op, c.id]),
    [["status", filmId]],
  );
  // 网络恢复后重查成功，找回原任务。
  globalThis.fetch = fetch;
  calls.length = 0;
  await buttons(ids["#detail"])
    .find((b) => b.textContent.includes("重查成片任务"))
    .onclick({ target: retry });
  await settle();
  assert.deepEqual(
    filmCalls(calls).map((c) => [c.op, c.id]),
    [["status", filmId]],
    "重查只发 status，不新建不计费",
  );
  assert.ok(texts(ids["#detail"]).join(" ").includes("已暂停"));
});

test("损坏记录不崩溃不自动新建，确认丢弃后可恢复入口", async (t) => {
  const { source, calls, ids, storage, reload } = await setup(t, noSend);
  const key = "orbit-film-v1:" + source;
  storage.setItem(key, "{broken json");
  calls.length = 0;
  await reload();
  let all = texts(ids["#detail"]).join(" ");
  assert.ok(all.includes("记录损坏"), "损坏记录应有提示而非崩溃");
  assert.ok(
    !buttons(ids["#detail"]).some((b) => b.textContent.includes("生成动态成片")),
    "损坏记录未处理前不得新建",
  );
  assert.equal(filmCalls(calls).length, 0, "损坏记录不得发请求");
  const drop = buttons(ids["#detail"]).find((b) =>
    b.textContent.includes("丢弃损坏记录"),
  );
  assert.ok(drop);
  await drop.onclick({ target: drop });
  await settle();
  assert.equal(storage.dump(key), undefined);
  assert.ok(
    buttons(ids["#detail"]).some((b) => b.textContent.includes("生成动态成片")),
    "丢弃后恢复新建入口",
  );
  assert.equal(filmCalls(calls).length, 0, "丢弃过程不发请求");
});

test("慢响应期间连点只提交一次；create失败清记录不卡死", async (t) => {
  let sends = 0;
  const send = async (input) => {
    if (input.op === "create") {
      sends++;
      return { status: "queued", id: "remote-" + sends };
    }
    return { status: "succeeded", clip: { id: randomUUID() + ".mp4" } };
  };
  const { source, calls, ids, storage, fetch } = await setup(t, send);
  const key = "orbit-film-v1:" + source;
  const gen = () =>
    buttons(ids["#detail"]).find((b) => b.textContent.includes("生成动态成片"));
  // 第一次 create 失败：应清掉未建成的任务号，入口重新可用。
  globalThis.fetch = async (path, opts) => {
    const data = JSON.parse(opts.body);
    calls.push({ path, ...data });
    if (path === "/orbit-film" && data.op === "create")
      return { ok: false, text: async () => "创建失败" };
    return fetch(path, opts);
  };
  await gen().onclick({ target: gen() });
  await settle();
  assert.equal(storage.dump(key), undefined, "create 失败不得留下死记录");
  assert.ok(ids["#notice"].textContent.includes("创建失败"));
  const again = gen();
  assert.ok(again && !again.disabled, "create 失败后入口不得永久卡死");
  assert.equal(sends, 0);
  // create 慢响应：期间连点不得重复提交。
  let release;
  const gate = new Promise((r) => (release = r));
  globalThis.fetch = async (path, opts) => {
    const data = JSON.parse(opts.body);
    if (path === "/orbit-film" && data.op === "create") await gate;
    return fetch(path, opts);
  };
  calls.length = 0;
  const first = gen().onclick({ target: gen() });
  await wait(20);
  const during = gen();
  if (during && !during.disabled) await during.onclick({ target: during });
  const preview = buttons(ids["#detail"]).find((b) =>
    b.textContent.includes("配音预览"),
  );
  if (preview && !preview.disabled)
    await preview.onclick({ target: preview });
  release();
  await first;
  await settle();
  globalThis.fetch = fetch;
  const ops = filmCalls(calls).map((c) => c.op);
  assert.deepEqual(ops, ["create", "generate"], "连点只允许一次 create+generate");
  assert.equal(sends > 0 && sends <= 22, true);
  const savedSends = sends;
  // 恢复完成后再刷新，不得再发新建；等轮询定时器排空，避免测试后异步残留。
  calls.length = 0;
  await import("../public/science.mjs?case=" + randomUUID());
  await settle();
  assert.ok(
    !filmCalls(calls).some((c) => ["create", "generate"].includes(c.op)),
    "刷新不得重复生成",
  );
  assert.equal(sends, savedSends, "刷新不得追加 Muse 提交");
  for (let k = 0; k < 200 && sends < 22; k++) await wait(20);
  await wait(5500);
});

// ---- Muse Video 2.0 连续剧情：按段计费、模型锁、恢复不切换不重付 ----
const radios = (n) => collect(n).filter((x) => x.type === "radio");

test("新任务默认2.0：create带videoModel，计费确认按段不按镜", async (t) => {
  let sends = 0;
  const send = async () => {
    sends++;
    return { status: "queued", id: "remote-" + sends };
  };
  const { source, calls, ids, confirms, work } = await setup(t, send);
  const rs = radios(ids["#detail"]);
  assert.equal(rs.length, 2, "应有两个视频模型选项");
  assert.equal(rs[0].value, "muse-video-2.0");
  assert.equal(rs[0].checked, true, "2.0 连续剧情应为默认");
  assert.equal(rs[1].checked, false);
  const gen = buttons(ids["#detail"]).find((b) =>
    b.textContent.includes("生成动态成片"),
  );
  await gen.onclick({ target: gen });
  await settle();
  const create = filmCalls(calls).find((c) => c.op === "create");
  assert.equal(create.videoModel, "muse-video-2.0", "create 必须传 videoModel");
  assert.ok(
    confirms.some((m) => m.includes("2 个未完成剧情段")),
    "计费确认须按剧情段（上限2段），不得按22镜",
  );
  assert.ok(!confirms.some((m) => m.includes("22 个未完成镜头")));
  const all = texts(ids["#detail"]).join(" ");
  assert.ok(all.includes("剧情段") && all.includes("段"), "应展示段进度");
  assert.ok(all.includes("不可切换"), "应标注模型锁定");
  assert.ok(!radios(ids["#detail"]).length, "任务创建后不再提供模型选择");
  // 暂停执行中的任务，避免测试结束后轮询定时器触碰已还原的全局。
  await work({ op: "pause", id: create.id });
  await wait(5500);
});

test("选经典：create省略videoModel，确认按22镜，恢复后锁定不可切换", async (t) => {
  const { source, calls, ids, confirms, storage, reload } = await setup(t, noSend);
  const rs = radios(ids["#detail"]);
  rs[0].checked = false;
  rs[1].checked = true;
  const gen = buttons(ids["#detail"]).find((b) =>
    b.textContent.includes("生成动态成片"),
  );
  // generate 失败中断，只验证 create 载荷与确认文案。
  const base = globalThis.fetch;
  globalThis.fetch = async (path, opts) => {
    const data = JSON.parse(opts.body);
    if (path === "/orbit-film" && data.op === "generate") {
      calls.push({ path, ...data });
      return { ok: false, text: async () => "中断" };
    }
    return base(path, opts);
  };
  await gen.onclick({ target: gen });
  await settle();
  globalThis.fetch = base;
  const create = filmCalls(calls).find((c) => c.op === "create");
  assert.equal(create.videoModel, undefined, "经典模式 create 不得传 videoModel");
  assert.ok(confirms.some((m) => m.includes("22 个未完成镜头")));
  calls.length = 0;
  await reload(); // 恢复旧版任务
  const all = texts(ids["#detail"]).join(" ");
  assert.ok(all.includes("经典") && all.includes("不可切换"));
  assert.ok(!radios(ids["#detail"]).length, "旧任务不得出现模型切换");
  assert.deepEqual(
    filmCalls(calls).map((c) => c.op),
    ["status"],
    "恢复只续查",
  );
});

test("2.0任务刷新恢复：status带videoModel与segments，段数不当镜数", async (t) => {
  const { source, work, calls, ids, storage, reload } = await setup(t, noSend);
  const filmId = randomUUID();
  const created = await work({
    op: "create",
    id: filmId,
    source,
    videoModel: "muse-video-2.0",
  });
  assert.equal(created.videoModel, "muse-video-2.0");
  assert.ok(created.segments?.length >= 1 && created.segments.length <= 2);
  storage.setItem(
    "orbit-film-v1:" + source,
    JSON.stringify({ id: filmId, created: Date.now() }),
  );
  calls.length = 0;
  await reload();
  assert.deepEqual(
    filmCalls(calls).map((c) => [c.op, c.id]),
    [["status", filmId]],
    "恢复只发一次 status",
  );
  const all = texts(ids["#detail"]).join(" ");
  assert.ok(all.includes("Muse Video 2.0") && all.includes("不可切换"));
  assert.ok(/剧情段 0 \/ \d+ 段/.test(all), "应展示段进度");
  assert.ok(all.includes("动态 0 / 22 镜"), "镜数与段数分开显示");
  assert.ok(all.includes("末帧") || all.includes("结尾真实画面"), "应说明末帧衔接");
  assert.ok(!radios(ids["#detail"]).length, "恢复后不得切换模型");
});

test("2.0暂停继续：区分新增付费与续查，只发resume不新建", async (t) => {
  const { source, work, ids, storage, confirms, reload } = await setup(t, noSend);
  const filmId = randomUUID();
  await work({
    op: "create",
    id: filmId,
    source,
    videoModel: "muse-video-2.0",
  });
  const view = await work({ op: "status", id: filmId });
  assert.ok(view.segments.length >= 1);
  storage.setItem(
    "orbit-film-v1:" + source,
    JSON.stringify({ id: filmId, created: Date.now() }),
  );
  confirms.length = 0;
  await reload();
  const cont = buttons(ids["#detail"]).find((b) =>
    b.textContent.includes("继续生成"),
  );
  assert.ok(cont, "暂停的2.0任务应有继续入口");
  assert.ok(
    cont.textContent.includes("新增 " + view.segments.length),
    "按钮应标明新增付费段数",
  );
  // 拦截 resume，避免真实执行；只验证确认文案与载荷。
  const base = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (path, opts) => {
    const data = JSON.parse(opts.body);
    if (path === "/orbit-film" && data.op === "resume") {
      seen.push(data);
      return { ok: false, text: async () => "拦截" };
    }
    return base(path, opts);
  };
  await cont.onclick({ target: cont });
  await settle();
  globalThis.fetch = base;
  assert.ok(
    confirms.some((m) => m.includes("新增提交 " + view.segments.length + " 个剧情段")),
    "继续生成确认须按新增付费段数",
  );
  assert.equal(seen[0]?.op, "resume");
  assert.equal(seen.length, 1, "不得重复提交");
});

// 修改落盘的成片任务字段，构造中断/失败/续查等中间态。
async function patchFilm(root, filmId, patch) {
  const f = join(root, "film", filmId + ".json");
  const j = JSON.parse(await readFile(f, "utf8"));
  patch(j);
  await writeFile(f, JSON.stringify(j));
}

test("旧服务忽略videoModel：create响应无2.0字段时阻止付费并说明", async (t) => {
  const { source, calls, ids, storage, fetch } = await setup(t, noSend);
  // 模拟旧后端：create 接受请求但返回旧模式视图（无 videoModel/segments）。
  globalThis.fetch = async (path, opts) => {
    const data = JSON.parse(opts.body);
    if (path === "/orbit-film" && data.op === "create") {
      calls.push({ path, ...data });
      return {
        ok: true,
        json: async () => ({ id: data.id, source, phase: "paused", shots: [], done: 0, total: 22 }),
      };
    }
    if (path === "/orbit-film" && ["generate", "resume"].includes(data.op)) {
      calls.push({ path, ...data });
      assert.fail("旧模式下不得发出付费 generate/resume");
    }
    return fetch(path, opts);
  };
  const gen = buttons(ids["#detail"]).find((b) =>
    b.textContent.includes("生成动态成片"),
  );
  await gen.onclick({ target: gen });
  await settle();
  assert.ok(
    !filmCalls(calls).some((c) => ["generate", "resume"].includes(c.op)),
    "杜绝误发22次逐镜付费",
  );
  assert.ok(
    ids["#notice"].textContent.includes("未按 Muse Video 2.0 建段"),
    "应说明服务端返回旧模式并已停止",
  );
  const key = "orbit-film-v1:" + source;
  assert.ok(storage.dump(key), "任务号保留，走恢复续查而非静默丢弃");
});

test("create响应段规划无效（超上限/超30秒）同样阻止付费", async (t) => {
  const { source, calls, ids, fetch } = await setup(t, noSend);
  globalThis.fetch = async (path, opts) => {
    const data = JSON.parse(opts.body);
    if (path === "/orbit-film" && data.op === "create") {
      calls.push({ path, ...data });
      return {
        ok: true,
        json: async () => ({
          id: data.id, source, phase: "paused", videoModel: "muse-video-2.0",
          segments: Array.from({ length: 3 }, (_, i) => ({
            start: i * 20, end: i * 20 + 20, seconds: 20, fromShot: 1, toShot: 22, stage: "排队中",
          })),
          shots: [], done: 0, total: 22,
        }),
      };
    }
    if (path === "/orbit-film" && ["generate", "resume"].includes(data.op))
      assert.fail("段规划无效不得付费");
    return fetch(path, opts);
  };
  const gen = buttons(ids["#detail"]).find((b) =>
    b.textContent.includes("生成动态成片"),
  );
  await gen.onclick({ target: gen });
  await settle();
  assert.ok(ids["#notice"].textContent.includes("已停止付费提交"));
});

test("首段失败：不显示继续生成第二段，重建提示连带与最大付费段数", async (t) => {
  const { source, work, ids, storage, confirms, reload, root } = await setup(t, noSend);
  const filmId = randomUUID();
  const created = await work({ op: "create", id: filmId, source, videoModel: "muse-video-2.0" });
  assert.equal(created.segments.length, 2);
  await patchFilm(root, filmId, (j) => {
    j.segments[0].failed = true;
    j.segments[0].stage = "生成失败";
    j.error = "有剧情段未成功，未自动重建，请核对计费后决定";
  });
  storage.setItem("orbit-film-v1:" + source, JSON.stringify({ id: filmId, created: Date.now() }));
  await reload();
  const bs = buttons(ids["#detail"]);
  assert.ok(
    !bs.some((b) => b.textContent.includes("继续生成")),
    "首段失败时继续不会提交任何段，不得显示继续生成",
  );
  const all = texts(ids["#detail"]).join(" ");
  assert.ok(all.includes("其后剧情段不会提交"), "应说明后段被卡住");
  assert.ok(all.includes("等待前段"), "后段状态应标等待前段");
  const rebuild = bs.find((b) => b.textContent.includes("重建失败剧情段"));
  assert.ok(rebuild, "应提供重建入口");
  confirms.length = 0;
  const base = globalThis.fetch;
  globalThis.fetch = async (path, opts) => {
    const data = JSON.parse(opts.body);
    if (path === "/orbit-film" && data.op === "resume")
      return { ok: false, text: async () => "拦截" };
    return base(path, opts);
  };
  await rebuild.onclick({ target: rebuild });
  await settle();
  globalThis.fetch = base;
  const msg = confirms.find((m) => m.includes("重建")) || confirms.join(" ");
  assert.ok(msg.includes("连带提交其后 1 个未提交段"), "须说明重建连带下一段");
  assert.ok(msg.includes("最多新增 2 段计费"), "按实际最大付费段数提示");
});

test("已有remote只续查：继续按钮标免费，确认区分续查与新增", async (t) => {
  const { source, work, ids, storage, confirms, reload, root } = await setup(t, noSend);
  const filmId = randomUUID();
  await work({ op: "create", id: filmId, source, videoModel: "muse-video-2.0" });
  await patchFilm(root, filmId, (j) => {
    j.mode = "generate";
    j.segments[0].remote = "remote-x";
    j.segments[0].stage = "生成中";
  });
  storage.setItem("orbit-film-v1:" + source, JSON.stringify({ id: filmId, created: Date.now() }));
  await reload();
  const cont = buttons(ids["#detail"]).find((b) => b.textContent.includes("继续生成"));
  assert.ok(cont && cont.textContent.includes("新增 1"), "只应新增后段1次付费");
  confirms.length = 0;
  const base = globalThis.fetch;
  globalThis.fetch = async (path, opts) => {
    const data = JSON.parse(opts.body);
    if (path === "/orbit-film" && data.op === "resume")
      return { ok: false, text: async () => "拦截" };
    return base(path, opts);
  };
  await cont.onclick({ target: cont });
  await settle();
  globalThis.fetch = base;
  const msg = confirms.join(" ");
  assert.ok(msg.includes("新增提交 1 个剧情段"), "新增付费数=1");
  assert.ok(msg.includes("1 个已提交任务只续查"), "续查数须单独说明");
});

test("暂停区付费按钮不重复；免费混合暂停只留免费继续", async (t) => {
  const { source, work, ids, storage, reload, root } = await setup(t, noSend);
  const filmId = randomUUID();
  await work({ op: "create", id: filmId, source, videoModel: "muse-video-2.0" });
  storage.setItem("orbit-film-v1:" + source, JSON.stringify({ id: filmId, created: Date.now() }));
  await reload();
  let bs = buttons(ids["#detail"]);
  const paid = bs.filter(
    (b) => b.textContent.includes("继续生成") || b.textContent.includes("付费生成剩余"),
  );
  assert.equal(paid.length, 1, "generate 暂停只允许一个付费继续按钮");
  // 免费混合中断：mode=mix 暂停。
  await patchFilm(root, filmId, (j) => { j.mode = "mix"; j.phase = "paused"; });
  await reload();
  bs = buttons(ids["#detail"]);
  assert.ok(bs.some((b) => b.textContent.includes("继续合成（免费）")));
  assert.ok(
    !bs.some((b) => b.textContent.includes("继续生成") || b.textContent.includes("付费生成剩余")),
    "免费混合暂停不得出现付费继续按钮",
  );
});

test("2.0两段全部成功：末帧衔接、22镜切分、免费合成入库", async (t) => {
  let sends = 0;
  const send = async (input) => {
    sends++;
    assert.equal(input.videoModel, "muse-video-2.0");
    assert.equal(input.scene, true);
    return { status: "succeeded", id: "remote-" + sends, clip: { id: randomUUID() + ".mp4" } };
  };
  const { source, work, ids, storage, reload } = await setup(t, send);
  const filmId = randomUUID();
  const created = await work({ op: "create", id: filmId, source, videoModel: "muse-video-2.0" });
  assert.equal(created.segments.length, 2);
  await work({ op: "generate", id: filmId });
  let view;
  for (let k = 0; k < 200; k++) {
    view = await work({ op: "status", id: filmId });
    if (["done", "paused"].includes(view.phase)) break;
    await wait(20);
  }
  assert.equal(sends, 2, "两段各提交一次，不得按22镜发请求");
  assert.equal(view.phase, "done");
  assert.ok(view.segments.every((g) => g.clip), "两段都必须成功，不允许只过第一段");
  assert.equal(view.done, 22, "段素材须切分覆盖全部22镜");
  assert.ok(view.output?.id, "全段成功应产出成片");
  storage.setItem("orbit-film-v1:" + source, JSON.stringify({ id: filmId, created: Date.now() }));
  await reload();
  const all = texts(ids["#detail"]).join(" ");
  assert.ok(all.includes("剧情段 2 / 2 段"), "UI须显示两段全部完成");
  assert.ok(all.includes("动态 22 / 22 镜"));
  assert.ok(!buttons(ids["#detail"]).some((b) => b.textContent.includes("付费生成剩余")));
});