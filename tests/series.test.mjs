import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, writeFile, mkdir, rm } from "node:fs/promises";
import { series, estimateSeries, opening } from "../series.mjs";
import { schedule } from "../public/jobs.mjs";

test("5 条片 × 10 个商品 × 3 个版本只分析 5 次、换品 50 组", () => {
  const refs = Array.from({ length: 5 }, () => ({ frames: Array(14).fill(1) }));
  const tasks = schedule(refs, Array(10), 3);
  assert.equal(tasks.length, 150);
  assert.deepEqual(estimateSeries({ refs, tasks, pairs: {} }), {
    analysis: 5,
    edits: 200,
  });
  assert.equal(opening({ facts: "圆领", title: "T 恤" }, 1), "圆领");
});
test("批次从样片到审批，恢复后只复用同一组合的换品图，全程无视频模型请求", async () => {
  const tmp = await mkdtemp(join(tmpdir(), "series-test-")),
    cwd = process.cwd(),
    old = global.fetch;
  try {
    process.chdir(tmp);
    await mkdir(".data");
    await writeFile(".env", "OPENAI_API_KEY=mock\nSHIMU_MODEL=gpt-test\n");
    const refs = [1, 2].map((i) => ({
      id: randomUUID() + ".mp4",
      name: "ref" + i,
    }));
    const products = [
      { id: randomUUID() + ".png", title: "钥匙包", facts: "内置独立钥匙袋" },
      { id: randomUUID() + ".png", title: "通勤耳机", facts: "奶油白配色" },
    ];
    const media = (x) => ".data/" + x;
    for (const f of [...refs, ...products]) await writeFile(media(f.id), f.id);
    let plans = 0,
      edits = 0,
      scans = 0;
    const bodies = [],
      editPrompts = [];
    global.fetch = async (url, opts) => {
      if (url.endsWith("/responses")) {
        plans++;
        const body = JSON.parse(opts.body);
        bodies.push(body);
        assert.equal(
          body.input[0].content.filter((x) => x.type === "input_image").length,
          1,
        );
        const plan = {
          summary: "商品被质疑后反转",
          shots: [
            {
              title: "近景",
              source: "前移",
              index: 1,
              action: "推近{商品}，特写{证据}",
              product: 1,
              line: "这{商品}行吗？看{证据}。",
            },
          ],
        };
        return Response.json({
          status: "completed",
          output: [
            { content: [{ type: "output_text", text: JSON.stringify(plan) }] },
          ],
        });
      }
      assert.ok(url.endsWith("/images/edits"));
      edits++;
      editPrompts.push(opts.body.get("prompt"));
      return Response.json({
        data: [{ b64_json: Buffer.from("image").toString("base64") }],
      });
    };
    const h = {
      media,
      input: (p) => ["-i", p],
      probe: async () => ({ format: { duration: 2 } }),
      run: async (bin, args) => {
        if (bin === "ffprobe")
          return JSON.stringify({
            streams: [{ width: 720, height: 1080, duration: 2, nb_frames: 60 }],
          });
        if (args.at(-1) === "-") {
          scans++;
          return "";
        }
        await writeFile(args.at(-1).replace("%d", 1), "fixture");
        return "";
      },
    };
    const create = {
      op: "create",
      refs,
      products,
      model: "gpt-test",
      count: 3,
    };
    let b = await series(create, h);
    const step = async (op, extra = {}) => {
      const data = { op, id: b.id, version: b.version, ...extra };
      b = await series(data, h);
      for (let i = 0; b.state === "running" && i < 200; i++) {
        await new Promise((r) => setTimeout(r, 10));
        b = await series({ op: "status", id: b.id }, h);
      }
      assert.ok(
        !b.tasks.some((t) => t.error),
        JSON.stringify(b.tasks.map((t) => t.error)),
      );
    };
    await step("sample");
    assert.equal(b.tasks.filter((t) => t.output).length, 1);
    assert.equal(edits, 1);
    // Batch template now carries a story arc and placeholder lines, not empty lines.
    assert.match(bodies[0].instructions, /反转/);
    assert.match(bodies[0].instructions, /占位台词/);
    assert.doesNotMatch(bodies[0].instructions, /line空字符串/);
    // Each product's own facts reach the actual image-edit request body.
    assert.match(editPrompts[0], /推近钥匙包，特写内置独立钥匙袋/);
    assert.doesNotMatch(editPrompts[0], /奶油白|\{证据\}|\{商品\}/);
    await assert.rejects(step("remaining"), /通过首条/);
    await step("review", { value: "pass", index: 0 });
    await step("remaining");
    assert.equal(b.tasks.filter((t) => t.output).length, 12);
    // Second product binds its own facts; no cross-contamination in requests.
    const second = editPrompts.find((p) => p.includes("推近通勤耳机"));
    assert.ok(second.includes("特写奶油白配色"));
    assert.doesNotMatch(second, /钥匙袋/);
    const first = editPrompts.find((p) => p.includes("推近钥匙包"));
    assert.doesNotMatch(first, /奶油白/);
    assert.deepEqual([plans, edits, scans], [2, 4, 2]);
    assert.equal(new Set(Object.values(b.pairs).flat()).size, 4);
    await step("review", { value: "reject", index: 1 });
    assert.equal(
      (await series({ op: "status", id: b.id }, h)).tasks[1].review,
      "reject",
    );
    const oldVideo = b.tasks[4].output;
    await step("caption", { index: 4, text: "看袖口" });
    assert.notEqual(oldVideo, b.tasks[4].output);
    assert.equal(b.tasks[4].review, "unseen");
    assert.deepEqual([plans, edits], [2, 4]);
    assert.equal(
      opening({ title: "奶油白短袖 · 镜面穿搭" }, 2),
      "奶油白短袖，你会选吗？",
    );
    const duplicate = await series(create, h);
    assert.equal(duplicate.estimate.analysis, 0);
    assert.equal(scans, 2);
    assert.equal(duplicate.estimate.edits, 4);
    await assert.rejects(
      series({ ...create, products: [products[0], products[0]] }, h),
      /重复上传/,
    );
  } finally {
    global.fetch = old;
    process.chdir(cwd);
    await rm(tmp, { recursive: true, force: true });
  }
});
