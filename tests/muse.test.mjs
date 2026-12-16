import test from "node:test";
import assert from "node:assert/strict";
import { makePayload, mediaUrl, videoLimit } from "../muse.mjs";
const base = "https://muse.example/v1";
test("相对和绝对媒体地址都必须匹配当前网关", () => {
  const url = base + "/media/output.mp4";
  for (const p of [url, "/v1/media/output.mp4", "media/output.mp4"])
    assert.equal(mediaUrl(base, p).href, url);
  for (const p of [
    "//other.invalid/v1/media/file.mp4",
    "/admin/status",
    "/v1/media/../../admin",
    "https://muse.example:1234/v1/media/a",
  ])
    assert.throws(() => mediaUrl(base, p));
});
test("逐镜图生视频传入参考图与比例，时长向上取整", () => {
  const image = "data:image/jpeg;base64,aA==";
  for (const [seconds, expected] of [
    [1.5, 5],
    [6.25, 7],
  ]) {
    const data = makePayload(
      { action: "展示耳机", brief: "蓝色", seconds },
      image,
    );
    assert.equal(data.image, image);
    assert.equal(data.model, "muse-video");
    assert.equal(data.duration, expected);
    assert.equal(data.size, "9:16");
    assert.match(data.prompt, /展示耳机/);
  }
});

test("区分 Muse 周额度、日额度和普通失败", () => {
  assert.equal(
    videoLimit("Muse: You’ve reached your weekly video generation limit."),
    "weekly",
  );
  assert.equal(videoLimit({ message: "Daily video generation limit" }), true);
  assert.equal(videoLimit("timeout"), false);
  assert.equal(videoLimit(null), false);
});

test("复刻镜头带中文台词，独立配音模式不追加原声指令", () => {
  const shot = {
    action: "镜头推近",
    brief: "保持瓶身",
    seconds: 4,
    line: "今天搭哪种颜色？",
  };
  assert.match(makePayload(shot, "jpg").prompt, /普通话.*今天搭哪种颜色/);
  assert.doesNotMatch(
    makePayload({ ...shot, scene: true }, "jpg").prompt,
    /今天搭哪种颜色/,
  );
});
