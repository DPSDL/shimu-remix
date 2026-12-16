export function compose(pic, n, c) {
  const g = c.getContext("2d");
  const size = Math.max(720 / pic.width, 1280 / pic.height);
  const place = (scale, y) =>
    g.drawImage(
      pic,
      (720 - pic.width * scale) / 2,
      y - (pic.height * scale) / 2,
      pic.width * scale,
      pic.height * scale,
    );
  g.fillStyle = "#eee";
  g.fillRect(0, 0, 720, 1280);
  g.save();
  g.filter = "blur(48px)";
  place(size * 1.25, 640);
  g.restore();
  g.fillStyle = "#0003";
  g.fillRect(0, 0, 720, 1280);
  const scale = Math.min(720 / pic.width, 1200 / pic.height);
  place(scale * [1, 1.32, 0.87][n % 3], 600);
  return c;
}
