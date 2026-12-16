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
export function review(script, seconds, facts, ban) {
  const notes = [];
  const restricted = ban
    .split(/[，,、；;\n]/)
    .map((v) => v.trim())
    .filter(Boolean);
  const seen = new Set();
  script.shots.forEach((s, i) => {
    const limit = Math.min(26, beats(seconds)[i] * 5);
    const prefix = "镜头 " + (i + 1) + " · ";
    const content = [s.action, s.line, s.evidence].join(" ");
    if (!s.action.trim()) notes.push(prefix + "缺少画面描述");
    if ([...s.line.replace(/\s/g, "")].length > limit)
      notes.push(prefix + "对白偏长，建议不超过 " + limit + " 字");
    if (
      s.evidence &&
      !facts.includes(s.evidence) &&
      !["无", "外观", "商品图"].includes(s.evidence)
    )
      notes.push(prefix + "核对依据“" + s.evidence + "”");
    if (restricted.some((x) => content.includes(x)))
      notes.push(prefix + "包含禁用表达");
    if (s.line && seen.has(s.line)) notes.push(prefix + "对白重复");
    seen.add(s.line);
    const risk = content.match(
      /轻盈|舒适|防水|防晒|抗菌|降噪|无损|持久|续航|耐用|透气|真皮|纯棉|第一名|销量|全网|限时|免费|包邮|[0-9]+(?:\.[0-9]+)?(?:元|折|小时|克|天|%)/g,
    );
    if (risk?.some((x) => !facts.includes(x)))
      notes.push(prefix + "有待核实的卖点");
  });
  return notes;
}
export function markdown(batch) {
  const { name, claims, audience, seconds, ban } = batch.spec;
  return [
    "# " + (name || "商品") + " · 剧本选集",
    "受众 " +
      (audience || "未指定") +
      "　已确认事实 " +
      (claims || "仅参考商品外观") +
      "　禁用 " +
      (ban || "无"),
    ...batch.scripts
      .filter((s) => s.selected)
      .map((s) => {
        let t = 0;
        const notes = review(s, seconds, claims, ban);
        return [
          "## " + s.title + " · " + s.angle + " · " + s.model,
          s.idea,
          ...s.shots.map((shot, n) => {
            let a = t;
            t += beats(seconds)[n];
            return (
              "### " +
              a +
              "–" +
              t +
              " 秒\n\n" +
              shot.action +
              "\n\n对白　" +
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
