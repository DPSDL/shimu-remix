import test from "node:test";
import assert from "node:assert/strict";
import { planSegments, groupAction, chains, retryPlan } from "../continuity.mjs";
import { animate } from "../match.mjs";
import { makePayload } from "../muse.mjs";

function fixture(n, frames, span = n, link = "cut") {
  const shots = Array.from({ length: n }, (_, i) => ({
    frames, token: String(i), anchor: i + ".jpg",
    flow: {
      scene: Math.floor(i / span) + 1, link: i % span ? link : "scene",
      setting: "厨房", cast: "主角", start: "伸手", end: "举起",
    },
  }));
  const plan = { shots: shots.map((_, i) => ({
    action: "推近展示商品" + i + "。", line: "台词" + i + "。", swap: { to: "牙膏" },
  })) };
  const j = { shots, plan, videoModel: "muse-video-2.0", brief: "牙膏", ratio: 0.56 };
  j.segmentStarts = planSegments(j);
  return j;
}

test("快切多场景保留逐镜时间线，合并请求，原声模式不读台词", () => {
  const j = fixture(26, 46, 3);
  const groups = chains(j.shots, j).flat();
  assert.ok(groups.length >= 2 && groups.length <= 4);
  assert.deepEqual(groups.flatMap(g => g.items), j.shots);
  const text = groups.map(g => groupAction(j, g)).join("\n");
  assert.match(text, /0.00–1.53秒 首镜/);
  assert.match(text, /转场/);
  assert.match(text, /商品：牙膏/);
  assert.equal(text.split("\n").length, 26);
  j.plan.shots.forEach(p => assert.ok(text.includes(p.action) && text.includes(p.line)));
  j.sound = "source";
  assert.doesNotMatch(groupAction(j, groups[0]), /台词/);
});

test("长动作组最多30秒，尾帧衔接，回填偏移，恢复不重发", async () => {
  const j = fixture(12, 150, 12, "continue");
  const calls = [], ff = [];
  const h = { media: x => x, input: x => ["-i", x], run: async (_, args) => ff.push(args) };
  const send = async t => {
    calls.push(t);
    return {status:"succeeded", clip:{id:calls.length+".mp4", duration:t.seconds}};
  };
  for (let i=0; i<2; i++) await animate(j, h, send, async()=>{});
  assert.deepEqual(calls.map(t => t.seconds), [30,30]);
  assert.equal(calls[1].image, ff[0].at(-1));
  assert.equal(j.shots[5].clip.offset, 750);
  assert.equal(j.shots[6].clip.offset, 0);
  const prompt = makePayload(calls[0], "img").prompt;
  assert.match(prompt, /按秒数顺序/);
  assert.doesNotMatch(prompt, /禁止切镜/);
});

test("独立场景并行使用各自首帧，整段失败只拆授权范围", async () => {
  const j = fixture(12, 150, 6, "continue");
  assert.deepEqual(j.segmentStarts,[0,6]);
  let active=0, peak=0;
  await animate(j, {}, async t => {
    peak=Math.max(peak,++active);
    await new Promise(r=>setTimeout(r,5));
    active--;
    return t.image==="0.jpg" ? {status:"failed"} : {status:"succeeded",clip:{id:"ok",duration:30}};
  },async()=>{});
  assert.equal(peak,2);
  assert.equal(j.shots[6].clip.id,"ok");
  const retry=retryPlan(j);
  assert.deepEqual(retry.cuts,[3]);
  j.retryCuts=retry.cuts;
  assert.deepEqual(chains(j.shots,j).flat().map(g=>g.index),[0,3,6]);
  assert.deepEqual(retryPlan(j).seconds,[15,15]);
});

test("提示超长提前分段，历史未标记任务沿用旧分组", () => {
  const j=fixture(8,45);
  j.plan.shots.forEach(p=>p.action="镜".repeat(500));
  j.segmentStarts=planSegments(j);
  const groups=chains(j.shots,j).flat();
  assert.ok(groups.length>1 && groups.every(g=>groupAction(j,g).length<=2000));
  delete j.segmentStarts;
  assert.equal(chains(j.shots,j).flat().length,8);
});

test("同一上限按各片内容独立分段，5到30秒任意整数均不超限", () => {
  for (let limit=5; limit<=30; limit++) {
    const j = fixture(12, 90, 12, "continue");
    j.segmentMax = limit;
    j.segmentStarts = planSegments(j);
    const groups = chains(j.shots, j).flat();
    assert.equal(groups.reduce((t,g)=>t+g.frames,0),1080);
    assert.ok(groups.every(g=>Math.ceil(g.frames/30)<=limit));
  }
  assert.deepEqual(fixture(4,150,2).segmentStarts,[0,2]);
  assert.deepEqual(fixture(4,150,4).segmentStarts,[0]);
});

test("服务端拒绝非法时长上限", async () => {
  const {inspect} = await import("../match.mjs");
  for (const segmentMax of [null,4,31,6.3,"10"]) {
    await assert.rejects(inspect({segmentMax},{}),/5–30/);
  }
});
