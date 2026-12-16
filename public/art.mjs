const story = typeof Image === "undefined" ? null : new Image();
if (story) {
  story.src = "/story.png";
  await story.decode();
}
export function draw(c, i) {
  const w = story.width / 4;
  c.getContext("2d").drawImage(
    story,
    Math.floor(w * (i % 4)) + 2,
    0,
    Math.floor(w) - 4,
    story.height,
    0,
    0,
    c.width,
    c.height,
  );
}
export function overlay(
  s,
  i,
  draft,
  sample,
  c = document.createElement("canvas"),
) {
  c.width = 720;
  c.height = 1280;
  let g = c.getContext("2d");
  if (!s.clip) {
    if (sample) draw(c, i);
    else {
      g.fillStyle = "#142125";
      g.fillRect(0, 0, 720, 1280);
      g.fillStyle = "#fff";
      g.font = "36px sans-serif";
      g.fillText("镜头 " + (i + 1) + " · 待补画面", 170, 600);
    }
  }
  g.textAlign = "center";
  g.font =
    "bold 36px " + (story ? "sans-serif" : "Noto Sans CJK SC, sans-serif");
  let lines = [""];
  for (const ch of s.line) {
    if (ch === "\n" || g.measureText(lines.at(-1) + ch).width > 640)
      lines.push("");
    if (ch !== "\n") lines[lines.length - 1] += ch;
  }
  if (s.line) {
    g.fillStyle = "#0009";
    g.fillRect(0, 1148 - lines.length * 52, 720, lines.length * 52 + 20);
    g.fillStyle = "white";
    lines.forEach((l, n) =>
      g.fillText(l, 360, 1142 - (lines.length - 1 - n) * 52),
    );
  }
  if (draft) {
    g.fillStyle = "#08191dcc";
    g.fillRect(24, 30, 200, 55);
    g.font = "26px sans-serif";
    g.fillStyle = "#ffda91";
    g.fillText("拾幕 · 审片稿", 124, 67);
  }
  return c.toDataURL();
}
