// Flexible episodes share the existing 30 fps renderer. Generate content, not
// timestamps: the server derives every boundary from the dialogue and actions.
import { sciencePlan } from "./ai.mjs";
const str = { type: "string" },
  integer = { type: "integer" };
const obj = (properties) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const shot = obj({ role: str, line: str, action: str, camera: str, sfx: str });
const schema = obj({
  ideas: { type: "array", items: str },
  choice: str,
  title: str,
  setting: str,
  experiment: str,
  topic: integer,
  seconds: integer,
  shots: { type: "array", items: shot },
});
const text = (s) => (typeof s === "string" ? s.trim() : "");
const chars = (s) => Array.from(s.replace(/[\p{P}\p{Z}\s]/gu, "")).length;
const unsafe =
  /[%％￥¥]|百分之|拍一发|买一送|\d+\s*[元块]|包治|根治|全网最低|绝对有效|临床证实/;
export const durations = ["auto", 15, 30, 60];
export class DraftError extends Error {
  constructor(reason, index = 0) {
    super(reason);
    this.index = index;
  }
}
export function scheduleDraft(raw, info, duration) {
  const seconds = duration === "auto" ? Number(raw?.seconds) : duration;
  if (![15, 30, 60].includes(seconds))
    throw new DraftError("请从15、30、60秒中选择时长");
  const max = Math.min(24, Math.ceil(seconds / 1.5));
  if (
    !Array.isArray(raw?.shots) ||
    raw.shots.length < 2 ||
    raw.shots.length > max
  )
    throw new DraftError("请按剧情安排2至" + max + "个镜头");
  const shots = raw.shots.map((s, i) => {
    const action = text(s?.action),
      line = text(s?.line),
      role = text(s?.role);
    if (!action || action.length > 160)
      throw new DraftError("动作不能为空且不超过160字", i + 1);
    if (
      (!i && !line) ||
      (line &&
        (!chars(line) ||
          !["阿禾", "岚博士"].includes(role) ||
          line.length > 70))
    )
      throw new DraftError(
        "开场需有对白，有台词时须指定阿禾或岚博士，单句最多70字",
        i + 1,
      );
    const camera = text(s.camera) || "延续上一镜机位",
      sfx = text(s.sfx) || "环境声";
    if (unsafe.test([action, line, camera, sfx].join(" ")))
      throw new DraftError("请删除无依据的价格、量化效果或绝对承诺", i + 1);
    return { action, line, role, camera, sfx };
  });
  const title = text(raw.title) || info.name + "的日常疑问";
  const setting =
    text(raw.setting) || "室内自然光，阿禾在左，岚博士在右，同一张桌面";
  const experiment = text(raw.experiment);
  if (unsafe.test([title, setting, experiment].join(" ")))
    throw new DraftError("标题或场景中含有未经证实的承诺");
  let topic = Number(raw.topic);
  if (info.topics.length === 1) topic = 1;
  if (!Number.isInteger(topic) || !info.topics[topic - 1])
    throw new DraftError(
      "来源序号必须在1至" + info.topics.length + "之间，请核对引文",
    );
  const spoken = shots.filter((s) => s.line);
  if (new Set(spoken.map((s) => s.role)).size !== 2)
    throw new DraftError("请安排阿禾和岚博士双方参与对话");
  const weights = shots.map((s) => (s.line ? chars(s.line) + 2 : 5));
  const total = weights.reduce((a, b) => a + b, 0);
  // A 60s episode needs an exact 30s cut. Start the second half on a
  // speech boundary and let silent inserts stay with the preceding turn.
  let split = shots.length;
  if (seconds === 60) {
    let best = Infinity,
      sum = 0;
    for (let i = 1; i < shots.length; i++) {
      sum += weights[i - 1];
      const dist = Math.abs(total / 2 - sum);
      if (shots[i].line && dist < best) {
        split = i;
        best = dist;
      }
    }
  }
  const panels = [],
    dialogue = [];
  let from = 0;
  for (const [a, b] of [
    [0, split],
    [split, shots.length],
  ]) {
    if (a === b) continue;
    const base = from,
      span = (seconds === 60 ? 30 : seconds) * 30;
    if (
      shots
        .slice(a, b)
        .reduce((n, s) => n + s.action.length + s.camera.length + 34, 0) > 2000
    )
      throw new DraftError("每段动作与运镜过长，请简化为每镜合计60字以内");
    const sum = weights.slice(a, b).reduce((x, y) => x + y, 0);
    if (sum > (span / 30) * 7)
      throw new DraftError("对白过密，请精简或重新分配两段台词");
    let used = 0;
    for (let i = a; i < b; i++) {
      const s = shots[i],
        index = i + 1;
      used += weights[i];
      const to = base + Math.round((span * used) / sum);
      if (s.line)
        dialogue.push({ shot: index, role: s.role, line: s.line, from, to });
      panels.push({
        index,
        from,
        to,
        cue: s.line ? s.role + "说话" : "动作特写",
        phase: i === 0 ? "开场" : i === shots.length - 1 ? "收尾" : "讲解",
        action: s.action,
        camera: s.camera,
        sfx: s.sfx,
      });
      from = to;
    }
  }
  dialogue.forEach((t, i) => (t.to = dialogue[i + 1]?.from ?? seconds * 30));
  return {
    layout: "flex",
    title,
    setting,
    experiment,
    seconds,
    topic,
    source: info.topics[topic - 1],
    support: info.support || [],
    words: spoken.reduce((n, s) => n + chars(s.line), 0),
    dialogue,
    panels,
  };
}
export async function draft(j, h, identity, ask = sciencePlan) {
  const prior = j.draft;
  const issues = j.scriptIssues || [];
  const targets = new Set(issues.map((e) => e.index));
  const local =
    Array.isArray(prior?.shots) &&
    issues.length &&
    [...targets].every((i) => i > 0 && i <= prior.shots.length);
  const instructions =
    identity +
    "创作竖屏双人科普带货短剧。仅依据商品图可见信息和topics的原文，topic用从1开始的序号。紧扣商品本身的现象，真人阿禾带着误解开场，岚博士用简明原理反转，真人追问，再自然引导查看详情。商品按剧情自然出现，至少一次清楚展示同一商品，演示拿取、使用、放回时交代手和位置衔接，固定光线站位。牙膏场景右手拿管左手拿刷，刷牙时只让博士说话。单一场景，不要求实验，非实验的experiment写空串。不推测适用人群、配方、功效、价格，标签看不清就不展示或复述。不把科学原理冒充商品实测。" +
    (j.duration === "auto"
      ? "选30或60秒。一个反常识现象可用30秒；资料能支撑第二轮推理、演示与反转则用60秒，不能靠重复凑时长。"
      : "整片" + j.duration + "秒。") +
    "先写3个不同的生活痛点或反常识切入口放入ideas，choice写获选角度和原因，只展开获选的一稿。前三秒抛出具体矛盾，阿禾真的操作商品、观察、追问，岚博士像一个观察人类习惯的外星学者，用克制的吐槽和看得见的动作解释因果。不能只报术语，不能编造引文以外的机制。让观众先猜再揭晓，结尾用可执行的选购或使用细节回应开场，禁止用‘详情点开看’收尾。15秒5–8镜65–80字，30秒9–13镜135–170字，60秒18–24镜280–340字。动作简短具体，动作与运镜每镜合计不超过60字。每镜最多一个人说一句，role仅阿禾或岚博士，纯动作镜role与line写空串。首镜要有对白，两人都要说话。每秒约5字，60秒按前后各30秒均衡分配。" +
    (prior ? "修复列出的具体问题，保留正确内容。" : "") +
    (local
      ? "仅按targets升序返回替换镜头shots，数组一一对应，不得返回全稿。"
      : "");
  const indices = [...targets].sort((a, b) => a - b);
  const answer = await ask(
    j.model,
    "orbit_play",
    instructions,
    { info: j.info, prior, issues, targets: local ? indices : undefined },
    local ? obj({ shots: schema.properties.shots }) : schema,
    [await h.frame(j.photo)],
  );
  if (local) {
    if (answer?.shots?.length !== indices.length)
      throw new DraftError("局部改写数量不匹配，请保留原稿重新核对");
    indices.forEach((n, i) => (prior.shots[n - 1] = answer.shots[i]));
  } else j.draft = answer;
  const play = scheduleDraft(j.draft, j.info, j.duration);
  if (j.duration === "auto" && play.seconds === 15)
    throw new DraftError("自动模式请按内容选30或60秒，补足追问、解释和演示");
  if (
    !local &&
    (!Array.isArray(answer.ideas) ||
      new Set(answer.ideas.map(text).filter(Boolean)).size < 3 ||
      !text(answer.choice))
  )
    throw new DraftError("给出三个不同切入点和选题理由");
  return play;
}

// Separate model call. The editor sees the script and its evidence, not the writer's rationale.
const criteria = {
  hook: "前三秒矛盾",
  interaction: "人物交锋与追问",
  explanation: "原理与反转",
  demo: "商品使用",
  ending: "结尾回扣",
};
const assessment = obj({
  summary: str,
  ...Object.fromEntries(
    Object.keys(criteria).map((key) => [
      key,
      obj({ pass: { type: "boolean" }, reason: str, index: integer }),
    ]),
  ),
});
export async function editorialReview(j, ask = sciencePlan) {
  const p = j.play;
  const [shots, words] = { 15: [5, 60], 30: [9, 125], 60: [18, 260] }[
    p.seconds
  ];
  if (p.panels.length < shots || p.words < words) {
    return [
      {
        index: 0,
        reason:
          p.seconds +
          "秒稿仅" +
          p.panels.length +
          "镜、" +
          p.words +
          "字，请至少写" +
          shots +
          "镜、" +
          words +
          "字。增加有信息的追问、动作和原理，禁止重复。",
      },
    ];
  }
  const result = await ask(
    j.model,
    "orbit_editor",
    "你是独立的短剧编审。按真实观众能否看懂、愿不愿继续看逐项判定，不因事实正确就通过。hook前三秒有具体生活困扰或反差；interaction真人追问改变剧情、外星博士有辨识度，避免轮流念说明；explanation用引文支持的因果、类比或可见示意回答了为什么，不能只报术语；demo真人实际操作或展示商品的相关使用细节，不能只拿起摆回；ending解决开头疑问并自然衔接商品，禁止空泛喊点详情。依据时长调整复杂度，不能要求补充无来源的功效。每项pass为是否达标，reason给出具体依据或可执行改法，index为问题镜号，涉及全稿或通过写0。summary一句中文总体意见。",
    { product: j.info.name, claims: j.info.claims, play: p },
    assessment,
  );
  if (!text(result?.summary)) throw Error("编剧审核未返回结论");
  const notes = [];
  for (const [key, label] of Object.entries(criteria)) {
    const item = result[key];
    if (
      typeof item?.pass !== "boolean" ||
      !text(item.reason) ||
      !Number.isInteger(item.index) ||
      item.index < 0 ||
      item.index > p.panels.length
    )
      throw Error("编剧审核结果不完整，请核对后继续");
    if (!item.pass)
      notes.push({ index: item.index, reason: label + "：" + item.reason });
  }
  j.editorNote = (notes.length ? "待改写 · " : "已通过 · ") + result.summary;
  if (!notes.length && j.draft?.ideas)
    j.creative = { ideas: j.draft.ideas.slice(0, 3), choice: j.draft.choice };
  return notes;
}
