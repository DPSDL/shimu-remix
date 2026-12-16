export function draw(c, i, alt = false) {
  let g = c.getContext("2d");
  g.save();
  g.scale(c.width / 720, c.height / 1280);
  let seed = 53 + i;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const rect = (x, y, w, h, color, r = 0) => {
    g.fillStyle = color;
    g.beginPath();
    g.roundRect(x, y, w, h, r);
    g.fill();
  };
  const circle = (x, y, r, color) => rect(x - r, y - r, 2 * r, 2 * r, color, r);
  let sky = g.createLinearGradient(0, 0, 0, 1280);
  sky.addColorStop(0, alt ? "#15293c" : "#123134");
  sky.addColorStop(0.47, alt ? "#f09b64" : "#d39a65");
  sky.addColorStop(1, "#061419");
  rect(0, 0, 720, 1280, sky);
  circle(480, 365, 119, "#ffda91");
  for (let j = 0; j < 3; j++)
    for (let x = -10; x < 720;) {
      let w = 55 + rand() * 108,
        y = 200 + rand() * 350 + j * 135;
      rect(x, y, w, 1000, ["#45575a", "#233c41", "#10272d"][j]);
      for (let a = x + 9; a < x + w - 12; a += 20)
        for (let b = y + 17; b < 980; b += 30)
          if (rand() > 0.58)
            rect(a, b, 9, 16, rand() > 0.6 ? "#fdbe6f" : "#ffffff25");
      x += w + 3;
    }
  rect(0, 0, 720, 96, "#08191d");
  rect(0, 0, 42, 1280, "#08191d");
  rect(665, 0, 55, 1280, "#08191d");
  rect(173, 0, 16, 1280, "#08191d");
  for (let j = 0; j < 340; j++) {
    let x = rand() * 720,
      y = rand() * 1000;
    rect(x, y, 1.5, rand() * 60, "#ffefce45");
  }
  rect(0, 906, 720, 380, "#80432c");
  rect(0, 912, 720, 11, "#cf8752");
  g.save();
  g.translate(i === 0 ? 305 : 410, 805);
  g.rotate(i % 2 ? -0.13 : 0.09);
  g.scale(i === 1 ? 1.56 : 1, i === 1 ? 1.56 : 1);
  g.strokeStyle = "#301d18";
  g.lineWidth = 32;
  g.beginPath();
  g.arc(0, -140, 121, Math.PI, Math.PI * 2);
  g.stroke();
  let leather = g.createLinearGradient(-224, 0, 230, 80);
  leather.addColorStop(0, "#743619");
  leather.addColorStop(0.45, "#be6936");
  leather.addColorStop(1, "#4a241b");
  rect(-240, -150, 480, 318, "#361e19", 42);
  rect(-229, -153, 448, 306, leather, 42);
  rect(-204, -58, 397, 14, "#f8bb68", 6);
  rect(92, -58, 22, 60, "#ffda8e", 4);
  rect(-116, -160, 31, 308, "#69321f", 6);
  rect(88, -160, 31, 308, "#69321f", 6);
  for (let x of [-119, 85]) {
    rect(x, -113, 38, 42, "#f7bd6e", 7);
    rect(x + 6, -108, 26, 31, "#5a2818", 3);
  }
  g.restore();
  g.save();
  g.translate(i === 2 ? 360 : 516, i === 2 ? 495 : 934);
  g.rotate(0.86);
  g.scale(i === 2 ? 2.6 : 1, i === 2 ? 2.6 : 1);
  circle(0, 0, 44, "#ffcf78");
  circle(0, 0, 26, "#402721");
  rect(-10, 36, 20, 125, "#ffcf78");
  rect(0, 114, 28, 16, "#ffcf78");
  rect(0, 143, 35, 18, "#ffcf78");
  g.restore();
  let shade = g.createLinearGradient(0, 930, 0, 1280);
  shade.addColorStop(0, "transparent");
  shade.addColorStop(1, "#050b0e");
  rect(0, 930, 720, 350, shade);
  g.restore();
}
export function overlay(s, i, draft, sample) {
  let c = document.createElement("canvas");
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
  g.font = "bold 36px sans-serif";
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
