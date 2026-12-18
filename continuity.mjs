// Each chain is one uninterrupted take. Different camera angles can run concurrently.
// Lossless cleanup only: trim whitespace on text fields. Values are never
// invented; empty or over-limit fields still fail with shot number and field.
export function linkShots(j) {
  const scenes = new Map();
  const limits = { cast: 180, setting: 180, startPose: 180, endPose: 180 };
  j.shots.forEach((s, i) => {
    const p = j.plan.shots[i],
      prev = j.plan.shots[i - 1];
    for (const k of Object.keys(limits))
      if (typeof p[k] === "string") p[k] = p[k].trim();
    const bad = [];
    if (!["continue", "cut", "scene"].includes(p.link)) bad.push("link");
    if (
      !Number.isInteger(p.scene) ||
      p.scene < 1 ||
      p.scene > j.shots.length
    )
      bad.push("scene");
    for (const [k, max] of Object.entries(limits))
      if (typeof p[k] !== "string" || !p[k] || p[k].length > max)
        bad.push(k + (typeof p[k] === "string" && p[k].length > max ? "超" + max + "字" : "为空"));
    if (bad.length)
      throw Error(
        "场景或动作衔接信息不完整（镜" + (i + 1) + "：" + bad.join("、") + "），请检查分镜",
      );
    const same = prev && prev.scene === p.scene;
    const link = !same
      ? "scene"
      : p.link === "continue" &&
          !s.detectedCut &&
          prev.cast === p.cast &&
          prev.product === p.product
        ? "continue"
        : "cut";
    if (!scenes.has(p.scene)) scenes.set(p.scene, p.setting);
    s.flow = {
      scene: p.scene,
      link,
      cast: p.cast,
      setting: scenes.get(p.scene),
      start: p.startPose,
      end: p.endPose,
    };
  });
}
export function chains(shots, j) {
  const long = j?.videoModel === "muse-video-2.0";
  const result = [];
  for (const [index, s] of shots.entries()) {
    const prev = shots[index - 1]?.flow;
    const reverse =
      long &&
      j.intent?.style === "story" &&
      s.flow?.link === "cut" &&
      prev?.scene === s.flow.scene;
    if (!index || (!reverse && s.flow?.link !== "continue")) result.push([]);
    const take = result.at(-1);
    if (
      !take.length ||
      take.at(-1).frames + s.frames > (long ? 900 : 150) ||
      (long
        ? groupAction(j, { ...take.at(-1), items: [...take.at(-1).items, s] })
            .length > 2000
        : take.at(-1).items.length >= 3)
    )
      take.push({ index, frames: 0, items: [] });
    const group = take.at(-1);
    group.items.push(s);
    group.frames += s.frames;
  }
  return result;
}
export function groupAction(j, group) {
  const f = group.items[0].flow;
  const anchor = f ? "同一场景：" + f.setting + "。人物：" + f.cast + "。" : "";
  if (j.intent?.style === "story") {
    return (
      anchor +
      "按照剧情次序自然控制节奏，允许反打与特写，禁止念出动作说明。\n" +
      group.items
        .map((s, k) => {
          const p = j.plan.shots[group.index + k];
          return (
            (s.flow?.link === "cut" ? "转至" : "") +
            (s.flow?.cast || "") +
            "：" +
            p.action.slice(0, 260) +
            (p.line ? " 台词：" + p.line : "")
          );
        })
        .join("\n")
    );
  }
  let t = 0;
  return (
    anchor +
    group.items
      .map((s, k) => {
        const plan = j.plan.shots[group.index + k],
          start = t;
        t +=
          (s.frames / 30) *
          (j.videoModel === "muse-video-2.0"
            ? 1
            : Math.min(1.25, 150 / group.frames));
        return (
          start.toFixed(2) +
          "–" +
          t.toFixed(2) +
          "秒：" +
          (s.flow
            ? s.flow.start.slice(0, 65) + " → " + s.flow.end.slice(0, 65) + "。"
            : "") +
          plan.action.slice(0, 260) +
          (plan.line && j.sound !== "source"
            ? " 角色自然说出：" + plan.line.slice(0, 90)
            : "")
        );
      })
      .join("\n")
  );
}
export function checkWarnings(list, count) {
  if (
    !Array.isArray(list) ||
    list.length > count * 4 ||
    list.some(
      (v) =>
        !Number.isInteger(v.index) ||
        v.index < 1 ||
        v.index > count ||
        typeof v.reason !== "string" ||
        !v.reason.trim() ||
        v.reason.length > 300 ||
        // "unverified" means evidence was insufficient, not a confirmed defect.
        // Legacy records without kind stay confirmed so old behaviour is kept.
        (v.kind !== undefined && !["confirmed", "unverified"].includes(v.kind)),
    )
  )
    throw Error("连续性质检结果无效");
  return list;
}
export function clipTime(s, atEnd = false) {
  const c = s.clip;
  const rate = Math.min(
    c.realtime ? 1 : 1.25,
    c.duration / ((c.groupFrames || s.frames) / 30),
  );
  const t = (((c.offset || 0) + (atEnd ? s.frames - 1 : 0)) / 30) * rate;
  return Math.max(0, Math.min(c.duration - 0.08, t));
}
export async function nextSeed(s, prev, h, id) {
  if (s.flow?.link !== "continue") return s.anchor;
  if (!prev?.clip) throw Error("上一段尚未完成，不能跳过动作衔接");
  if (s.seed && s.seedFrom === prev.clip.id) return s.seed;
  await h.run("ffmpeg", [
    "-v",
    "error",
    "-ss",
    String(clipTime(prev, true)),
    ...h.input(h.media(prev.clip.id)),
    "-frames:v",
    "1",
    "-q:v",
    "2",
    h.media(id),
  ]);
  s.seed = id;
  s.seedFrom = prev.clip.id;
  return id;
}
