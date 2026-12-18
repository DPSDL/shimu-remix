import { summary } from "./pace.mjs";
import { timing, presenter, stages } from "./alien.mjs";
export const angles = [
  "误会反转",
  "生活痛点",
  "结果前置",
  "细节观察",
  "人物对话",
  "限时挑战",
  "第一人称",
  "无声叙事",
];
export function beats(seconds) {
  return {
    15: [3, 4, 5, 3],
    20: [3, 5, 8, 4],
    30: [3, 6, 8, 8, 5],
    45: [3, 7, 8, 10, 10, 7],
  }[seconds];
}
export function review(script, seconds, facts, ban, scene, host, pace) {
  const { cast } = presenter(host);
  const alien = scene === "alien";
  const notes = [];
  if (alien && pace)
    try {
      const { count, min, max, note } = summary(script.shots, host, pace);
      if (count < min || count > max) notes.push(note + "，可精修调整节奏");
    } catch (e) {
      notes.push(e.message);
    }
  const restricted = ban
    .split(/[，,、；;\n]/)
    .map((v) => v.trim())
    .filter(Boolean);
  const seen = new Set();
  script.shots.forEach((s, i) => {
    const limit = Math.min(26, (alien ? timing : beats(seconds))[i] * 5);
    const prefix = "镜头 " + (i + 1) + " · ";
    const content = [s.action, s.line, s.evidence].join(" ");
    if (alien) {
      if (!s.line.trim()) notes.push(prefix + "缺少" + cast[i] + "的对白");
      if (i === 3 && s.evidence !== "科普资料")
        notes.push(prefix + "请标注科普资料并对照出处核验");
      if (i === 5 && (!s.evidence.trim() || !facts.includes(s.evidence)))
        notes.push(prefix + "演示需摘录商品依据");
    }
    if (!s.action.trim()) notes.push(prefix + "缺少画面描述");
    if (!pace && [...s.line.replace(/\s/g, "")].length > limit)
      notes.push(prefix + "对白偏长，建议不超过 " + limit + " 字");
    if (
      s.evidence &&
      !facts.includes(s.evidence) &&
      !(alien && s.evidence === "科普资料") &&
      !["无", "外观", "商品图"].includes(s.evidence)
    )
      notes.push(prefix + "核对依据“" + s.evidence + "”");
    if (restricted.some((x) => content.includes(x)))
      notes.push(prefix + "包含禁用表达");
    if (s.line && seen.has(s.line)) notes.push(prefix + "对白重复");
    seen.add(s.line);
    const risk = content.match(
      /吸水|防漏|零残留|轻盈|舒适|防水|防晒|抗菌|降噪|无损|持久|续航|耐用|透气|真皮|纯棉|第一名|销量|全网|限时|免费|包邮|[0-9]+(?:\.[0-9]+)?(?:元|折|小时|克|天|%)/g,
    );
    if (risk?.some((x) => !facts.includes(x)))
      notes.push(prefix + "有待核实的卖点");
  });
  return notes;
}
export function markdown(batch) {
  const { cast } = presenter(batch.spec.host ?? "cafe");
  const { name, claims, audience, seconds, ban, scene, knowledge, source } =
    batch.spec;
  const alien = scene === "alien";
  return [
    "# " + (name || "商品") + " · 剧本选集",
    "受众 " +
      (audience || "未指定") +
      (batch.spec.auto ? "　图片识别（待核对） " : "　已确认事实 ") +
      (claims || "仅参考商品外观") +
      "　禁用 " +
      (ban || "无"),
    ...(alien
      ? [
          "地球小事调查局 · 店主阿禾 / 外星讲解员" + cast[1],
          ...(batch.spec.auto
            ? []
            : ["科普资料　" + knowledge, "出处（需人工核对）　" + source]),
          "实拍前确认商品规格和演示效果，勿用模拟画面冒充实测。",
        ]
      : []),
    ...batch.scripts
      .filter((s) => s.selected)
      .map((s) => {
        let t = 0;
        const notes = review(
          s,
          seconds,
          claims,
          ban,
          scene,
          batch.spec.host ?? "cafe",
          s.pace || batch.spec.pace,
        );
        return [
          "## " + s.title + " · " + s.angle + " · " + s.model,
          s.idea,
          ...(s.topic
            ? [
                "科普知识　" + s.topic.fact,
                "AI 复核摘录（仅支持知识点）　" + s.topic.quote,
                "来源　" +
                  s.topic.title +
                  "　" +
                  s.topic.url +
                  "　" +
                  s.topic.checked,
              ]
            : []),
          ...s.shots.map((shot, n) => {
            let a = t;
            t += (alien ? timing : beats(seconds))[n];
            return (
              "### " +
              a +
              "–" +
              t +
              " 秒" +
              (alien ? " · " + stages[n] : "") +
              "\n\n" +
              shot.action +
              "\n\n" +
              ((s.pace || batch.spec.pace) && shot.line.includes("：")
                ? "对白"
                : alien
                  ? cast[n]
                  : "对白") +
              "　" +
              (shot.line || "留白") +
              "\n\n依据　" +
              (shot.evidence || "无")
            );
          }),
          notes.length
            ? "待核对　" + notes.join(" / ")
            : "发布前请人工核对商品与画面。",
        ].join("\n\n");
      }),
  ].join("\n\n");
}
