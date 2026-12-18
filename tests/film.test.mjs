import test from "node:test";
import assert from "node:assert/strict";
import { audioPlan, validateFilm, film } from "../film.mjs";
import { timing, cast } from "../public/alien.mjs";
import { cafe } from "../public/cafe.mjs";
import { makePayload } from "../muse.mjs";
const input = () => ({
  product: cafe.spec.claims,
  shots: cafe.scripts[0].shots.map((x, i) => ({
    ...x,
    seconds: timing[i],
    image: "00000000-0000-0000-0000-000000000000.jpg",
    overlay: "data:image/png;base64,YQ==",
  })),
});
test("导演稿必须有八镜、30秒与固定双人对白", () => {
  validateFilm(input());
  assert.equal(
    timing.reduce((a, b) => a + b),
    30,
  );
  assert.equal(cast.filter((t) => t === "咕探").length, 4);
  for (const change of [
    (x) => x.shots.pop(),
    (x) => x.shots[6].seconds++,
    (x) => (x.shots[2].line = " "),
    (x) => (x.shots[5].image = "../x.jpg"),
    (x) => (x.shots[1].overlay = "data:text/html;bad"),
  ]) {
    const j = input();
    change(j);
    assert.throws(() => validateFilm(j));
  }
});
test("配音预留提示音和句尾空隙，过长不硬切", () => {
  for (const seconds of timing) {
    for (const pitch of [0, 490, 980]) {
      const { delay, speed } = audioPlan(seconds, seconds, pitch);
      assert.ok(delay + seconds / speed <= seconds - 0.159);
      assert.ok(delay >= (pitch ? 0.4 : 0.1));
    }
  }
  assert.throws(() => audioPlan(10, 3, 0));
  assert.throws(() => audioPlan(Number.NaN, 3, 0));
});
test("分镜参考用固定首帧，旧商品入口继续使用原提示", () => {
  const s = { action: "看向屏幕", brief: "剧本", seconds: 3 };
  assert.match(
    makePayload({ ...s, scene: true }, "img").prompt,
    /严格用附图作第一帧/,
  );
  assert.match(makePayload(s, "img").prompt, /商品外观/);
});
test("拒绝非法或缺失的任务，禁止查询时启动付费制作", async () => {
  await assert.rejects(film({ id: "../", op: "start" }, {}), /无效/);
  await assert.rejects(
    film({ id: crypto.randomUUID(), op: "status" }, {}),
    /未找到/,
  );
});

test("原任务参考图预览完全不走 Muse，重启后可恢复结果且不把参考图计为成功", async () => {
  const { writeFile, rm, mkdir } = await import("node:fs/promises");
  const id = crypto.randomUUID(),
    file = ".data/film-" + id + ".json";
  const shots = input().shots.map((s, i) => ({
    ...s,
    voice: "cached.wav",
    clip: i < 3 ? "done.mp4" : null,
    failed: i === 3,
  }));
  const j = { id, shots, status: "暂停" };
  let renders = 0;
  try {
    await mkdir(".data", { recursive: true });
    await writeFile(file, JSON.stringify(j));
    const h = {
      render: async (items, exact) => {
        renders++;
        assert.ok(exact);
        assert.deepEqual(
          items.map((x) => x.clip),
          shots.map((x) => x.clip || x.image),
        );
        return { id: "preview.mp4" };
      },
    };
    await film({ id, op: "preview" }, h);
    let status;
    for (let i = 0; i < 100; i++) {
      await new Promise((r) => setTimeout(r, 15));
      status = await film({ id, op: "status" }, h);
      if (status.status === "预览就绪") break;
    }
    assert.equal(status.status, "预览就绪");
    assert.equal(status.preview, "preview.mp4");
    assert.equal(status.output, undefined);
    assert.equal(status.shots.filter((s) => s.clip).length, 3);
    await new Promise((r) => setTimeout(r, 25));
    await film({ id, op: "preview" }, h);
    assert.equal(renders, 1);
    await assert.rejects(film({ id, op: "retry" }, h), /确认/);
  } finally {
    await rm(file, { force: true });
  }
});
test("本机重排字幕只更新合成文件，保持原镜头和语音", async () => {
  const { writeFile, rm, mkdir } = await import("node:fs/promises");
  const id = crypto.randomUUID(),
    file = ".data/film-" + id + ".json",
    shots = input().shots.map((s) => ({
      ...s,
      voice: "cached.wav",
      clip: "done.mp4",
    }));
  await mkdir(".data", { recursive: true });
  try {
    await writeFile(
      file,
      JSON.stringify({
        id,
        product: "耳机",
        shots,
        output: "old.mp4",
        status: "已完成",
      }),
    );
    const overlays = shots.map(() => "data:image/png;base64,eA==");
    const data = await film(
      { op: "recaption", id, overlays },
      {
        render: async (items, exact) => {
          assert.ok(exact);
          assert.ok(
            items.every(
              (x) =>
                x.clip === "done.mp4" &&
                x.voice === "cached.wav" &&
                x.overlay === overlays[0],
            ),
          );
          return { id: "new.mp4" };
        },
      },
    );
    assert.equal(data.output, "new.mp4");
  } finally {
    await rm(file, { force: true });
  }
});
test("岚博士成片按女声标记配音，旧任务无host仍走默认男声路径", async () => {
  const { presenter } = await import("../public/alien.mjs");
  assert.equal(presenter("lan").gender, "女声");
  assert.equal(presenter("cafe").gender, undefined);
  const { writeFile, rm, mkdir } = await import("node:fs/promises");
  const id = crypto.randomUUID(),
    file = ".data/film-" + id + ".json";
  const shots = input().shots.map((s) => ({
    ...s,
    voice: "cached.wav",
    clip: "done.mp4",
  }));
  await mkdir(".data", { recursive: true });
  try {
    await writeFile(
      file,
      JSON.stringify({ id, product: "耳机", host: "lan", shots, output: "old.mp4", status: "已完成" }),
    );
    const j = await film({ id, op: "status" }, {});
    assert.equal(j.host, "lan");
    // 旧任务缺 host：不迁移到岚博士，保持旧咕探口径
    const legacyId = crypto.randomUUID();
    await writeFile(
      ".data/film-" + legacyId + ".json",
      JSON.stringify({ id: legacyId, product: "耳机", shots, status: "暂停" }),
    );
    try {
      const legacy = await film({ id: legacyId, op: "status" }, {});
      assert.equal(legacy.host, "cafe");
    } finally {
      await rm(".data/film-" + legacyId + ".json", { force: true });
    }
  } finally {
    await rm(file, { force: true });
  }
});
