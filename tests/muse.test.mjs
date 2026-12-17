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

test("显式 muse-video-2.0 才切换模型；非法模型拒绝，省略仍旧版", () => {
  const input = { action: "推近", brief: "保持一致", seconds: 25, scene: true };
  assert.equal(makePayload(input, "jpg").model, "muse-video");
  const v2 = makePayload({ ...input, videoModel: "muse-video-2.0" }, "jpg");
  assert.equal(v2.model, "muse-video-2.0");
  assert.equal(v2.duration, 25);
  assert.equal(v2.size, "9:16");
  assert.equal(v2.image, "jpg");
  assert.throws(
    () => makePayload({ ...input, videoModel: "muse-video-9" }, "jpg"),
    /不支持的视频模型/,
  );
});

test("区分 Muse 周额度、日额度和普通失败", () => {
  assert.equal(
    videoLimit("Muse: You’ve reached your weekly video generation limit."),
    "weekly",
  );
  assert.equal(videoLimit({ message: "Daily video generation limit" }), true);
  assert.equal(videoLimit("timeout"), false);
  assert.equal(
    videoLimit("暂无未冷却的可用视频账号，请稍后再试或导入新账号"),
    "unavailable",
  );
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

test("Muse 默认视频须显式开启且网关可用，不返回密钥", async () => {
  const { mkdtemp, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { execFileSync } = await import("node:child_process");
  const cwd = await mkdtemp(join(tmpdir(), "shimu-default-"));
  const moduleUrl = new URL("../muse.mjs", import.meta.url).href;
  try {
    for (const [extra, enabled, defaultVideo] of [
      ["MUSE_DEFAULT_VIDEO=true", false, false],
      ["MUSE_ALLOW_HTTP=true", true, false],
      ["MUSE_ALLOW_HTTP=true\nMUSE_DEFAULT_VIDEO=true", true, true],
    ]) {
      await writeFile(
        join(cwd, ".env"),
        "MUSE_BASE_URL=http://muse.example/v1\nMUSE2API_KEY=test\n" + extra,
      );
      const result = execFileSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `import {museConfig} from "${moduleUrl}";console.log(JSON.stringify(museConfig()))`,
        ],
        { cwd },
      );
      assert.deepEqual(JSON.parse(result), {
        enabled,
        plain: true,
        defaultVideo,
      });
    }
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});
