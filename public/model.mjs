export const variants = ["A", "B", "C"];
export function shot(start, end, title = "新段落", action = "", line = "") {
  return {
    start,
    end,
    seconds: +(end - start).toFixed(3),
    title,
    action,
    line,
    source: "",
    proof: "",
    approved: false,
    locked: false,
    clip: null,
    voice: null,
  };
}
export function project(ref = null, drama = false) {
  let shots = ref
    ? ref.cuts.map((t, i) =>
        shot(t, ref.cuts[i + 1] ?? ref.duration, "段落 " + (i + 1)),
      )
    : [
        shot(
          0,
          5,
          "意外 · 门口的疑问",
          "夜雨刚停，公寓门前，朋友望向她的通勤包。",
          "又得把整个包倒出来？",
        ),
        shot(
          5,
          10,
          "转折 · 专属位置",
          "拉开内侧钥匙袋，镜头跟随手的动作。",
          "这次，给它留了个位子。",
        ),
        shot(
          10,
          16,
          "证明 · 一镜取出",
          "实拍连续取出钥匙，停在袋口和相邻空间。",
          "",
        ),
        shot(
          16,
          20,
          "收尾 · 选择分区",
          "从包的正面切到内部分区，定格。",
          "先看看里面怎么分。",
        ),
      ];
  const first = shots[0];
  const p = {
    id: crypto.randomUUID(),
    name: ref ? ref.name : "钥匙去哪了",
    drama,
    ref,
    brief: ref ? "" : "都市雨夜，通勤包内有独立钥匙袋，其他卖点待核实。",
    shots,
    branches: { A: {}, B: {}, C: {} },
    stats: { A: {}, B: {}, C: {} },
  };
  for (const k of variants) p.branches[k][0] = { ...first };
  if (!ref) {
    Object.assign(p.branches.B[0], {
      title: "痛点 · 翻包",
      action: "手忙脚乱地翻找，耳机掉在门垫上。",
      line: "每天回家都要翻一遍。",
    });
    Object.assign(p.branches.C[0], {
      title: "结果 · 钥匙出现",
      action: "特写，钥匙从内袋取出。",
      line: "我只换了一个放法。",
    });
  }
  return p;
}
export const view = (p, k) => p.shots.map((s, i) => p.branches[k][i] ?? s);
export function edit(p, k, i, patch, all = false) {
  let s = view(p, k)[i];
  if (s.locked && !("locked" in patch)) throw Error("请先解锁此镜头");
  if (all && variants.some((v) => view(p, v)[i].locked))
    throw Error("其他版本已锁定，请先解锁");
  let next = { ...s, ...patch };
  if (
    !Number.isFinite(next.seconds) ||
    next.seconds < 0.25 ||
    next.seconds > 600
  )
    throw Error("时长应在 0.25 到 600 秒之间");
  if (!("approved" in patch) && !("locked" in patch)) next.approved = false;
  if (all) {
    p.shots[i] = next;
    for (const v of variants) delete p.branches[v][i];
  } else p.branches[k][i] = next;
}
export function split(p, i, t) {
  const s = p.shots[i];
  if (
    !s ||
    !Number.isFinite(t) ||
    t - s.start < 0.25 ||
    s.end - t < 0.25 ||
    p.shots.length >= 100
  )
    throw Error("切点须在当前原片段内，左右至少各留 0.25 秒");
  const versions = variants.map((v) => view(p, v));
  if (versions.some((a) => a[i].locked)) throw Error("请先解锁所有版本的此段");
  const half = (x) => ({
    ...x,
    end: t,
    seconds: +(t - x.start).toFixed(3),
    approved: false,
  });
  const old = { ...p.branches };
  p.shots.splice(i, 1, half(s), shot(t, s.end, "新段落"));
  for (const [j, v] of variants.entries()) {
    p.branches[v] = {};
    for (const key in old[v]) {
      let n = +key;
      p.branches[v][n > i ? n + 1 : n] =
        n === i ? half(versions[j][n]) : old[v][n];
    }
  }
}
export function issues(s, drama) {
  return [
    !s.clip && "缺画面",
    s.clip?.duration && s.clip.duration + 0.04 < s.seconds && "画面过短",
    s.voice?.duration > s.seconds + 0.04 && "配音超时",
    !s.action.trim() && "缺画面描述",
    !drama && !s.proof.trim() && "缺商品依据或无商品说明",
    !s.approved && "待确认",
  ].filter(Boolean);
}
export function srt(items) {
  let time = 0,
    n = 0;
  const stamp = (t) =>
    new Date(Math.round(t * 1000))
      .toISOString()
      .slice(11, 23)
      .replace(".", ",");
  return items
    .map((s) => {
      let start = time;
      time += s.seconds;
      return s.line.trim()
        ? [++n, stamp(start) + " --> " + stamp(time), s.line, ""].join("\n")
        : "";
    })
    .filter(Boolean)
    .join("\n");
}
export function brief(p, k) {
  return [
    "你是短剧编剧。按下表逐段写原创脚本，保留节奏，勿复制台词或虚构事实。只返回 JSON 数组，每项含 title、action、line 三个字符串，顺序与数量保持不变。锁定段原样保留。",
    p.drama ? "纯短剧" : "剧情带货",
    p.brief,
    JSON.stringify(
      view(p, k).map(
        ({ title, seconds, source, action, line, proof, locked }) => ({
          title,
          seconds,
          source,
          action,
          line,
          proof,
          locked,
        }),
      ),
      null,
      2,
    ),
  ].join("\n");
}
export function applyScript(p, k, text) {
  const data = JSON.parse(text),
    items = view(p, k);
  if (
    !Array.isArray(data) ||
    data.length !== items.length ||
    data.some(
      (s) =>
        !s ||
        ["title", "action", "line"].some((key) => typeof s[key] !== "string"),
    )
  )
    throw Error("请检查剧本字段和段落数量");
  data.forEach(({ title, action, line }, i) => {
    if (!items[i].locked) edit(p, k, i, { title, action, line });
  });
}
export function merge(p, i) {
  if (i < 0 || i + 1 >= p.shots.length) throw Error("没有下一段");
  const data = variants.map((v) => view(p, v).slice(i, i + 2));
  if (data.flat().some((s) => s.locked || s.clip || s.voice))
    throw Error("请先解锁并移除两段的画面和配音");
  function combine(a, b) {
    const s = {
      ...a,
      end: b.end,
      seconds: +(a.seconds + b.seconds).toFixed(3),
      approved: false,
    };
    if (s.seconds > 600) throw Error("合并后时长超过限制");
    for (const key of ["title", "source", "line", "action", "proof"])
      s[key] = [a[key], b[key]].filter(Boolean).join(" · ");
    return s;
  }
  const merged = data.map((pair) => combine(...pair));
  p.shots.splice(i, 2, combine(...p.shots.slice(i, i + 2)));
  variants.forEach((v, n) => {
    const old = p.branches[v],
      next = {};
    for (const key in old) {
      let j = +key;
      if (j < i) next[j] = old[j];
      else if (j > i + 1) next[j - 1] = old[j];
    }
    if (old[i] || old[i + 1]) next[i] = merged[n];
    p.branches[v] = next;
  });
}
