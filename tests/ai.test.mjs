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
