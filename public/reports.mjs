// Public projection for a single shared workspace. Never include provider tokens,
// raw requests, auth headers, task IDs, or private error responses in a work.
export function productionNotes(j) {
  const p = j.project,
    input = j.input;
  if (!input?.source) return j.notes;
  const plan = p?.adaptation;
  return {
    name: j.name,
    model: input.model || "模板编排",
    video: input.source.id,
    photos: input.pics.map((x) => x.id),
    duration: input.source.duration,
    cuts: input.source.cuts.length,
    mode: j.mode,
    summary: plan?.summary,
    warnings: plan?.warnings,
    shots: (p?.shots || []).map((s, i) => ({
      start: s.start,
      end: s.end,
      source: s.source,
      title: s.title,
      action: s.action,
      line: s.line,
      caption: s.caption,
      product: s.productIndex + 1,
      sampled: plan?.sampled?.includes(i + 1),
      clip:
        s.clip?.kind === "video" ||
        (j.mode === "muse-video" && i < j.done && !s.filled)
          ? s.clip?.id
          : undefined,
      prompt: s.prompt,
      stage: s.filled
        ? "商品图补齐"
        : j.mode !== "muse-video"
          ? "已编排"
          : i < j.done
            ? "已生成"
            : i === j.done && j.failed
              ? "失败"
              : s.prompt
                ? "已准备请求"
                : "等待生成",
    })),
  };
}
export function matchNotes(j) {
  return {
    name: j.name,
    model: j.model,
    video: j.video,
    photos: j.photos,
    mode: "match",
    sound: j.sound,
    duration: j.duration,
    summary: j.plan?.summary,
    warnings: j.plan?.warnings,
    shots: j.shots.map((s, i) => {
      const plan = j.plan?.shots[i];
      return {
        start: s.from / 30,
        end: (s.from + s.frames) / 30,
        source: plan?.source,
        title: plan?.title,
        flow: s.flow,
        seed: s.seed,
        range: s.clip?.groupFrames
          ? [s.clip.offset, s.clip.offset + s.frames]
              .map((f) =>
                (
                  (f / 30) *
                  Math.min(s.clip.realtime ? 1 : 1.25, (s.clip.duration * 30) / s.clip.groupFrames)
                ).toFixed(3),
              )
              .join(",")
          : "",
        warning: j.review?.warnings
          ?.filter((w) => w.index === i + 1)
          .map((w) => w.reason)
          .join(" / "),
        action: plan?.action,
        line: plan?.line,
        strip: s.strip,
        anchor: s.anchor,
        clip: s.clip?.id,
        stage: s.stage,
        progress: s.progress,
        prompt: s.prompt,
        sampled: !!plan,
        product: plan?.product,
      };
    }),
  };
}
