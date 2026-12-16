export const styles = [
  ["slide", "滑切海报", "#ff895f", "#ffe2b8", "SLIDE"],
  ["studio", "奶油光影", "#f8ead0", "#9f714c", "SOFT"],
  ["night", "霓虹节拍", "#171930", "#c0fa65", "PULSE"],
  ["palette", "色卡变装", "#9de5d9", "#ff8180", "COLOR"],
  ["cover", "杂志封面", "#fae3e6", "#cc2147", "EDIT"],
  ["zoom", "细节放大", "#dfedff", "#264ae2", "ZOOM"],
];
export function styledFrame(
  g,
  theme,
  photo,
  text,
  { i, enter, leave, punch, u, shot },
) {
  const [id, , bg, accent, tag] = theme;
  const ink = id === "night" ? "#fff" : "#272332";
  const [pic, x, y, w, h] = photo;
  function product(cx, cy, size, angle = 0) {
    const scale = Math.min(560 / w, 680 / h) * size;
    g.save();
    g.translate(cx, cy);
    g.rotate(angle);
    g.shadowColor = "#17152133";
    g.shadowBlur = 22;
    g.shadowOffsetY = 15;
    g.drawImage(
      pic,
      x,
      y,
      w,
      h,
      (-w * scale) / 2,
      (-h * scale) / 2,
      w * scale,
      h * scale,
    );
    g.restore();
  }
  const disk = (cx, cy, r, c) => {
    g.fillStyle = c;
    g.beginPath();
    g.arc(cx, cy, r, 0, 2 * Math.PI);
    g.fill();
  };
  g.fillStyle = bg;
  g.fillRect(0, 0, 720, 1280);
  const drift = Math.min(1, u / shot.seconds),
    sign = i % 2 ? 1 : -1;
  if (id === "studio") {
    const gradient = g.createLinearGradient(0, 100, 720, 890);
    gradient.addColorStop(0, "#fffaf0");
    gradient.addColorStop(0.45, bg);
    gradient.addColorStop(1, "#dcb997");
    g.fillStyle = gradient;
    g.fillRect(0, 0, 720, 1280);
    disk(360, 615, 313, "#fff9ed80");
    g.fillStyle = "#ffffff90";
    g.fillRect(0, 921, 720, 359);
    product(360, 607 + 36 * (1 - enter), 0.84 + 0.12 * drift);
  } else if (id === "night") {
    for (let k = 0; k < 7; k++) {
      g.lineWidth = 3 + 6 * punch;
      g.strokeStyle = accent;
      g.globalAlpha = 1 - k * 0.125;
      g.beginPath();
      g.arc(360, 620, 210 + 53 * k + 38 * punch, 0, 2 * Math.PI);
      g.stroke();
    }
    g.globalAlpha = 1;
    product(
      360 + sign * 700 * (1 - enter),
      620,
      0.92 + 0.11 * punch,
      sign * 0.13 * Math.sin(u * 3),
    );
  } else if (id === "cover") {
    text("EDIT", 360, 238, 224, 675, accent, 900);
    g.fillStyle = "#fff";
    g.fillRect(81, 316, 558, 650);
    product(360, 626, 0.97 + 0.06 * drift, sign * (0.24 - 0.13 * enter));
    text("N° " + String(i + 1).padStart(2, "0"), 360, 1016, 26, 360, ink);
  } else {
    product(360, 592, 0.89 + 0.12 * drift);
    const cx = 275 + 160 * drift,
      cy = 718 + 45 * sign;
    disk(cx, cy, 182, accent);
    g.save();
    disk(cx, cy, 175, "#fff");
    g.clip();
    product(360 - sign * 56 * drift, 465, 1.48);
    g.restore();
  }
  text(
    tag + "    /    " + String(i + 1).padStart(2, "0"),
    360,
    88,
    24,
    620,
    accent,
  );
  const line = [...(shot.caption || shot.line || "今日精选")];
  const mid = line.length > 13 ? Math.ceil(line.length / 2) : line.length;
  text(line.slice(0, mid).join(""), 360, 1110 + leave * 80, 51, 636, ink);
  if (line.length > mid)
    text(line.slice(mid).join(""), 360, 1180 + leave * 80, 43, 636, ink);
}
