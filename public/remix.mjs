import { project, variants } from "./model.mjs";
// Split long takes only if the detector found no scene boundary.
export function remix(ref, goods, title, claims) {
  if (!goods.length || goods.length > 8) throw Error("请上传 1–8 张同款商品图");
  const longTake = ref.cuts.length === 1 && ref.duration >= 3;
  const count = Math.min(
    8,
    Math.max(2, goods.length, Math.round(ref.duration / 4)),
  );
  const cuts = longTake
    ? Array.from(
        { length: count },
        (_, n) => +((n * ref.duration) / count).toFixed(3),
      )
    : ref.cuts;
  const p = project({ ...ref, cuts });
  p.ref = ref;
  p.products = goods;
  p.name = title || "商品短片 · " + ref.name.replace(/\.[^.]+$/, "");
  p.brief = [title, claims].filter(Boolean).join("，");
  const facts = claims
    .split(/[，,；;\n]/)
    .map((x) => x.trim())
    .filter(Boolean);
  const lines = [title, ...facts].filter(Boolean);
  p.shots.forEach((s, i) => {
    const last = i === p.shots.length - 1,
      index = i % goods.length;
    s.title = !i
      ? "开场 · 商品亮相"
      : last
        ? "收尾 · 商品定格"
        : "展示 · 细节 " + i;
    s.source = (longTake ? "长镜头等分" : "参考片段") + " " + (i + 1);
    s.action =
      (i % 3 === 1 ? "靠近商品，突出局部细节" : "正面展示商品，保留完整外观") +
      "。参考商品图 " +
      (index + 1) +
      "。";
    s.line = lines[i] || (last ? title : "");
    s.clip = goods[index];
    s.proof = claims
      ? "用户填写，待核对：" + claims
      : "商品图 " + (index + 1) + "，待核对";
  });
  for (const v of variants) p.branches[v] = { 0: { ...p.shots[0] } };
  return p;
}
