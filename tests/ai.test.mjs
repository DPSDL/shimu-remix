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
  // 4) 台词含目标物但画面动作错：台词不能掩盖，仍拦截
  reply = {
    summary: "s", intent,
    shots: [shot({
      action: "他端起拿铁继续拉花", line: "喝矿泉水吧",
      startPose: "", endPose: "",
    })],
  };
  await assert.rejects(adapt(data, frame, ["x"]), /错配.*镜1/s);
  // 5) 导演declare动作不兼容（矿泉水拉花）：同次请求内拦截，不加请求
  const calls = bodies.length;
  reply = {
    summary: "s", intent,
    shots: [shot({
      action: "拧开矿泉水瓶开始拉花", startPose: "手持矿泉水瓶",
      compat: { status: "no", basis: "矿泉水无法拉花" },
    })],
  };
  await assert.rejects(adapt(data, frame, ["x"]), /不兼容.*镜1|镜1.*不兼容/s);
  assert.equal(bodies.length, calls + 1);
  // 6) compat unknown（空镜）：放行并标记证据不足
  reply = {
    summary: "s", intent,
    shots: [shot({ compat: { status: "unknown", basis: "" } })],
  };
  const flagged = await adapt(data, frame, ["x"]);
  assert.deepEqual(flagged.compatUnknown, [1]);
});
