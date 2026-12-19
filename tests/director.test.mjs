import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import * as direction from "../direction.mjs";
import { chains, linkShots, groupAction } from "../continuity.mjs";
import { makePayload } from "../muse.mjs";
test("单条与批量都提供默认自动的每段时长上限", async () => {
  for (const page of ["index", "factory"]) {
    const form = (await readFile("public/" + page + ".html", "utf8")).match(
      /<form[\s\S]+?<\/form>/,
    )[0];
    assert.equal((form.match(/<select/g) || []).length, 2);
    assert.match(form, /id="segmentMax"[^>]*><option value="30">自动/);
    assert.match(form, /select id="model"/);
    assert.equal((form.match(/<input/g) || []).length, 2);
    assert.match(form, /人物/);
  }
});
const intent = {
  roles: ["product", "person"],
  lead: 2,
  target: "替换原片的洗发水",
  style: "story",
  music: false,
};
test("第二张人像独立于首张商品，纯人物保留原物，纯商品保留原人", () => {
  assert.equal(typeof direction.resolveIntent, "function");
  const resolve = (roles) =>
    direction.resolveIntent(
      {
        ...intent,
        roles,
        lead: roles.includes("person") ? roles.indexOf("person") + 1 : 0,
      },
      roles.length,
    );
  assert.match(
    direction.editDirection("2×2", resolve(intent.roles)),
    /IMAGE 3.*lead/i,
  );
  assert.match(
    direction.editDirection("2×2", resolve(["person"])),
    /keep the original product/i,
  );
  assert.match(
    direction.editDirection("2×2", resolve(["product"])),
    /keep the original identities/i,
  );
  assert.throws(() => direction.resolveIntent({ ...intent, lead: 1 }, 2));
  assert.throws(() => resolve(["ignore"]));
});
test("剧情同场反打允许长段拍摄，换场分开，精确模式保留切点", () => {
  const shots = [0, 1, 2].map((i) => ({ frames: 150, detectedCut: i > 0 }));
  const j = {
    intent,
    shots,
    videoModel: "muse-video-2.0",
    plan: {
      shots: shots.map((s, i) => ({
        scene: i === 2 ? 2 : 1,
        link: "cut",
        cast: "女主",
        setting: "餐厅",
        startPose: "端杯",
        endPose: "放杯",
        action: "反打" + i,
        line: "你好",
        product: 1,
      })),
    },
  };
  linkShots(j);
  const groups = chains(shots, j).flat();
  assert.deepEqual(
    groups.map((g) => g.frames),
    [300, 150],
  );
  const prompt = makePayload(
    {
      director: true,
      action: groupAction(j, groups[0]),
      seconds: 10,
      brief: "",
      frameMode: "9:16",
      scene: true,
      videoModel: j.videoModel,
    },
    "",
  ).prompt;
  assert.match(prompt, /反打1/);
  assert.doesNotMatch(prompt, /禁止字幕、拼图、切镜/);
  assert.match(prompt, /自主/);
  j.intent = { ...intent, style: "precise" };
  assert.equal(chains(shots, j).flat().length, 3);
});
