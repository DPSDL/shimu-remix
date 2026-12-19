import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { inspect, prepare, animate } from "../match.mjs";
import { makePayload } from "../muse.mjs";
import { bindPlan } from "../series.mjs";
import { storyArc } from "../direction.mjs";

const shots = [
  {
    index: 1,
    title: "冲突开场",
    source: "门口翻找",
    action: "她翻遍口袋找不到钥匙，看向商品",
    line: "钥匙又不见了？",
    product: 1,
    scene: 1,
    link: "scene",
    cast: "短发女生",
    setting: "公寓门口",
    startPose: "翻口袋",
    endPose: "举起商品",
  },
  {
    index: 2,
    title: "实物证据反转",
    source: "特写内侧",
    action: "特写商品内袋，钥匙一抽即出",
    line: "它有自己的位子。",
    product: 1,
    scene: 1,
    link: "cut",
    cast: "短发女生",
    setting: "公寓门口",
    startPose: "拉开内袋",
    endPose: "钥匙在手",
  },
];
const planFor = (line) => ({
  summary: "找不到钥匙的冲突由商品内袋反转解决",
  shots: [{ ...shots[0], line }],
  warnings: [],
  model: "gpt-test",
  sampled: [1],
});
async function env(t) {
  const dir = await mkdtemp(join(tmpdir(), "shimu-story-")),
    cwd = process.cwd(),
    old = global.fetch;
  t.after(async () => {
    global.fetch = old;
    process.chdir(cwd);
    await rm(dir, { recursive: true, force: true });
  });
  process.chdir(dir);
  await mkdir(".data");
  await writeFile(
    ".env",
    "OPENAI_API_KEY=test-key\nSHIMU_MODEL=gpt-test\nSHIMU_MODELS=gpt-test\n",
  );
  const video = randomUUID() + ".mp4",
    photo = randomUUID() + ".jpg";
  const h = {
    media: (id) => ".data/" + id,
    input: (p) => ["-i", p],
    probe: async () => ({
      format: { duration: 2 },
      streams: [{ codec_type: "video" }, { codec_type: "audio" }],
    }),
    frame: async () => "data:image/jpeg;base64,x",
    run: async (bin, args) => {
      if (bin === "ffprobe")
        return JSON.stringify({
          streams: [{ width: 720, height: 1280, duration: 2, nb_frames: 60 }],
        });
      if (args.at(-1) === "-") return "";
      await writeFile(args.at(-1).replace("%d", "1"), "fixture");
      return "";
    },
  };
  for (const f of [video, photo]) await writeFile(h.media(f), "fixture");
  return { h, video, photo, bodies: [] };
}
function stubFetch(bodies, line) {
  global.fetch = async (url, opts) => {
    if (url.endsWith("/responses")) {
      const body = JSON.parse(opts.body);
      bodies.push(body);
      return Response.json({
        status: "completed",
        output: [
          {
            content: [
              { type: "output_text", text: JSON.stringify(planFor(line)) },
            ],
          },
        ],
      });
    }
    assert.ok(url.endsWith("/images/edits"));
    bodies.push({ edit: opts.body.get("prompt") });
    return Response.json({
      data: [{ b64_json: Buffer.from("image").toString("base64") }],
    });
  };
}
test("单条：剧本请求含故事弧与台词规则，line 进入实际 Muse 请求体", async (t) => {
  const { h, video, photo, bodies } = await env(t);
  stubFetch(bodies, shots[0].line);
  const j = await inspect(
    {
      video,
      photos: [photo],
      model: "gpt-test",
      brief: "钥匙包",
      sound: "natural",
    },
    h,
  );
  await prepare(j, h);
  const planBody = bodies.find((b) => b.instructions);
  assert.ok(planBody.instructions.includes(storyArc));
  assert.match(planBody.instructions, /反转/);
  assert.match(planBody.instructions, /line 是给视频原声使用/);
  const requests = [];
  await animate(
    j,
    h,
    async (task) => {
      requests.push(task);
      return {
        status: "succeeded",
        clip: { id: "c.mp4", duration: 5, audio: true },
      };
    },
    async () => {},
  );
  assert.ok(requests.length >= 1);
  const prompt = makePayload(requests[0], "img").prompt;
  assert.ok(prompt.includes(shots[0].line), "台词必须进入 Muse 请求体");
  assert.ok(prompt.includes("角色自然说出"));
  assert.match(requests[0].brief, /只用普通话自然说出给定新台词/);
  assert.match(requests[0].brief, /不复现参考画面中的原片大标题、旧对白字幕/);
  assert.match(requests[0].brief, /保留画面原有平台水印/);
});
test("原声模式尊重用户选择：line 全空且 Muse 不加台词指令", async (t) => {
  const { h, video, photo, bodies } = await env(t);
  stubFetch(bodies, "");
  const j = await inspect(
    {
      video,
      photos: [photo],
      model: "gpt-test",
      brief: "钥匙包",
      sound: "source",
    },
    h,
  );
  await prepare(j, h);
  const planBody = bodies.find((b) => b.instructions);
  assert.match(planBody.instructions, /沿用原片音轨：line 一律留空/);
  assert.ok(j.plan.shots.every((s) => s.line === ""));
  const requests = [];
  await animate(
    j,
    h,
    async (task) => {
      requests.push(task);
      return {
        status: "succeeded",
        clip: { id: "c.mp4", duration: 5, audio: true },
      };
    },
    async () => {},
  );
  assert.doesNotMatch(requests[0].brief, /说出台词/);
  assert.doesNotMatch(makePayload(requests[0], "img").prompt, /角色自然说出/);
});
test("批量绑定：不同事实两商品各绑各的证据，不串词、不污染模板、无事实安全降级", () => {
  const template = {
    summary: "{商品}被质疑后反转",
    shots: [
      { action: "她翻遍口袋，看向{商品}", line: "这{商品}行吗？" },
      { action: "特写{证据}，一抽即出", line: "看这{证据}。" },
      { action: " ordinary 商品词保持原样", line: "商品的普通词不动" },
    ],
  };
  const a = bindPlan(template, {
    title: "钥匙包",
    facts: "内置独立钥匙袋，防滑底",
  });
  const b = bindPlan(template, {
    title: "通勤耳机 · 奶油白",
    facts: "奶油白配色",
  });
  const c = bindPlan(template, { title: "帆布鞋", facts: "" });
  assert.equal(a.shots[1].action, "特写内置独立钥匙袋，一抽即出");
  assert.equal(a.shots[1].line, "看这内置独立钥匙袋。");
  assert.equal(b.shots[1].line, "看这奶油白配色。");
  // No cross-contamination between products or back into the template.
  assert.doesNotMatch(JSON.stringify(a), /奶油白|帆布鞋/);
  assert.doesNotMatch(JSON.stringify(b), /钥匙袋|帆布鞋/);
  assert.equal(template.shots[1].action, "特写{证据}，一抽即出");
  // Ordinary word "商品" outside placeholders is never globally replaced.
  assert.equal(a.shots[2].line, "商品的普通词不动");
  assert.equal(a.shots[2].action, " ordinary 商品词保持原样");
  // No facts: safe degrade, appearance only, explicit notice, no invented claims.
  assert.equal(c.degraded, true);
  assert.match(c.notice, /未提供已核实事实/);
  assert.equal(c.shots[1].line, "看这帆布鞋的可见细节。");
  assert.equal(a.degraded, false);
  assert.doesNotMatch(JSON.stringify(c), /防滑|独立袋/);
});
test("智能导演从第二张提取主角，首帧检查后后台提交，多镜交给Muse，只重画差异并复审，通过后自动提交", async (t) => {
  const { match } = await import("../match.mjs");
  const { appendFile } = await import("node:fs/promises");
  const { h, video, photo } = await env(t);
  await appendFile(
    ".env",
    "MUSE_BASE_URL=https://mock.invalid/v1\nMUSE2API_KEY=test\n",
  );
  const calls = [],
    edits = [];
  let blocked = true,
    checks = 0;
  global.fetch = async (url, options) => {
    if (url.endsWith("/images/edits")) {
      edits.push(options.body.get("prompt"));
      return Response.json({ data: [{ b64_json: "ZmFrZQ==" }] });
    }
    const body = JSON.parse(options.body);
    if (url.endsWith("/videos")) {
      calls.push(body);
      return Response.json({ error: "mock stop" }, { status: 429 });
    }
    const data =
      body.text.format.name === "repair_region"
        ? { left: 0, top: 0, right: 1000, bottom: 1000, sameLayout: false }
        : body.text.format.name === "continuity_check"
          ? {
              warnings:
                ++checks === 1 || blocked
                  ? [{ index: 1, reason: "主角不符" }]
                  : [],
            }
          : {
              ...planFor("钥匙去哪了"),
              intent: {
                roles: blocked ? ["product", "person"] : ["both"],
                lead: blocked ? 2 : 1,
                style: "story",
                target: "替换钥匙包和女主",
                music: false,
              },
            };
    return Response.json({
      status: "completed",
      output: [
        { content: [{ type: "output_text", text: JSON.stringify(data) }] },
      ],
    });
  };
  for (const expected of ["review", "paused"]) {
    checks = 0;
    const { id } = blocked
      ? await match(
          {
            op: "inspect",
            video,
            model: "gpt-test",
            photos: [photo, photo],
            director: true,
          },
          h,
        )
      : (
          await match(
            {
              op: "inspectBatch",
              segmentMax: 12,
              video,
              model: "gpt-test",
              photos: [photo],
              director: true,
            },
            h,
          )
        )[0];
    await match({ op: "prepare", id, autoRun: true }, h);
    let j;
    for (let n = 0; n < 100; n++) {
      await new Promise((r) => setTimeout(r, 15));
      j = await match({ op: "status", id }, h);
      if (["paused", "review", "ready"].includes(j.state)) break;
    }
    assert.equal(j.state, expected, j.error);
    assert.deepEqual(j.segmentStarts, [0]);
    assert.equal(j.segmentMax, blocked ? 30 : 12);
    assert.equal(j.sound, "natural");
    assert.match(
      edits.at(-1),
      blocked ? /IMAGE 3.*adult lead/ : /IMAGE 2.*adult lead/,
    );
    assert.equal(calls.length, blocked ? 0 : 1);
    assert.equal(checks, blocked ? 3 : 2);
    assert.deepEqual(
      j.repairs.map((a) => a.status),
      blocked ? ["rejected", "rejected"] : ["passed"],
    );
    if (!blocked) {
      assert.equal(j.shots[0].anchor, j.repairs[0].anchor);
      assert.equal(j.preflight.warnings.length, 0);
    }
    blocked = false;
  }
  assert.equal(calls[0].model, "muse-video-2.0");
  assert.match(calls[0].prompt, /自主/);
});
test("用户audit对纯unverified静态任务真实复审一次：看清即放行，初检路径零额外请求", async (t) => {
  const { match } = await import("../match.mjs");
  const { h } = await env(t);
  const id = randomUUID();
  const unclear = [{ index: 1, reason: "画面模糊需人工确认", kind: "unverified" }];
  const job = {
    id, state: "review", continuity: true, model: "gpt-test", cast: "auto",
    photos: [], ratio: 0.6, duration: 2, sound: "natural",
    plan: { shots: [{ action: "手持矿泉水", line: "" }] },
    shots: [{ anchor: "a1", strip: "s1", frames: 60, keys: [1, 30, 58],
      flow: { scene: 1, link: "scene", cast: "老板", setting: "办公室", start: "手持", end: "放下" } }],
    review: { warnings: structuredClone(unclear), dynamic: false, accepted: false },
    preflight: { warnings: structuredClone(unclear), dynamic: false, accepted: false },
  };
  await writeFile(".data/match-" + id + ".json", JSON.stringify(job));
  const bodies = [];
  global.fetch = async (url, opts) => {
    const body = JSON.parse(opts.body);
    bodies.push(body);
    assert.equal(body.text.format.name, "continuity_check");
    return Response.json({
      status: "completed",
      output: [{ content: [{ type: "output_text", text: JSON.stringify({ warnings: [] }) }] }],
    });
  };
  await match({ op: "audit", id }, h);
  let j;
  for (let n = 0; n < 100; n++) {
    await new Promise((r) => setTimeout(r, 15));
    j = await match({ op: "status", id }, h);
    if (!["planning", "checking"].includes(j.state)) break;
  }
  assert.equal(j.state, "ready", j.error);
  assert.equal(bodies.length, 1);
  // 聚焦文本携带原疑点，明确告知 unverified 只是看不清
  assert.match(bodies[0].input[0].content.at(-1).text, /unverified的疑点只是看不清/);
  assert.deepEqual(j.review.warnings, []);
  assert.deepEqual(j.preflight.warnings, []);
  assert.equal(j.shots[0].anchor, "a1");
  assert.equal(j.repairs?.length ?? 0, 0);
});
test("accept仅清指定unverified：快照校验、留痕、防重复，confirmed与旧记录不可确认", async (t) => {
  const { match } = await import("../match.mjs");
  const { h } = await env(t);
  const mk = async (warnings, over = {}) => {
    const id = randomUUID();
    const job = {
      id, state: "review", continuity: true, model: "gpt-test", cast: "auto",
      photos: [], ratio: 0.6, duration: 2, sound: "natural",
      plan: { shots: [{ action: "手持矿泉水", line: "" }, { action: "放下水瓶", line: "" }] },
      shots: [1, 2].map((i) => ({ anchor: "a" + i, strip: "s" + i, frames: 60, keys: [1, 30, 58],
        flow: { scene: 1, link: i === 1 ? "scene" : "cut", cast: "老板", setting: "办公室", start: "手持", end: "放下" } })),
      review: { warnings: structuredClone(warnings), dynamic: false, accepted: false },
      preflight: { warnings: structuredClone(warnings), dynamic: false, accepted: false },
      ...over,
    };
    await writeFile(".data/match-" + id + ".json", JSON.stringify(job));
    return id;
  };
  const unclear = { index: 1, reason: "原片标题遮挡桌面需人工确认", kind: "unverified" };
  const confirmed = { index: 2, reason: "商品仍是旧包装", kind: "confirmed" };
  const note = "自动代理独立看图复核：原片自带标题遮挡，邻镜同位置已换品，非错误";
  // 混合警告：只清指定unverified，confirmed原样保留，state仍review
  const id = await mk([unclear, confirmed]);
  let j = await match({ op: "accept", id, warnings: [unclear], note }, h);
  assert.deepEqual(j.review.warnings, [confirmed]);
  assert.equal(j.state, "review");
  assert.equal(j.acceptances.length, 1);
  assert.equal(j.acceptances[0].note, note);
  assert.deepEqual(j.acceptances[0].warnings, [unclear]);
  assert.ok(j.acceptances[0].reviewSnapshot.includes("原片标题"));
  // confirmed不可确认；无kind旧记录不可确认；快照reason不符拒绝
  await assert.rejects(match({ op: "accept", id, warnings: [confirmed], note }, h), /快照已变化/);
  await assert.rejects(match({ op: "accept", id, warnings: [{ index: 2, reason: confirmed.reason }], note }, h), /快照已变化/);
  await assert.rejects(match({ op: "accept", id, warnings: [{ ...unclear, reason: "过期文本" }], note }, h), /快照已变化/);
  // 纯unverified全部确认后：accepted、preflight同步、ready，警告清空但留痕仍在
  const id2 = await mk([unclear]);
  j = await match({ op: "accept", id: id2, warnings: [unclear], note }, h);
  assert.equal(j.state, "ready");
  assert.equal(j.review.accepted, true);
  assert.deepEqual(j.review.warnings, []);
  assert.equal(j.preflight.accepted, true);
  assert.equal(j.acceptances.length, 1);
  // 防重复：同快照同镜再确认被拒（state已ready也拒）
  await assert.rejects(match({ op: "accept", id: id2, warnings: [unclear], note }, h), /无待确认复审/);
  // 部分确认后再重复同镜：快照已变（不含该镜）拒绝
  const id3 = await mk([unclear, { index: 2, reason: "另一处看不清", kind: "unverified" }]);
  await match({ op: "accept", id: id3, warnings: [unclear], note }, h);
  await assert.rejects(match({ op: "accept", id: id3, warnings: [unclear], note }, h), /快照已变化/);
  // 缺说明、空列表、重复镜号拒绝
  await assert.rejects(match({ op: "accept", id: id3, warnings: [{ index: 2, reason: "另一处看不清", kind: "unverified" }], note: "短" }, h), /复核说明/);
  await assert.rejects(match({ op: "accept", id: id3, warnings: [], note }, h), /复核说明/);
  // 已有视频提交禁止静态确认；动态复审不可静态确认
  const id4 = await mk([unclear], { review: { warnings: [unclear], dynamic: true, accepted: false } });
  await assert.rejects(match({ op: "accept", id: id4, warnings: [unclear], note }, h), /成片上人工核对/);
  const id5 = await mk([unclear]);
  const raw = JSON.parse(await readFile(".data/match-" + id5 + ".json", "utf8"));
  raw.shots[0].remote = "r1";
  await writeFile(".data/match-" + id5 + ".json", JSON.stringify(raw));
  await assert.rejects(match({ op: "accept", id: id5, warnings: [unclear], note }, h), /禁止静态确认/);
});

test("快切片确认后才分析；合并前后沿用同一任务，等待单独确认视频", async t => {
  const { match } = await import("../match.mjs");
  const { h, video, photo } = await env(t);
  const run = h.run;
  h.run = async (bin,args) => {
    const file=args.at(-1);
    if(file==="-") return [0.3,0.6,0.9].map(x=>"lavfi.scd.time: "+x).join("\n");
    return run(bin,args);
  };
  const calls=[];
  global.fetch=async(url,options)=>{
    if(url.endsWith("/images/edits")){
      calls.push("edit");
      return Response.json({data:[{b64_json:"ZmFrZQ=="}]});
    }
    assert.ok(url.endsWith("/responses"));
    const body=JSON.parse(options.body);
    const name=body.text.format.name;
    calls.push(name);
    if(name==="shot_boundaries"){
      assert.equal(body.input[0].content.filter(x=>x.type==="input_image").length,1);
      assert.equal(body.model,"gpt-test");
    }
    const data=name==="shot_boundaries"?{keep:[]}:
      name==="continuity_check"?{warnings:[]}:
      {...planFor("钥匙去哪了"),intent:{roles:["both"],lead:1,style:"story",target:"替换钥匙包和女主",music:false}};
    return Response.json({status:"completed",output:[{content:[{type:"output_text",text:JSON.stringify(data)}]}]});
  };
  const j=await match({op:"inspect",video,model:"gpt-test",photos:[photo],director:true},h);
  assert.equal(j.shots.length,4);
  assert.equal(j.cutReview.done,false);
  assert.deepEqual(calls,[]);
  await match({op:"prepare",id:j.id,autoRun:true},h);
  let done;
  for(let i=0;i<100;i++){
    await new Promise(r=>setTimeout(r,15));
    done=await match({op:"status",id:j.id},h);
    if(["paused","ready","review"].includes(done.state))break;
  }
  assert.equal(done.state,"ready",done.error);
  assert.equal(done.cutReview.done,true);
  assert.equal(done.shots.length,1);
  assert.deepEqual(done.requestSeconds,[5]);
  assert.deepEqual(calls,["shot_boundaries","remix_plan","edit","continuity_check"]);
});
