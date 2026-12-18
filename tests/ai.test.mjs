import test from "node:test";
import assert from "node:assert/strict";
import {
  validatePlan,
  positions,
  checkClaims,
  modelList,
  adapt,
} from "../ai.mjs";
test("只向页面提供可选模型标识", () => {
  assert.deepEqual(Object.keys(modelList()), ["models"]);
  assert.ok(modelList().models.every((id) => /^gpt-/.test(id)));
});
test("限制抽帧数量，长片保留开头和结尾", () => {
  assert.deepEqual(positions(1), [0]);
  const long = positions(80);
  assert.equal(long.length, 12);
  assert.equal(long[0], 0);
  assert.equal(long.at(-1), 79);
});
test("拒绝缺段、错序、未知商品图", () => {
  const plan = {
    summary: "短剧",
    shots: [
      {
        index: 1,
        title: "开场",
        source: "近景",
        action: "展示耳机",
        line: "",
        product: 1,
      },
    ],
  };
  assert.equal(validatePlan(plan, 1, 1), plan);
  assert.throws(() => validatePlan(plan, 2, 1));
  plan.shots[0].product = 2;
  assert.throws(() => validatePlan(plan, 1, 1));
  plan.shots[0].index = 2;
  assert.throws(() => validatePlan(plan, 1, 2));
});
test("常见未经确认的体验描述不进入字幕", () => {
  const s = {
    title: "轻盈",
    source: "耳机",
    action: "展示舒适感",
    line: "轻盈佩戴",
    product: 1,
    index: 1,
  };
  const plan = {
    shots: [s, { ...s, index: 2, line: "防水" }],
    summary: "舒适",
  };
  assert.deepEqual(checkClaims(plan, "已确认防水"), [1]);
  assert.equal(s.line, "");
  assert.equal(plan.shots[1].line, "防水");
});
test("不支持的模型不抽帧也不请求", async () => {
  await assert.rejects(
    adapt({ model: "invalid" }, () => assert.fail()),
    /模型不可用/,
  );
});
test("默认官方接口，自定义网关限定 HTTPS", async () => {
  const { modelBase } = await import("../ai.mjs");
  assert.equal(modelBase(), "https://api.openai.com/v1");
  assert.equal(modelBase("https://example.com/v1/"), "https://example.com/v1");
  for (const x of [
    "http://example.com/v1",
    "https://foo@example.com/v1",
    "https://example.com/v1?t=1",
  ])
    assert.throws(() => modelBase(x));
});
test("真实调用链：adapt 智能导演结构化 swap 闸门与 lead 冲突纠正", async (t) => {
  const { mkdtemp, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const cwd = process.cwd(),
    old = global.fetch;
  const dir = await mkdtemp(tmpdir() + "/shimu-swap-");
  t.after(async () => {
    process.chdir(cwd);
    global.fetch = old;
    await rm(dir, { recursive: true, force: true });
  });
  process.chdir(dir);
  await writeFile(".env", "OPENAI_API_KEY=test-key\nSHIMU_MODELS=gpt-test\n");
  const shot = (over) => ({
    index: 1, title: "冲突", source: "老板在办公室递出咖啡杯",
    action: "老板在办公室递出矿泉水", line: "喝口水再谈", product: 1,
    scene: 1, link: "scene", cast: "老板", setting: "办公室",
    startPose: "手持矿泉水", endPose: "递出矿泉水",
    swap: { from: "咖啡杯", to: "矿泉水", crossCategory: true },
    compat: { status: "yes", basis: "瓶装水可手持递出饮用" },
    ...over,
  });
  let reply, bodies = [];
  global.fetch = async (url, opts) => {
    const body = JSON.parse(opts.body);
    bodies.push(body);
    return Response.json({
      status: "completed",
      output: [{ content: [{ type: "output_text", text: JSON.stringify(reply) }] }],
    });
  };
  const data = {
    model: "gpt-test", video: "v.mp4", photos: ["a.jpg", "b.jpg"],
    brief: "农夫山泉饮用天然水550ml", segments: [2], cast: "auto",
    sound: "natural", continuity: true, cuts: [false],
  };
  const intent = {
    roles: ["both", "person"], lead: 1, target: "用图1模特换女主并换成矿泉水",
    style: "story", music: false,
  };
  const frame = async () => "data:image/jpeg;base64,x";
  // 1) 正常改写 + lead 冲突：通过且 lead 纠正为独立人像2
  reply = { summary: "递水化解冲突", intent, shots: [shot()] };
  const ok = await adapt(data, frame, ["data:image/jpeg;base64,x"]);
  assert.equal(ok.intent.lead, 2);
  assert.equal(ok.intent.independentLead, true);
  assert.deepEqual(ok.swapUnknown, []);
  assert.deepEqual(ok.compatUnknown, []);
  assert.ok(bodies.at(-1).text.format.schema.properties.shots.items.properties.swap);
  assert.ok(bodies.at(-1).text.format.schema.properties.shots.items.properties.compat);
  assert.match(bodies.at(-1).instructions, /每镜输出swap/);
  assert.match(bodies.at(-1).instructions, /每镜另输出compat/);
  // 2) 跨类残留旧动作：生成前被拦截，报错点名镜号
  reply = {
    summary: "s", intent,
    shots: [shot({
      source: "男子拿咖啡杯", action: "他端起拿铁继续拉花",
      line: "拉花好看", startPose: "手持咖啡杯", endPose: "举杯",
    })],
  };
  await assert.rejects(adapt(data, frame, ["x"]), /错配.*镜1|镜1.*错配/s);
  // 3) 无 swap 声明：不笼统拒绝，标记待人工复核
  reply = { summary: "s", intent, shots: [shot({ swap: undefined })] };
  delete reply.shots[0].swap;
  const unknown = await adapt(data, frame, ["x"]);
  assert.deepEqual(unknown.swapUnknown, [1]);
  // 4) 台词含目标物但画面动作错：台词不能掩盖；仅一次定向纠错，纠错后仍错配则拦截
  reply = {
    summary: "s", intent,
    shots: [shot({
      action: "他端起拿铁继续拉花", line: "喝矿泉水吧",
      startPose: "", endPose: "",
    })],
  };
  const stub4 = global.fetch;
  let m = 0, fixBody;
  global.fetch = async (url, o) => {
    m++;
    if (m === 1) return stub4(url, o);
    fixBody = JSON.parse(o.body);
    return Response.json({ status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify({ shots: [{ index: 1, action: "他端起拿铁继续拉花", startPose: "手持拿铁", endPose: "拉花", swap: { from: "咖啡杯", to: "矿泉水", crossCategory: true }, compat: { status: "yes", basis: "瓶装水可手持递出饮用" } }] }) }] }] });
  };
  await assert.rejects(adapt(data, frame, ["x"]), /错配（镜1.*定向纠错后仍未通过/s);
  global.fetch = stub4;
  assert.equal(m, 2);
  assert.equal(fixBody.text.format.name, "swap_fix");
  const p4 = JSON.parse(fixBody.input[0].content[0].text);
  assert.deepEqual(p4.待修正.map((s) => s.index), [1]);
  assert.equal(p4.待修正[0].line, "喝矿泉水吧");
  assert.ok(p4.待修正[0].reasons.some((r) => r.includes("未见目标物")));
  // 4b) 反例：台词为空但画面动作含目标物：放行且仅1次请求，闸门只看画面字段
  reply = { summary: "s", intent, shots: [shot({ line: "" })] };
  const before4b = bodies.length;
  const pass4b = await adapt(data, frame, ["x"]);
  assert.equal(bodies.length, before4b + 1);
  assert.deepEqual(pass4b.compatUnknown, []);
  // 4c) 反例：纠错擅自改swap.to规避闸门：拒绝放行，且只纠错一次不追加请求
  reply = {
    summary: "s", intent,
    shots: [shot({
      action: "他端起拿铁继续拉花", startPose: "手持拿铁", endPose: "拉花",
    })],
  };
  const stub4c = global.fetch;
  let k = 0;
  global.fetch = async (url, o) => {
    k++;
    if (k === 1) return stub4c(url, o);
    return Response.json({ status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify({ shots: [{ index: 1, action: "他端起拿铁继续拉花", startPose: "手持拿铁", endPose: "拉花", swap: { from: "咖啡杯", to: "拿铁", crossCategory: false }, compat: { status: "yes", basis: "x" } }] }) }] }] });
  };
  await assert.rejects(adapt(data, frame, ["x"]), /擅自更换目标物（镜1/);
  global.fetch = stub4c;
  assert.equal(k, 2);
  // 5) 导演declare动作不兼容（矿泉水拉花）：一次有上限定向纠错后仍no则拦截，
  //    只多这一次纠错请求，不整段重跑（本轮契约：坏镜一次定向补正+严格复检）
  const calls = bodies.length;
  reply = {
    summary: "s", intent,
    shots: [shot({
      action: "拧开矿泉水瓶开始拉花", startPose: "手持矿泉水瓶",
      compat: { status: "no", basis: "矿泉水无法拉花" },
    })],
  };
  const fixStub = global.fetch;
  let n = 0;
  global.fetch = async (url, o) => {
    n++;
    if (n === 1) return fixStub(url, o);
    return Response.json({ status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify({ shots: [{ index: 1, action: "拧开矿泉水瓶开始拉花", startPose: "手持矿泉水瓶", endPose: "拉花", swap: { from: "咖啡杯", to: "矿泉水", crossCategory: true }, compat: { status: "no", basis: "矿泉水无法拉花" } }] }) }] }] });
  };
  await assert.rejects(adapt(data, frame, ["x"]), /不兼容.*镜1|镜1.*不兼容/s);
  global.fetch = fixStub;
  assert.equal(bodies.length, calls + 1);
  assert.equal(n, 2);
  // 6) compat unknown（空镜）：放行并标记证据不足
  reply = {
    summary: "s", intent,
    shots: [shot({ compat: { status: "unknown", basis: "" } })],
  };
  const flagged = await adapt(data, frame, ["x"]);
  assert.deepEqual(flagged.compatUnknown, [1]);
});
test("adapt换品闸门：编辑指令无损归一放行；坏镜一次定向纠错后严格复检，不整段重跑", async (t) => {
  const { adapt } = await import("../ai.mjs");
  const { mkdtemp, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const cwd = process.cwd(), old = global.fetch;
  const dir = await mkdtemp(tmpdir() + "/shimu-fix-");
  t.after(async () => { process.chdir(cwd); global.fetch = old; await rm(dir, { recursive: true, force: true }); });
  process.chdir(dir);
  await writeFile(".env", "OPENAI_API_KEY=test\nSHIMU_MODEL=gpt-test\n");
  const intent = { roles: ["product"], lead: 0, target: "绿杯换矿泉水", style: "story", music: false };
  const shot = (i, over) => ({
    index: i, title: "t", source: "桌上有绿杯", action: "老板指着农夫山泉矿泉水说话",
    line: "看这个", product: 1, scene: 1, link: i === 1 ? "scene" : "cut",
    cast: "老板", setting: "办公室", startPose: "农夫山泉矿泉水在桌面", endPose: "手势自然",
    swap: { from: "绿杯", to: "农夫山泉矿泉水", crossCategory: true },
    compat: { status: "yes", basis: "瓶装水可静置桌面" }, ...over,
  });
  const data = { model: "gpt-test", video: "v.mp4", photos: ["a.png"], brief: "农夫山泉380ml", segments: [2, 2], cast: "auto", sound: "natural", continuity: true, cuts: [false, true] };
  const frame = async () => "x";
  let replies = [], bodies = [];
  global.fetch = async (url, o) => {
    bodies.push(JSON.parse(o.body));
    return Response.json({ status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify(replies.shift()) }] }] });
  };
  // 1) 编辑过程描述 + 明确swap声明：无损归一后通过，仅1次请求
  replies = [{ summary: "s", intent, shots: [
    shot(1, { action: "老板将绿杯替换为农夫山泉矿泉水后说话", startPose: "把绿杯换成农夫山泉矿泉水" }),
    shot(2),
  ] }];
  const ok = await adapt(data, frame, ["x", "x"]);
  assert.equal(bodies.length, 1);
  assert.ok(!ok.shots[0].action.includes("绿杯"));
  assert.deepEqual(ok.compatUnknown, []);
  // 2) 真实残留：仅对坏镜一次定向纠错，复检通过后放行，共2次请求，纠错请求只含坏镜
  replies = [
    { summary: "s", intent, shots: [shot(1), shot(2, { action: "老板端起绿杯喝水", startPose: "手持绿杯" })] },
    { shots: [{ index: 2, action: "老板指着农夫山泉矿泉水说话", startPose: "农夫山泉矿泉水在桌面", endPose: "手势自然", swap: { from: "绿杯", to: "农夫山泉矿泉水", crossCategory: true }, compat: { status: "yes", basis: "瓶装水可静置桌面" } }] },
  ];
  bodies = [];
  const fixed = await adapt(data, frame, ["x", "x"]);
  assert.equal(bodies.length, 2);
  assert.equal(bodies[1].text.format.name, "swap_fix");
  const payload = JSON.parse(bodies[1].input[0].content[0].text);
  assert.deepEqual(payload.待修正.map((s) => s.index), [2]);
  assert.ok(payload.待修正[0].reasons.length);
  assert.match(bodies[1].instructions, /只重写action、startPose、endPose、swap、compat/);
  assert.equal(fixed.shots[1].action, "老板指着农夫山泉矿泉水说话");
  assert.equal(fixed.shots[0].action, shot(1).action); // 通过镜未被改动
  // 3) 纠错后仍错配：严格拦截点名镜号，不再追加请求
  replies = [
    { summary: "s", intent, shots: [shot(1), shot(2, { action: "老板端起绿杯喝水", startPose: "手持绿杯" })] },
    { shots: [{ index: 2, action: "老板仍端着绿杯", startPose: "手持绿杯", endPose: "举杯", swap: { from: "绿杯", to: "农夫山泉矿泉水", crossCategory: true }, compat: { status: "yes", basis: "x" } }] },
  ];
  bodies = [];
  await assert.rejects(adapt(data, frame, ["x", "x"]), /镜2.*定向纠错后仍未通过|定向纠错后仍未通过.*镜2/s);
  assert.equal(bodies.length, 2);
  // 4) 纠错漏镜：拒绝，不猜测补全
  replies = [
    { summary: "s", intent, shots: [shot(1), shot(2, { action: "老板端起绿杯喝水", startPose: "手持绿杯" })] },
    { shots: [] },
  ];
  await assert.rejects(adapt(data, frame, ["x", "x"]), /定向纠错未覆盖/);
});
