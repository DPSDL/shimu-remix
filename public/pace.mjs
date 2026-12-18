import { presenter, timing } from "./alien.mjs";

export const modes = {
  natural: ["自然剧情", 110, 140],
  sales: ["快节奏带货", 150, 180],
  dense: ["爆款密集科普", 180, 210],
  rapid: ["极速吐槽", 210, 230],
};
export const defaultMode = "dense";
export const lengthOf = (s) => (s.match(/[\p{L}\p{N}]/gu) || []).length;

export function dialogue(line, i, host) {
  const { cast, name } = presenter(host);
  const rows = line.split(/\r?\n|｜|\|/).filter((s) => s.trim());
  if (!rows.length || rows.length > 3) throw Error("每镜需要 1–3 句对白");
  return rows.map((row) => {
    const match = row.trim().match(/^([^：:]{1,8})[：:]\s*(.*)$/);
    const speaker = match ? match[1].trim() : cast[i],
      text = (match ? match[2] : row).trim();
    if (
      !cast.includes(speaker) ||
      (!match && rows.length > 1) ||
      /(阿禾|芽宝|歪歪|咕探|岚博士)[：:]/.test(text)
    )
      throw Error("请用阿禾：或" + name + "：开头，换人请换行");
    if (!lengthOf(text)) throw Error("缺少对白");
    return { speaker, text };
  });
}

export function chunks(text) {
  const out = [];
  let chars = [...text];
  while (chars.length > 16) {
    let n = Math.min(14, Math.ceil(chars.length / 2));
    for (let j = Math.min(15, chars.length - 5); j >= 4; j--)
      if (/[，。！？、；：…,.!?]/.test(chars[j])) {
        n = j + 1;
        break;
      }
    while (chars[n] && /[，。！？、；：…,.!?]/.test(chars[n])) n++;
    if (
      !lengthOf(chars.slice(0, n).join("")) ||
      !lengthOf(chars.slice(n).join(""))
    )
      throw Error("请精简连续标点");
    out.push(chars.splice(0, n).join(""));
  }
  if (chars.length) out.push(chars.join(""));
  return out;
}

export function summary(shots, host, mode) {
  if (!Object.hasOwn(modes, mode)) throw Error("未知口播模式");
  const [label, min, max] = modes[mode];
  const parts = shots.map((s, i) => {
    try {
      const turns = dialogue(s.line, i, host);
      if (
        s.line.length > 120 ||
        turns.reduce((n, t) => n + lengthOf(t.text), 0) > 64
      )
        throw Error("单镜最多 64 字");
      return turns;
    } catch (e) {
      throw Error("第 " + (i + 1) + " 镜 · " + e.message);
    }
  });
  const turns = parts.flat();
  const count = turns.reduce((n, t) => n + lengthOf(t.text), 0);
  const note =
    count < min
      ? "距目标还差 " + (min - count) + " 字"
      : count > max
        ? "超出目标 " + (count - max) + " 字"
        : "字数达标";
  return {
    count,
    parts,
    turns: turns.length,
    min,
    max,
    label,
    note,
    rate: (count / 30).toFixed(1),
  };
}

export function writingGuide(host, mode) {
  const [label, min, max] = modes[mode],
    p = presenter(host);
  const targets = timing.map((t) => Math.round(((min + max) * t) / 60));
  return (
    p.identity +
    p.name +
    "的风格是" +
    p.style +
    "。固定栏目《地球小事调查局》。30秒8镜，" +
    label +
    "，净口播" +
    min +
    "到" +
    max +
    "字，不计标点和说话人。各镜目标字数依次为" +
    targets.join("、") +
    "。全片12至18句短对白，每镜1至3句，最多64字。line 每句以阿禾：或" +
    p.name +
    "：开头，用换行分隔，允许同一人跨镜继续讲。阿禾代表真人观众，质疑、追问和试用。外星人讲解，用抢答、反问、具体对比推进，避免填充词。首镜让商品入画，前三镜设疑并同框观察，第四镜由外星人用生活化比喻解释给定知识，evidence填科普资料。第五镜引出麻烦，第六镜演示商品可见结构，evidence逐字摘录商品依据。第七镜回扣笑点，末镜给具体选购提示。不可从原理推导商品功效，不编造其他知识或实测结果。"
  );
}
