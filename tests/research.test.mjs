import { test } from "node:test";
import assert from "node:assert/strict";
import { candidates, verified } from "../research.mjs";
import { markdown } from "../public/outline.mjs";
import { example } from "../public/alien.mjs";
import episode from "../public/episode.mjs";
const topic = {
  fact: "水蒸气凝结",
  url: "https://science.example.edu/dew",
  title: "Dew",
};
const find = (topics) =>
  candidates({
    plan: { name: "杯子", claims: "圆形", topics },
    calls: [
      {
        type: "search",
        sources: [{ url: topic.url }, { url: "http://localhost" }],
      },
    ],
  });
const entry = (
  url = topic.url,
  supported = true,
  quote = "water vapor condenses",
) => ({
  topic,
  audit: {
    calls: [{ type: "open_page", url }],
    plan: { checks: [{ url: topic.url, supported, quote }] },
  },
});
test("拒绝未检索到的链接及非 HTTPS 地址，移除重复候选", () => {
  assert.deepEqual(
    find([
      topic,
      topic,
      { ...topic, url: "http://localhost" },
      { ...topic, url: "https://imaginary.example.edu/" },
    ]),
    [topic],
  );
  assert.throws(() => find([]), /检索记录/);
});
test("每次核查都必须打开对应网页并有正面结论和摘录", () => {
  for (const item of [
    entry("https://other.example.com"),
    entry(topic.url, false),
    entry(topic.url, true, ""),
  ])
    assert.throws(() => verified([item]), /未获得/);
  assert.equal(verified([entry(), entry(topic.url, false)]).length, 1);
});
test("精确绑定入选剧本的来源，避免导出其它稿件的资料", () => {
  const spec = { ...example, auto: true };
  const scripts = episode.map((s, i) => ({
    ...s,
    topic: verified([entry()])[0],
    selected: i === 1,
  }));
  const output = markdown({ spec, scripts });
  assert.ok(
    output.includes(topic.url) && output.includes("water vapor condenses"),
  );
  assert.ok(!output.includes(spec.source) && !output.includes(spec.knowledge));
});
