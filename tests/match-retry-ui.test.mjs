import { test } from "node:test";
import assert from "node:assert/strict";
import { matchUI } from "../public/match.mjs";

const ID = "01234567-89ab-cdef-0123-456789abcdef";

function makeJob({ count = 8, done = 0, failed = 0, state = "partial" } = {}) {
  return {
    id: ID,
    name: "样例.mp4",
    state,
    duration: 12,
    video: "v0",
    photos: [],
    model: "m",
    ratio: 1,
    sound: "source",
    cast: "auto",
    shots: Array.from({ length: count }, (_, i) => ({
      from: i * 30,
      frames: 30,
      stage: "",
      progress: 0,
      anchor: "a" + i,
      clip: i < done ? { id: "c" + i } : undefined,
      failed: i >= done && i < done + failed,
    })),
  };
}

function makeEl() {
  return {
    innerHTML: "",
    textContent: "",
    scrollLeft: 0,
    scrollTop: 0,
    scrollWidth: 0,
    clientWidth: 0,
    clientHeight: 0,
    offsetLeft: 0,
    offsetTop: 0,
    offsetWidth: 0,
    offsetHeight: 0,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
  };
}

function setup(job, answers, gate) {
  const names = [
    "document",
    "localStorage",
    "location",
    "history",
    "window",
    "confirm",
    "setInterval",
    "setTimeout",
    "clearTimeout",
  ];
  const saved = Object.fromEntries(names.map((k) => [k, globalThis[k]]));
  const els = new Map();
  const get = (s) => {
    if (!els.has(s)) els.set(s, makeEl());
    return els.get(s);
  };
  const store = new Map();
  globalThis.document = { querySelector: get };
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  };
  globalThis.location = { hash: "#match=" + ID };
  globalThis.history = { replaceState() {} };
  globalThis.window = { addEventListener() {} };
  const confirms = [];
  globalThis.confirm = (msg) => {
    confirms.push(msg);
    return answers.length ? answers.shift() : true;
  };
  globalThis.setInterval = () => 0;
  globalThis.setTimeout = () => 0;
  globalThis.clearTimeout = () => {};
  const requests = [];
  const post = async (url, body) => {
    requests.push(JSON.parse(body));
    if (gate) await gate;
    return job;
  };
  const base = get("#match");
  base.querySelector = get;
  matchUI({ post, page() {}, esc: (v) => String(v) });
  return {
    confirms,
    requests,
    els,
    flush: () => new Promise((r) => setImmediate(r)),
    click: (op) =>
      base.onclick({
        target: {
          closest: (sel) =>
            sel === "[data-op]" ? { dataset: { op } } : null,
        },
      }),
    restore: () => {
      for (const k of names) globalThis[k] = saved[k];
    },
  };
}

test("retry 确认文案明确失败数、其余待生成数、不重发成功镜头、每组向上取整至少5秒与重新计费", async () => {
  const t = setup(makeJob({ done: 3, failed: 2 }), [true]);
  try {
    await t.flush();
    assert.deepEqual(
      t.requests.map((r) => r.op),
      ["status"],
    );
    assert.match(t.els.get("#matchTop").innerHTML, /data-op="retry"/);
    t.click("retry");
    await t.flush();
    assert.equal(t.confirms.length, 1);
    const msg = t.confirms[0];
    assert.match(msg, /全片 8 镜/);
    assert.match(msg, /失败 2 镜/);
    assert.match(msg, /其余待生成 3 镜/);
    assert.match(msg, /不会重发已成功镜头/);
    assert.match(msg, /每组时长向上取整/);
    assert.match(msg, /至少 5 秒/);
    assert.match(msg, /重新计费/);
    assert.deepEqual(
      t.requests.map((r) => r.op),
      ["status", "retry"],
    );
  } finally {
    t.restore();
  }
});

test("retry 确认取消后不提交 retry 请求", async () => {
  const t = setup(makeJob({ done: 3, failed: 2 }), [false]);
  try {
    await t.flush();
    t.click("retry");
    await t.flush();
    assert.equal(t.confirms.length, 1);
    assert.deepEqual(
      t.requests.map((r) => r.op),
      ["status"],
    );
  } finally {
    t.restore();
  }
});

test("同步进行中点击 retry 被 busy 拦截，不弹确认不提交", async () => {
  let release;
  const gate = new Promise((r) => (release = r));
  const t = setup(makeJob({ done: 3, failed: 2 }), [true], gate);
  try {
    t.click("retry");
    assert.equal(t.confirms.length, 0);
    assert.deepEqual(
      t.requests.map((r) => r.op),
      ["status"],
    );
    release();
    await t.flush();
    t.click("retry");
    await t.flush();
    assert.equal(t.confirms.length, 1);
    assert.deepEqual(
      t.requests.map((r) => r.op),
      ["status", "retry"],
    );
  } finally {
    release();
    t.restore();
  }
});

test("已成功镜头即使带 failed 也不重试", async () => {
  const job = makeJob({ done: 7 });
  job.shots[0].failed = true;
  const t = setup(job, []);
  try {
    await t.flush();
    assert.doesNotMatch(t.els.get("#matchTop").innerHTML, /data-op="retry"/);
  } finally { t.restore(); }
});

test("手动拆分展示新增请求数和总秒数", async () => {
  const job = makeJob({ failed: 1 });
  job.retryPlan = { revision: "v1", cuts: [2], failed: 4, seconds: [12, 8] };
  const t = setup(job, [true]);
  try {
    await t.flush();
    assert.match(t.els.get("#matchTop").innerHTML, /data-op="splitRetry"/);
    t.click("splitRetry");
    await t.flush();
    assert.match(t.confirms[0], /新增 3 个请求，共申请 20 秒/);
    assert.deepEqual(t.requests[1], { op: "retry", id: ID, revision: "v1", splitFailed: true });
  } finally { t.restore(); }
});

test("无失败镜头走 generate，原确认文案不变", async () => {
  const t = setup(makeJob({ done: 3, failed: 0, state: "ready" }), [true]);
  try {
    await t.flush();
    const html = t.els.get("#matchTop").innerHTML;
    assert.match(html, /data-op="generate"/);
    assert.doesNotMatch(html, /data-op="retry"/);
    t.click("generate");
    await t.flush();
    assert.equal(t.confirms.length, 1);
    const msg = t.confirms[0];
    assert.match(msg, /Muse Video 2\.0/);
    assert.match(msg, /每段申请 5–30 秒/);
    assert.doesNotMatch(msg, /不会重发已成功镜头/);
    assert.deepEqual(
      t.requests.map((r) => r.op),
      ["status", "generate"],
    );
  } finally {
    t.restore();
  }
});
test("仅完整有效的请求时长展示汇总", async () => {
  for (const requestSeconds of [[5, 12], [5, null], [5]]) {
    const t = setup({ ...makeJob(), segmentStarts: [0,1], requestSeconds, requests: 2 }, []);
    try {
      await t.flush();
      const html = t.els.get("#mvAssets").innerHTML;
      if (requestSeconds[1]) {
        assert.match(html, /共 17 秒/);
        assert.match(html, /合并 2 段 → 预计 2 次 Muse 请求/);
      }
      else assert.doesNotMatch(html, /申请时长/);
    } finally { t.restore(); }
  }
});

test("快切视频确认显示合并后的真实请求数和时长，取消不生成", async () => {
  const job = makeJob({ state: "ready" });
  job.cutReview = { done:true, starts:Array(41).fill(0), points:[1.2, 2.3] };
  job.requests = 2;
  job.requestSeconds = [5, 10];
  const t = setup(job, [false]);
  try {
    await t.flush();
    assert.match(t.els.get("#mvAssets").innerHTML, /41 个候选镜头 → 8 镜/);
    t.click("generate");
    await t.flush();
    assert.match(t.confirms[0], /2 次 Muse 请求，共申请 15 秒/);
    assert.deepEqual(t.requests.map(r=>r.op),["status"]);
  } finally {
    t.restore();
  }
});
