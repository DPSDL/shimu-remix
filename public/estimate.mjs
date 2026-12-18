export function videoEstimate(jobs) {
  if (
    !jobs.length ||
    !jobs.every(
      (j) =>
        Array.isArray(j.requestSeconds) &&
        j.requestSeconds.length === j.requests &&
        j.requestSeconds.every((s) => Number.isInteger(s) && s >= 5 && s <= 30),
    )
  )
    return "";
  const seconds = jobs.flatMap((j) => j.requestSeconds);
  const total = seconds.reduce((a, b) => a + b, 0);
  const priced = jobs.every(
    (j) => Number.isFinite(j.unitPrice) && j.unitPrice > 0,
  );
  const fee = priced
    ? "预计视频费 ¥" +
      jobs
        .reduce(
          (sum, j) =>
            sum + j.requestSeconds.reduce((a, b) => a + b, 0) * j.unitPrice,
          0,
        )
        .toFixed(2)
    : "未配置视频单价，无法估算金额";
  return (
    "预计 " +
    seconds.length +
    " 次 Muse 请求，共申请 " +
    total +
    " 秒。" +
    fee +
    "，以实际计费为准，不含剧本、图片及复审。\n"
  );
}
