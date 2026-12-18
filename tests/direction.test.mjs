import test from "node:test";
import assert from "node:assert/strict";
import { editDirection, scriptDirection, resolveIntent, swapCheck, rewriteRule } from "../direction.mjs";
import { tempoForCuts, soundtrack } from "../score.mjs";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
test("换主角与保留原人物分别由剧本和图片编辑共同约束", () => {
  assert.match(scriptDirection("product"), /商品图1中的成年模特/);
  assert.match(editDirection("2×2", "product"), /SAME adult model/);
  assert.match(editDirection("2×2", "product"), /supporting actors distinct/);
  assert.doesNotMatch(
    editDirection("2×2", "product"),
    /Keep the original identities/,
  );
  assert.match(
    editDirection("2×2", "original"),
    /Keep the original identities/,
  );
  assert.match(scriptDirection("original"), /反应/);
});
test("独立人像优先做主角，lead冲突自动纠正，只传模特图仍可换人，路人不换脸", () => {
  const base = { target: "换主角", style: "story", music: false };
  const solo = resolveIntent({ ...base, roles: ["product", "person"], lead: 2 }, 2);
  assert.equal(solo.independentLead, true);
  assert.match(editDirection("2×2", solo), /standalone portrait/);
  assert.match(editDirection("2×2", solo), /never supporting actors or bystanders/);
  // roles=[both,person] 而模型错选 lead=1：确定性纠正到独立人像，target 矛盾被声明压制
  const conflict = resolveIntent({ ...base, roles: ["both", "person"], lead: 1, target: "用图1模特换女主并换水" }, 2);
  assert.equal(conflict.lead, 2);
  assert.equal(conflict.independentLead, true);
  const prompt = editDirection("2×2", conflict);
  assert.match(prompt, /IMAGE 3 \(a standalone portrait\)/);
  assert.match(prompt, /target中与之矛盾的换脸表述一律忽略/);
  const modelOnly = resolveIntent({ ...base, roles: ["both"], lead: 1 }, 1);
  assert.equal(modelOnly.independentLead, false);
  assert.equal(modelOnly.lead, 1);
  assert.match(editDirection("2×2", modelOnly), /adult lead identity/);
  assert.match(scriptDirection("auto"), /lead优先选独立成年人物照/);
  assert.match(scriptDirection("auto"), /只传模特图仍可换人/);
  assert.match(scriptDirection("auto"), /背景路人的脸/);
});
test("结构化换品闸门：包含式改写放行，跨类残留拦截，无声明不笼统拒绝", () => {
  assert.match(scriptDirection("auto"), /禁止把source描述直接当新动作/);
  assert.match(rewriteRule, /每镜输出swap/);
  const shot = (over) => ({
    index: 1, title: "冲突", product: 1,
    source: "老板在办公室递出咖啡杯",
    action: "老板在办公室递出矿泉水",
    line: "喝口水再谈", startPose: "手持矿泉水", endPose: "递出矿泉水",
    swap: { from: "咖啡杯", to: "矿泉水", crossCategory: true },
    ...over,
  });
  // 共用场景词“办公室”与包含式改写“瓶盖”→“矿泉水瓶盖”必须通过
  assert.deepEqual(swapCheck({ shots: [shot()] }).bad, []);
  assert.deepEqual(swapCheck({ shots: [shot({
    source: "女人拧开瓶盖",
    action: "女人拧开矿泉水瓶盖", startPose: "手持矿泉水瓶", endPose: "瓶盖打开",
    swap: { from: "瓶盖", to: "矿泉水瓶盖", crossCategory: true },
  })] }).bad, []);
  // 跨类换品仍演旧商品：识别错配
  const stale = swapCheck({ shots: [shot({
    source: "男子拿咖啡杯",
    action: "他端起拿铁继续拉花", line: "拉花好看", startPose: "手持咖啡杯", endPose: "举杯",
    swap: { from: "咖啡杯", to: "矿泉水", crossCategory: true },
  })] });
  assert.equal(stale.bad.length, 1);
  assert.match(stale.bad[0].reasons.join(), /咖啡杯|矿泉水/);
  // 同品类换品牌：from 残留不算错（crossCategory=false），但 to 必须出现
  assert.deepEqual(swapCheck({ shots: [shot({
    action: "递出新品牌咖啡杯", startPose: "手持咖啡杯",
    swap: { from: "咖啡杯", to: "咖啡杯", crossCategory: false },
  })] }).bad, []);
  // 无 swap 声明：进 unknown 待人工复核，不阻断也不声称已核验
  const noDecl = swapCheck({ shots: [shot({ swap: undefined })] });
  assert.deepEqual(noDecl.bad, []);
  assert.deepEqual(noDecl.unknown, [1]);
});
test("台词不算画面证据：line含目标物不能替错误动作过关", () => {
  const shot = {
    index: 1, title: "冲突", product: 1,
    source: "老板在办公室递出咖啡杯",
    action: "他端起拿铁继续拉花", line: "喝矿泉水吧",
    startPose: "", endPose: "",
    swap: { from: "咖啡杯", to: "矿泉水", crossCategory: true },
  };
  const r = swapCheck({ shots: [shot] });
  assert.equal(r.bad.length, 1);
  assert.match(r.bad[0].reasons.join(), /未见目标物「矿泉水」/);
});
test("compat声明：明确不兼容拦截，未知/缺证据只标记，老记录无compat不误伤", () => {
  const base = {
    index: 1, title: "演示", product: 1,
    source: "男子拉花", action: "拧开矿泉水瓶开始拉花", line: "",
    startPose: "手持矿泉水瓶", endPose: "举杯",
    swap: { from: "咖啡杯", to: "矿泉水", crossCategory: true },
  };
  // 动作物理不可行，导演自declare no：即使to出现在画面字段也拦截
  const no = swapCheck({ shots: [{ ...base, compat: { status: "no", basis: "矿泉水无法拉花" } }] });
  assert.equal(no.bad.length, 1);
  assert.match(no.bad[0].reasons.join(), /不兼容/);
  // yes且有依据：放行且不进证据不足名单
  const yes = swapCheck({ shots: [{ ...base, action: "拧开矿泉水瓶喝水", compat: { status: "yes", basis: "瓶装水可拧盖饮用" } }] });
  assert.deepEqual(yes.bad, []);
  assert.deepEqual(yes.compatUnknown, []);
  // unknown（空镜/商品未出镜）与yes但无依据：只标记待复核，不阻断
  const cutaway = swapCheck({ shots: [{ ...base, compat: { status: "unknown", basis: "" } }] });
  assert.deepEqual(cutaway.bad, []);
  assert.deepEqual(cutaway.compatUnknown, [1]);
  const noBasis = swapCheck({ shots: [{ ...base, compat: { status: "yes", basis: " " } }] });
  assert.deepEqual(noBasis.bad, []);
  assert.deepEqual(noBasis.compatUnknown, [1]);
  // 老记录：完全没有compat字段，只标记，不影响原有放行
  const legacy = swapCheck({ shots: [base] });
  assert.deepEqual(legacy.bad, []);
  assert.deepEqual(legacy.compatUnknown, [1]);
  assert.match(rewriteRule, /每镜另输出compat/);
});
test("配乐覆盖整条时间轴，规则快切落在节拍上，原声不混入合成音乐", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "shimu-score-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const shots = [0, 18, 36, 54, 72].map((from) => ({ from }));
  const grid = tempoForCuts(shots);
  assert.equal(grid.bpm, 100);
  const filters = await soundtrack({ sound: "beat", shots }, {}, dir, 90);
  assert.ok(filters.some((x) => x.includes("amix")));
  const pcm = await readFile(join(dir, "score.pcm"));
  assert.equal(pcm.length, 48000 * 3 * 4);
  assert.ok(pcm.some((x) => x));
  assert.deepEqual(await soundtrack({ sound: "natural" }, {}, dir, 90), []);
  const h = {
    media: (id) => id,
    input: (id) => ["-i", id],
    probe: async () => ({ streams: [{ codec_type: "audio" }] }),
  };
  const source = await soundtrack(
    { video: "ref", sound: "source" },
    h,
    dir,
    90,
  );
  assert.ok(source.includes("1:a:0"));
  assert.ok(!source.some((x) => x.includes("amix")));
});
test("无损归一：明确的替换指令改写为最终形态，真实残留仍拦截，不猜不硬编码", async () => {
  const { normalizeSwap } = await import("../direction.mjs");
  assert.match(rewriteRule, /替换完成后的可见画面/);
  assert.match(rewriteRule, /禁止出现「替换」/);
  const shot = (over) => ({
    index: 1, action: "老板将绿杯替换为农夫山泉矿泉水，桌面固定位置",
    startPose: "把绿杯换成农夫山泉矿泉水后静置桌面", endPose: "农夫山泉矿泉水静置桌面",
    source: "桌上有绿杯", swap: { from: "绿杯", to: "农夫山泉矿泉水", crossCategory: true },
    compat: { status: "yes", basis: "瓶装水可静置桌面" }, ...over,
  });
  const plan = { shots: [shot()] };
  assert.deepEqual(normalizeSwap(plan), [1]);
  assert.ok(!plan.shots[0].action.includes("绿杯"));
  assert.ok(!plan.shots[0].startPose.includes("绿杯"));
  assert.deepEqual(swapCheck(plan).bad, []);
  // 无声明或from=to不动；含糊残留不归一、仍被严格闸门拦截
  const vague = { shots: [shot({ action: "老板拿起绿杯旁的农夫山泉矿泉水", startPose: "手持农夫山泉矿泉水", swap: { from: "", to: "农夫山泉矿泉水", crossCategory: false } })] };
  assert.deepEqual(normalizeSwap(vague), []);
  assert.equal(swapCheck(vague).bad.length, 0); // from空无残留断言，画面审片兜底
  const real = { shots: [shot({ action: "老板端起绿杯喝水", startPose: "手持绿杯", swap: { from: "绿杯", to: "农夫山泉矿泉水", crossCategory: true } })] };
  assert.deepEqual(normalizeSwap(real), []);
  assert.equal(swapCheck(real).bad.length, 1);
});
test("物品名按字面量归一：正则元字符不再漏改写、不抛错、$插值不回填原物", async () => {
  const { normalizeSwap } = await import("../direction.mjs");
  const mk = (from, to, action, cross = true) => ({
    shots: [{ index: 1, action, startPose: "手持" + to, endPose: to + "静置桌面",
      swap: { from, to, crossCategory: cross },
      compat: { status: "yes", basis: "瓶装水可静置" } }],
  });
  // 括号/加号/方括号名字：合法指令按字面命中，不再误拦或抛 Invalid regular expression
  for (const name of ["水(小瓶)", "水+", "水[", "水(", "a.b"]) {
    const p = mk(name, "矿泉水", "老板将" + name + "替换为矿泉水");
    assert.deepEqual(normalizeSwap(p), [1], name);
    assert.equal(p.shots[0].action, "老板矿泉水");
    assert.deepEqual(swapCheck(p).bad, []);
  }
  // to 含 $&：函数替换保持字面量，同品类场景不得回填原物绕过闸门
  const dollar = mk("可乐", "$&矿泉水", "店员把可乐换成$&矿泉水", false);
  assert.deepEqual(normalizeSwap(dollar), [1]);
  assert.equal(dollar.shots[0].action, "店员$&矿泉水");
  assert.ok(!dollar.shots[0].action.includes("可乐"));
  assert.deepEqual(swapCheck(dollar).bad, []);
  // to 含 $'：不得吞掉或复制后文
  const tail = mk("可乐", "水$'尾", "店员把可乐换成水$'尾，随后微笑", false);
  normalizeSwap(tail);
  assert.equal(tail.shots[0].action, "店员水$'尾，随后微笑");
  // 名字互为前缀时仍只匹配完整声明短语，普通文本不动
  const plain = mk("水", "矿泉水", "水杯放在矿泉水旁边", false);
  assert.deepEqual(normalizeSwap(plain), []);
  assert.equal(plain.shots[0].action, "水杯放在矿泉水旁边");
});

test("同品类换品拦截明确共存，排除否定、名称互含和同名", () => {
  function check(action, from = "绿杯", to = "水瓶") {
    return swapCheck({ shots: [{ index: 1, action, swap: { from, to, crossCategory: false } }] }).bad.length;
  }
  assert.equal(check("桌上有绿杯和水瓶"), 1);
  assert.equal(check("没有拿起绿杯，旁边有水瓶"), 1);
  assert.equal(check("没有绿杯，只有水瓶"), 0);
  assert.equal(check("绿杯已消失，水瓶在桌上"), 0);
  assert.equal(check("没有绿杯，水瓶旁又放了绿杯"), 1);
  assert.equal(check("端起矿泉水瓶", "水瓶", "矿泉水瓶"), 0);
  assert.equal(check("桌上有水瓶", "水瓶"), 0);
});
