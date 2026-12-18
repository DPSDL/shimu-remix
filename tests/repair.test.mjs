import test from "node:test";
import assert from "node:assert/strict";
import { repairShots, bounds } from "../repair.mjs";
const job = () => ({
  shots: Array.from({ length: 11 }, (_, i) => ({ anchor: "old-" + (i + 1) })),
  review: {
    warnings: [5, 9, 11, 5].map((index) => ({ index, reason: "差异" + index })),
    dynamic: false,
  },
  preview: { id: "old" },
});
const save = async () => {};
test("只修复被标记的镜头，复审通过后才替换，第二轮仅处理未通过的镜头", async () => {
  const j = job(),
    calls = [];
  const before = structuredClone(j.shots);
  let count = 0;
  await repairShots(j, {}, save, {
    edit: async (j, i) => {
      calls.push(i);
      return "new-" + i;
    },
    check: async (trial, dynamic, frame, focus) => {
      assert.equal(dynamic, false);
      assert.equal(j.shots[10].anchor, "old-11");
      assert.equal(trial.shots[10].anchor, "new-11");
      assert.deepEqual(
        focus.map((x) => x.index),
        count ? [11] : [5, 9, 11],
      );
      return count++ ? [] : [{ index: 11, reason: "倒影仍是旧商品" }];
    },
  });
  assert.deepEqual(calls, [5, 9, 11, 11]);
  assert.deepEqual(j.review.warnings, []);
  assert.equal(j.preview, undefined);
  for (const [i, s] of before.entries())
    if (!calls.includes(i + 1)) assert.deepEqual(j.shots[i], s);
  assert.equal(j.repairs.filter((a) => a.status === "passed").length, 3);
});
test("复审异常从候选继续，已发出的请求不重发", async () => {
  const j = job();
  let calls = 0;
  const edit = async () => String(++calls);
  await assert.rejects(
    repairShots(j, {}, save, {
      edit,
      check: async () => [{ index: 1, reason: "越界" }],
    }),
  );
  assert.deepEqual(j.shots, job().shots);
  await repairShots(j, {}, save, { edit, check: async () => [] });
  assert.equal(calls, 3);
  assert.deepEqual(j.review.warnings, []);
});
test("失败上限跨任务恢复保留，不自动放行或覆盖原图", async () => {
  const j = job();
  let calls = 0;
  const deps = {
    edit: async () => String(++calls),
    check: async (j, d, h, focus) => focus,
  };
  await repairShots(j, {}, save, deps);
  await repairShots(j, {}, save, deps);
  assert.equal(calls, 6);
  assert.equal(j.review.warnings.length, 3);
  assert.deepEqual(j.shots, job().shots);
});
test("暂停后不继续提交，恢复不会重复生成候选", async () => {
  const j = job();
  let calls = 0;
  const edit = async () => {
    if (!calls) j.pause = true;
    return String(++calls);
  };
  await repairShots(j, {}, save, { edit, check: async () => [] });
  assert.equal(calls, 1);
  j.pause = false;
  await repairShots(j, {}, save, { edit, check: async () => [] });
  assert.equal(calls, 3);
});
test("不改已交付的视频，动态复查不重复发起视频请求", async () => {
  const j = job();
  j.shots[0].remote = "abc";
  await assert.rejects(repairShots(j, {}, save), /已有视频/);
  j.review.dynamic = true;
  await repairShots(j, {}, save, {
    edit: async () => assert.fail(),
    check: async (j, d) => {
      assert.equal(d, true);
      return [];
    },
  });
  assert.equal(j.shots[0].remote, "abc");
  assert.deepEqual(j.review.warnings, []);
});
test("画中画区域限制在画面内，像素取偶数", () => {
  assert.deepEqual(
    bounds({ left: 30, top: 210, right: 560, bottom: 735 }, 432, 768),
    { x: 12, y: 162, width: 230, height: 402 },
  );
  assert.throws(() =>
    bounds({ left: -1, top: 0, right: 1200, bottom: 800 }, 432, 768),
  );
});
test("部署后只取回已提交任务，不创建同组或下一组视频", async () => {
  const { animate } = await import("../match.mjs");
  const j = {
    shots: [0, 1, 2].map((i) => ({
      anchor: "a" + i,
      token: String(i),
      frames: 120,
    })),
    brief: "商品",
    ratio: 0.6,
    plan: { shots: [0, 1, 2].map(() => ({ action: "抬手", line: "你好" })) },
  };
  j.shots[0].remote = "remote";
  const calls = [];
  await animate(
    j,
    {},
    async (task) => {
      calls.push([task.op, task.token]);
      return { status: "succeeded", clip: { id: "saved", duration: 5 } };
    },
    save,
    true,
  );
  assert.deepEqual(calls, [["poll", "0"]]);
  assert.equal(j.shots[0].clip.id, "saved");
  assert.equal(j.shots[1].clip, undefined);
});
test("连续长段动态复审抽查镜内四分点，镜号偏移保留", async (t) => {
  const { checkContinuity } = await import("../ai.mjs");
  const { mkdtemp, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const cwd = process.cwd(),
    old = global.fetch;
  const dir = await mkdtemp(tmpdir() + "/shimu-qa-");
  t.after(async () => {
    process.chdir(cwd);
    global.fetch = old;
    await rm(dir, { recursive: true, force: true });
  });
  process.chdir(dir);
  await writeFile(".env", "OPENAI_API_KEY=test\nSHIMU_MODEL=gpt-test\n");
  global.fetch = async (url, o) => {
    const b = JSON.parse(o.body);
    assert.match(b.instructions, /实际视频使用连续长段/);
    assert.doesNotMatch(b.input[0].content.at(-1).text, /检查原片画中画版式/);
    return Response.json({
      status: "completed",
      output: [{ content: [{ type: "output_text", text: '{"warnings":[]}' }] }],
    });
  };
  const frames = [];
  const j = {
    model: "gpt-test",
    intent: { lead: 0, products: [], style: "story" },
    photos: [],
    shots: [
      {
        frames: 120,
        anchor: "a",
        clip: {
          id: "v",
          offset: 120,
          groupFrames: 300,
          duration: 10,
          realtime: true,
        },
      },
    ],
  };
  await checkContinuity(
    j,
    true,
    async (id, t) => {
      if (id === "v") frames.push(t);
      return "image";
    },
    [{ index: 1, reason: "核对动作" }],
  );
  assert.equal(frames.length, 5);
  assert.equal(frames[0], 4);
  assert.ok(frames[2] > 5.9 && frames[2] < 6);
  assert.ok(frames.at(-1) < 8);
});
test("自动导演审片：同次请求带目标物/动作/兼容性声明，独立看图不盲信yes", async (t) => {
  const { checkContinuity } = await import("../ai.mjs");
  const { mkdtemp, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const cwd = process.cwd(),
    old = global.fetch;
  const dir = await mkdtemp(tmpdir() + "/shimu-qa-auto-");
  t.after(async () => {
    process.chdir(cwd);
    global.fetch = old;
    await rm(dir, { recursive: true, force: true });
  });
  process.chdir(dir);
  await writeFile(".env", "OPENAI_API_KEY=test\nSHIMU_MODEL=gpt-test\n");
  let bodies = [];
  global.fetch = async (url, o) => {
    bodies.push(JSON.parse(o.body));
    return Response.json({
      status: "completed",
      output: [{ content: [{ type: "output_text", text: '{"warnings":[]}' }] }],
    });
  };
  const frame = async () => "image";
  const shot = { frames: 60, anchor: "a", strip: "s", flow: { scene: 1, link: "scene", cast: "老板", setting: "办公室", start: "手持", end: "递出" } };
  const plan = { shots: [
    { action: "拧开矿泉水瓶开始拉花", line: "喝矿泉水吧",
      swap: { from: "咖啡杯", to: "矿泉水", crossCategory: true },
      compat: { status: "yes", basis: "瓶装水可手持" } },
    { action: "镜头缓推窗外", line: "忙碌的一天",
      swap: { from: "", to: "", crossCategory: false },
      compat: { status: "unknown", basis: "" } },
  ] };
  const j = {
    model: "gpt-test", cast: "auto", photos: [], plan,
    intent: { lead: 0, products: [1], style: "precise" },
    shots: [{ ...shot }, { ...shot }],
  };
  const warnings = await checkContinuity(j, false, frame);
  assert.deepEqual(warnings, []);
  // 单批一次请求即携带全部证据，无额外调用
  assert.equal(bodies.length, 1);
  const texts = bodies[0].input[0].content.filter((c) => c.type === "input_text").map((c) => c.text);
  const shot1 = JSON.parse(texts.find((x) => x.includes('"镜号":1')));
  assert.equal(shot1.目标物, "矿泉水");
  assert.equal(shot1.改编动作, "拧开矿泉水瓶开始拉花");
  assert.match(shot1.动作兼容性, /导演声称可行/);
  assert.ok(!("line" in shot1) && !texts.some((x) => x.includes("喝矿泉水吧")));
  const shot2 = JSON.parse(texts.find((x) => x.includes('"镜号":2')));
  assert.equal(shot2.动作兼容性, "待核验");
  assert.match(bodies[0].instructions, /即使标注可行.*独立看图/);
  assert.match(bodies[0].instructions, /台词与字幕不作为画面证据/);
  assert.match(bodies[0].instructions, /原物与目标物同框残留/);
  assert.match(bodies[0].instructions, /手与目标物实际接触/);
  assert.match(bodies[0].instructions, /空镜或商品未出镜本身不是错误/);
  assert.match(bodies[0].instructions, /不要因证据不足要求重做/);
  // 老记录无 compat：标记待核验，不报错不新增请求
  delete plan.shots[0].compat;
  await checkContinuity(j, false, frame);
  assert.equal(bodies.length, 2);
  const legacy = JSON.parse(bodies[1].input[0].content.filter((c) => c.type === "input_text").map((c) => c.text).find((x) => x.includes('"镜号":1')));
  assert.equal(legacy.动作兼容性, "待核验");
  // 非自动路径：不注入声明与额外指令，payload保持原样
  const plain = { model: "gpt-test", cast: "original", photos: [], plan, shots: [{ ...shot }] };
  await checkContinuity(plain, false, frame);
  const plainTexts = bodies[2].input[0].content.filter((c) => c.type === "input_text").map((c) => c.text);
  assert.ok(!plainTexts.some((x) => x.includes("目标物")));
  assert.doesNotMatch(bodies[2].instructions, /导演声称|独立看图/);
});
test("证据不足不重绘：unverified只保留待人工，confirmed仍按原流程修复", async () => {
  const j = job();
  j.review.warnings = [
    { index: 5, reason: "画面模糊需人工确认", kind: "unverified" },
    { index: 9, reason: "商品仍是旧包装", kind: "confirmed" },
    { index: 11, reason: "看不清商品标识", kind: "unverified" },
  ];
  const calls = [],
    focuses = [];
  await repairShots(j, {}, save, {
    edit: async (j, i) => {
      calls.push(i);
      return "new-" + i;
    },
    check: async (trial, dynamic, frame, focus) => {
      focuses.push(focus.map((x) => x.index));
      return [];
    },
  });
  assert.deepEqual(calls, [9]);
  assert.deepEqual(focuses, [[9]]);
  assert.deepEqual(j.review.warnings, [
    { index: 5, reason: "画面模糊需人工确认", kind: "unverified" },
    { index: 11, reason: "看不清商品标识", kind: "unverified" },
  ]);
  assert.equal(j.shots[8].anchor, "new-9");
  assert.equal(j.shots[4].anchor, "old-5");
  assert.equal(j.repairs.filter((a) => a.index !== 9).length, 0);
});
test("全部证据不足：零编辑零模型请求，疑点原样保留，人工复查后可清除", async () => {
  const j = job();
  const unclear = [
    { index: 5, reason: "遮挡看不清", kind: "unverified" },
    { index: 9, reason: "画面模糊需人工确认", kind: "unverified" },
  ];
  j.review.warnings = structuredClone(unclear);
  const deps = { edit: async () => assert.fail("不得重绘"), check: async () => assert.fail("不得发请求") };
  await repairShots(j, {}, save, deps);
  await repairShots(j, {}, save, deps);
  assert.deepEqual(j.review.warnings, unclear);
  assert.deepEqual(j.shots, job().shots);
  assert.equal(j.repairs.length, 0);
  // 人工发起复查（无候选路径）才允许单次核对清除误报
  j.review.warnings = [...unclear, { index: 11, reason: "老差异" }];
  j.repairs = [{ index: 11, status: "passed" }];
  await repairShots(j, {}, save, {
    edit: async () => assert.fail("不得重绘"),
    check: async (t, d, f, focus) => {
      assert.deepEqual(focus.map((x) => x.index), [5, 9, 11]);
      return [];
    },
  });
  assert.deepEqual(j.review.warnings, []);
});
test("用户明确audit：纯unverified真实看图复查一次，不重绘、不清其他警告", async () => {
  const unclear = [
    { index: 5, reason: "遮挡看不清", kind: "unverified" },
    { index: 11, reason: "画面模糊需人工确认", kind: "unverified" },
  ];
  const j = job();
  j.review.warnings = structuredClone(unclear);
  const focuses = [];
  await repairShots(j, {}, save, {
    userAudit: true,
    edit: async () => assert.fail("不得重绘"),
    check: async (t, dynamic, frame, focus) => {
      focuses.push([dynamic, focus.map((x) => x.index)]);
      // 复查后镜5仍看不清：原样保留
      return [{ index: 5, reason: "仍看不清", kind: "unverified" }];
    },
  });
  assert.deepEqual(focuses, [[false, [5, 11]]]);
  assert.deepEqual(j.review.warnings, [
    { index: 5, reason: "仍看不清", kind: "unverified" },
  ]);
  assert.deepEqual(j.shots, job().shots);
  assert.equal(j.repairs.length, 0);
  assert.equal(j.preflight, j.review);
  // 复查只清焦点内的疑点：范围外confirmed照常走既有修复并通过后清除
  const k = job();
  k.review.warnings = [
    { index: 5, reason: "遮挡看不清", kind: "unverified" },
    { index: 9, reason: "商品仍是旧包装", kind: "confirmed" },
  ];
  const kFocus = [];
  await repairShots(k, {}, save, {
    userAudit: true,
    edit: async (t, i) => "new-" + i,
    check: async (t, d, f, focus) => {
      kFocus.push(focus.map((x) => x.index));
      return [];
    },
  });
  assert.deepEqual(kFocus, [[5], [9]]);
  assert.equal(k.shots[8].anchor, "new-9");
  assert.deepEqual(k.review.warnings, []);
  assert.equal(k.shots[4].anchor, "old-5"); // unverified镜未被重绘
  // 复审返回范围外镜号：拒绝并保留原结果
  const m = job();
  m.review.warnings = [{ index: 5, reason: "看不清", kind: "unverified" }];
  await assert.rejects(
    repairShots(m, {}, save, {
      userAudit: true,
      edit: async () => assert.fail(),
      check: async () => [{ index: 2, reason: "越界" }],
    }),
    /范围外镜号/,
  );
  assert.deepEqual(m.review.warnings, [{ index: 5, reason: "看不清", kind: "unverified" }]);
});
test("复审把明确错配降级为看不清时不再重绘，保留人工确认标记", async () => {
  const j = job();
  j.review.warnings = [{ index: 5, reason: "商品错误", kind: "confirmed" }];
  let calls = 0;
  await repairShots(j, {}, save, {
    edit: async () => {
      calls++;
      return "new-5";
    },
    check: async () => [
      { index: 5, reason: "候选图仍看不清商标", kind: "unverified" },
    ],
  });
  assert.equal(calls, 1);
  assert.deepEqual(j.review.warnings, [
    { index: 5, reason: "候选图仍看不清商标", kind: "unverified" },
  ]);
  assert.equal(j.repairs[0].status, "rejected");
  assert.equal(j.shots[4].anchor, "old-5");
});
test("老记录无kind保持原行为：照常修复复审，动态复查透传kind", async () => {
  const j = job();
  let calls = 0;
  await repairShots(j, {}, save, {
    edit: async () => String(++calls),
    check: async () => [],
  });
  assert.equal(calls, 3);
  assert.deepEqual(j.review.warnings, []);
  const d = job();
  d.review.dynamic = true;
  d.review.warnings = [
    { index: 5, reason: "看不清", kind: "unverified" },
    { index: 9, reason: "身份变化", kind: "confirmed" },
  ];
  await repairShots(d, {}, save, {
    edit: async () => assert.fail("动态复查不重绘"),
    check: async (t, dynamic, f, focus) => {
      assert.equal(dynamic, true);
      assert.deepEqual(focus.map((x) => x.index), [5, 9]);
      return [{ index: 5, reason: "仍看不清", kind: "unverified" }];
    },
  });
  assert.deepEqual(d.review.warnings, [
    { index: 5, reason: "仍看不清", kind: "unverified" },
  ]);
});
test("审片schema强制kind分级，看不清与确认错配走不同字段值", async (t) => {
  const { checkContinuity } = await import("../ai.mjs");
  const { mkdtemp, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const cwd = process.cwd(),
    old = global.fetch;
  const dir = await mkdtemp(tmpdir() + "/shimu-qa-kind-");
  t.after(async () => {
    process.chdir(cwd);
    global.fetch = old;
    await rm(dir, { recursive: true, force: true });
  });
  process.chdir(dir);
  await writeFile(".env", "OPENAI_API_KEY=test\nSHIMU_MODEL=gpt-test\n");
  let body;
  global.fetch = async (url, o) => {
    body = JSON.parse(o.body);
    return Response.json({
      status: "completed",
      output: [
        {
          content: [
            {
              type: "output_text",
              text: JSON.stringify({
                warnings: [
                  { index: 1, reason: "瓶身仍是咖啡杯", kind: "confirmed" },
                  { index: 2, reason: "画面模糊需人工确认", kind: "unverified" },
                ],
              }),
            },
          ],
        },
      ],
    });
  };
  const shot = { frames: 60, anchor: "a", strip: "s", flow: { scene: 1, link: "scene", cast: "老板", setting: "办公室", start: "手持", end: "递出" } };
  const j = {
    model: "gpt-test", cast: "auto", photos: [],
    plan: { shots: [
      { action: "拧开矿泉水瓶喝水", swap: { from: "咖啡杯", to: "矿泉水", crossCategory: true }, compat: { status: "yes", basis: "瓶装水可手持" } },
      { action: "镜头缓推", swap: { from: "", to: "", crossCategory: false }, compat: { status: "unknown", basis: "" } },
    ] },
    shots: [{ ...shot }, { ...shot }],
  };
  const result = await checkContinuity(j, false, async () => "image");
  assert.deepEqual(result, [
    { index: 1, reason: "瓶身仍是咖啡杯", kind: "confirmed" },
    { index: 2, reason: "画面模糊需人工确认", kind: "unverified" },
  ]);
  const item = body.text.format.schema.properties.warnings.items;
  assert.deepEqual(item.properties.kind.enum, ["confirmed", "unverified"]);
  assert.ok(item.required.includes("kind"));
  assert.match(body.instructions, /确有差异用confirmed/);
  assert.match(body.instructions, /无法看清用unverified/);
  assert.match(body.instructions, /不得把看不清当成错误/);
  assert.match(body.instructions, /画面与声明不符时以画面为准/);
  assert.match(body.instructions, /跨镜脸型发型/);
  // 复审焦点文本告知unverified只是看不清，不是已证实错误
  await checkContinuity(j, false, async () => "image", [
    { index: 2, reason: "画面模糊需人工确认", kind: "unverified" },
  ]);
  assert.match(body.input[0].content.at(-1).text, /unverified的疑点只是看不清/);
});
