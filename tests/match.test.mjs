import test from "node:test";
import assert from "node:assert/strict";
import { timeline, pool, tempo } from "../match.mjs";
test("保留快切、抑制单次闪动并按原片累计帧定位", () => {
  const s = timeline(
    15.7,
    [
      4.1, 4.1333, 4.7333, 5.3667, 6.6333, 7.2667, 7.9, 9.2, 9.8333, 10.4333,
      11.7333, 12.3667, 13, 13.6667, 15.65,
    ],
  );
  assert.equal(s.length, 14);
  assert.deepEqual(
    s.map((t) => t.keys[0]),
    [1, 124, 143, 162, 200, 219, 238, 277, 296, 314, 353, 372, 391, 411],
  );
  assert.equal(
    s.reduce((a, b) => a + b.frames, 0),
    471,
  );
  for (const t of s)
    assert.ok(t.keys.every((x) => x >= t.from && x < t.from + t.frames));
});
test("超长片拦截，快切片保留候选镜头，长镜头按帧分段", () => {
  assert.throws(() => timeline(61, []));
  assert.equal(
    timeline(
      21,
      Array.from({ length: 30 }, (_, i) => i * 0.6),
    ).length, 30,
  );
  assert.deepEqual(
    timeline(10, []).map((s) => s.frames),
    [150, 150],
  );
  assert.equal(tempo(8), "atempo=2,atempo=2,atempo=2.0000000");
});
test("并发最多三路，暂停不丢在途结果", async () => {
  const seen = [];
  let active = 0,
    max = 0,
    pause = false;
  await pool(
    [1, 2, 3, 4, 5],
    3,
    async (n) => {
      active++;
      max = Math.max(max, active);
      await new Promise((r) => setTimeout(r, 10));
      pause = true;
      seen.push(n);
      active--;
    },
    () => pause,
  );
  assert.equal(max, 3);
  assert.deepEqual(seen, [1, 2, 3]);
  assert.equal(active, 0);
});
test("异常时等待已发任务退出，禁止启动新任务", async () => {
  const seen = [];
  await assert.rejects(
    pool([1, 2, 3], 2, async (n) => {
      if (n === 1) throw Error("stop");
      await new Promise((r) => setTimeout(r, 5));
      seen.push(n);
    }),
    /stop/,
  );
  assert.deepEqual(seen, [2]);
});
