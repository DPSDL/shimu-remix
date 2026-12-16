import { remix } from "./remix.mjs";
import { labelShots } from "./kinetic.mjs";
export const versions = ["正面亮相", "细节观察", "提问互动"];
export function schedule(refs, products, count) {
  if (
    !refs.length ||
    !products.length ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > versions.length
  )
    throw Error("请添加参考片和商品图，并选择版本数");
  const jobs = [];
  for (let v = 0; v < count; v++)
    for (const [ref] of refs.entries())
      for (const [product] of products.entries())
        jobs.push({ ref, product, v, state: "pending" });
  return jobs;
}
export function planFor(batch, task) {
  const source = batch.refs[task.ref],
    pic = batch.products[task.product];
  const rhythm = { ...source.rhythm, variant: task.v };
  const p = remix(
    { ...source, cuts: rhythm.anchors },
    [pic],
    pic.title,
    pic.facts,
  );
  p.rhythm = rhythm;
  const opening = [pic.title, "近看" + pic.title, pic.title + "，你怎么选？"][
    task.v
  ];
  p.shots.forEach((s, i) => {
    s.productIndex = 0;
    if (i === 0) s.line = opening;
    else if (i === 1 && pic.facts)
      s.line = pic.facts.split(/[，,；;\n]/)[0].slice(0, 22);
    else if (rhythm.style === "palette")
      s.line =
        i >= 5 && i === p.shots.length - 1
          ? "哪一种最搭？"
          : ["橙色", "蓝色", "黄色", "绿色"][(i - 1 + task.v) % 4] +
            ["登场", "换个角度", "怎么样？"][task.v];
    else s.line = ["换个角度看", "再看一眼", "你的选择呢？"][task.v];
    s.action =
      [
        "正面中景平稳推近",
        "微距侧光扫过商品细节",
        "俯拍开场，环绕商品并缓慢拉远",
      ][task.v] +
      "。" +
      s.action;
  });
  return p;
}
export function applyPlan(p, plan) {
  if (plan) {
    p.adaptation = plan.summary;
    plan.shots.forEach(({ source, title, action, line }, i) =>
      Object.assign(p.shots[i], { source, title, action, line }),
    );
  }
  const lines = p.shots.map((s) => ({ line: s.line, action: s.action }));
  labelShots(p, p.name);
  for (const [i, s] of p.shots.entries()) {
    if (!i && p.rhythm.style === "palette") {
      s.caption = ["今天搭哪一色？", "细节，换个颜色", "你最爱哪种搭配？"][
        p.rhythm.variant
      ];
    }
    s.action = lines[i].action;
    if (plan || p.rhythm.style === "palette") s.line = lines[i].line;
    s.originalLine = s.line;
  }
  return p;
}
export function estimate(batch, tasks) {
  const out = { videos: tasks.length, gpt: 0, muse: 0, seconds: 0 };
  for (const t of tasks) {
    if (batch.model && !t.plan && !t.raw) out.gpt++;
    if (batch.audit && !t.audit) out.gpt++;
    if (batch.mode !== "muse" || t.raw) continue;
    for (const [i, s] of planFor(batch, t).shots.entries()) {
      if (t.clips?.[i]) continue;
      out.muse++;
      out.seconds += Math.max(5, Math.ceil(s.seconds));
    }
  }
  return out;
}
export function fileName(batch, t) {
  const clean = (s) => s.replace(/[^\p{L}\p{N}_-]/gu, "_").slice(0, 34);
  return (
    t.product +
    1 +
    "_" +
    clean(batch.products[t.product].title) +
    "/" +
    (t.ref + 1) +
    "_" +
    clean(batch.refs[t.ref].name.replace(/\.[^.]+$/, "")) +
    "/V" +
    (t.v + 1) +
    "_" +
    versions[t.v] +
    ".mp4"
  );
}
