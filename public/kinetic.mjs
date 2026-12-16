import { styles, styledFrame } from "./styles.mjs";
const sets = [
  ["#FF7948", "#9DE5D9", "橘子汽水", "ORANGE SODA"],
  ["#80B6FF", "#F65163", "晴空蓝调", "SKY BLUE"],
  ["#FFD855", "#A989DB", "柠檬日光", "LEMON LIGHT"],
  ["#46D8BE", "#125446", "薄荷绿洲", "MINT GREEN"],
];
const fan = [
  "#ED5775",
  "#FB844B",
  "#FEB65A",
  "#FAD455",
  "#AEDB7C",
  "#44CBB3",
  "#14998F",
  "#74D7E5",
  "#91B9FF",
  "#A194E5",
  "#ED94BA",
];
const clamp = (x) => Math.max(0, Math.min(1, x));
const ease = (x) => 1 - (1 - clamp(x)) ** 3;
const ink = "#113D38";
export const templateName = (style) =>
  style === "palette" ? "色卡变装" : "滑切海报";

// Keep interior whites, removing only border-connected white studio backgrounds.
function prepare(im, canvasFactory) {
  const c = canvasFactory(),
    s = Math.min(1, 1000 / Math.max(im.width, im.height));
  const w = (c.width = Math.max(1, Math.round(im.width * s))),
    h = (c.height = Math.max(1, Math.round(im.height * s)));
  const g = c.getContext("2d");
  g.drawImage(im, 0, 0, w, h);
  const pixels = g.getImageData(0, 0, w, h),
    a = pixels.data;
  const white = (i) =>
    a[4 * i + 3] === 255 &&
    Math.min(a[4 * i], a[4 * i + 1], a[4 * i + 2]) >= 250;
  if ([0, w - 1, w * (h - 1), w * h - 1].every(white)) {
    const q = new Int32Array(w * h);
    let n = 0;
    function add(i) {
      if (white(i)) {
        a[4 * i + 3] = 0;
        q[n++] = i;
      }
    }
    for (let x = 0; x < w; x++) {
      add(x);
      add((h - 1) * w + x);
    }
    for (let y = 0; y < h; y++) {
      add(y * w);
      add(y * w + w - 1);
    }
    for (let j = 0; j < n; j++) {
      const i = q[j];
      if (i % w) add(i - 1);
      if (i % w < w - 1) add(i + 1);
      if (i >= w) add(i - w);
      if (i < w * (h - 1)) add(i + w);
    }
    if (n < w * h * 0.97) g.putImageData(pixels, 0, 0);
  }
  const data = g.getImageData(0, 0, w, h).data;
  let x0 = w,
    y0 = h,
    x1 = -1,
    y1 = -1;
  for (let i = 0; i < w * h; i++)
    if (data[i * 4 + 3] > 20) {
      const x = i % w,
        y = Math.floor(i / w);
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  if (x1 < 0) throw Error("商品图为空");
  return [c, x0, y0, x1 - x0 + 1, y1 - y0 + 1];
}

export function labelShots(p, title) {
  const colors = p.rhythm.style === "palette";
  p.shots.forEach((s, i) => {
    const set = sets[(i + 3 + (p.rhythm.variant || 0)) % 4];
    s.finale = colors && i >= 5 && i === p.shots.length - 1;
    s.caption = s.finale
      ? "你选哪一色？"
      : colors
        ? i === 0
          ? "今天搭哪一色？"
          : set[2]
        : s.line || title || "今日精选";
    s.originalLine = s.line;
    if (!p.adaptation) {
      s.title = i === 0 ? "开场" : colors ? "换色 " + i : "滑切 " + i;
      s.action = colors
        ? "背后色卡翻入，商品随节拍轻摆"
        : "整幅海报滑入，商品居中展示";
      s.originalLine = s.line = s.caption;
    }
  });
  for (const b of Object.values(p.branches)) b[0] = { ...p.shots[0] };
}

export function editedProject(p, shots) {
  const products = [];
  let elapsed = 0;
  const edited = shots.map((s) => {
    if (s.clip?.kind !== "image" || s.voice)
      throw Error(
        "卡点版只支持商品图片与内置配乐，请移除视频或配音，或使用常规导出",
      );
    if (!products.some((pic) => pic.id === s.clip.id)) products.push(s.clip);
    const start = elapsed;
    elapsed += s.seconds;
    return {
      ...s,
      start,
      end: elapsed,
      caption: s.originalLine === s.line ? s.caption : s.line,
      productIndex: products.findIndex((pic) => pic.id === s.clip.id),
    };
  });
  if (elapsed < 1 || elapsed > 60.0001) throw Error("卡点版支持 1–60 秒");
  return {
    ...p,
    products,
    ref: { ...p.ref, duration: elapsed },
    shots: edited,
  };
}
export async function renderKinetic(
  p,
  {
    post,
    progress,
    canvasFactory = () => document.createElement("canvas"),
    load,
    preview,
  },
) {
  const { bpm, phase, style } = p.rhythm,
    frames = Math.round(25 * p.ref.duration),
    palette = style === "palette";
  const canvas = canvasFactory();
  canvas.width = 720;
  canvas.height = 1280;
  const g = canvas.getContext("2d", { alpha: false });
  const images = [];
  for (const pic of p.products) {
    if (load) {
      images.push(prepare(await load(pic.id), canvasFactory));
      continue;
    }
    const im = new Image();
    im.src = "/media/" + encodeURIComponent(pic.id);
    await im.decode();
    images.push(prepare(im, canvasFactory));
  }
  function text(value, x, y, size, max, color = ink, weight = 800) {
    g.fillStyle = color;
    g.font =
      weight +
      " " +
      size +
      'px "PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif';
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(value, x, y, max);
  }
  function rect(color, x, y, w, h) {
    g.fillStyle = color;
    g.fillRect(x, y, w, h);
  }
  function shadow() {
    g.shadowColor = "#18342d30";
    g.shadowBlur = 16;
    g.shadowOffsetY = 10;
  }
  const theme = styles
    .slice(1)
    .find(([id]) => id === p.rhythm.theme && id !== "palette");
  function draw(t, i) {
    const shot = p.shots[i],
      u = t - shot.start,
      v = shot.end - t;
    const [a, b, , tag] = sets[(i + 3 + (p.rhythm.variant || 0)) % 4],
      sign = (i + (p.rhythm.variant || 0)) % 2 ? 1 : -1;
    const at = ((t - phase + 0.02) * bpm) / 60,
      punch = Math.exp(-9 * (at - Math.floor(at)));
    const enter = ease(u / 0.3),
      leave = i === p.shots.length - 1 ? 0 : 1 - ease(v / 0.19);
    const end =
      shot.finale ||
      (p.shots.length > 1 &&
        i === p.shots.length - 1 &&
        v < Math.min(0.82, shot.seconds * 0.45));
    if (theme)
      return styledFrame(g, theme, images[shot.productIndex], text, {
        i,
        enter,
        leave,
        punch,
        u,
        shot,
      });
    rect("#fffdf6", 0, 0, 720, 1280);
    if (palette) {
      const colors = end
        ? sets.map((s) => s[0])
        : i || p.fillShot
          ? [a, b]
          : ["#FFD1AE", "#B8F3E4"];
      colors.forEach((c, k) => {
        const side = k ? 1 : -1,
          w = end ? 178 : 390,
          h = 538;
        g.save();
        g.translate(
          360 +
            (end ? (k - 1.5) * 147 : side * (88 + 18 * enter)) +
            (i % 2 ? sign * (1 - enter) * 760 : 0),
          628 +
            (end ? 0 : side * 57) +
            (i % 2 ? 0 : (1 - enter) * 680) -
            leave * 890,
        );
        g.rotate(
          (end ? (k - 1.5) * 0.119 : side * sign * (0.29 - 0.08 * enter)) +
            0.048 * Math.sin(u * 2),
        );
        g.save();
        shadow();
        rect("white", -w / 2, -h / 2, w, h);
        g.restore();
        rect(c, -w / 2 + 8, -h / 2 + 8, w - 16, h - 61);
        text(c, 0, h / 2 - 25, 16, w - 20);
        g.restore();
      });
      for (let k = -10; k <= 10; k++) {
        g.save();
        g.translate(360, 1560 + (i ? 0 : 145 * (1 - ease(u / 0.55))));
        g.rotate(((k * 9 + sign * (13 - 26 * enter)) * Math.PI) / 180);
        rect("white", -44, -529, 88, 535);
        rect(fan[(k + 11) % 11], -42, -482, 84, 490);
        text("SWATCH", 0, -511, 11, 68);
        text(String(k + 11).padStart(2, "0"), 0, -495, 12, 68);
        g.restore();
      }
    } else {
      rect(b, 0, 286, 720, 732);
      rect(a, sign * (1 - enter) * 720, 286, 720, 732);
      g.save();
      g.translate(360, 650);
      g.rotate(sign * (0.12 + leave * 0.28));
      rect("#ffffffed", -291, -301, 582, 602);
      g.restore();
      text(String(i + 1).padStart(2, "0"), 360, 1125, 114, 300);
      text("PRODUCT   /   IN MOTION", 360, 1226, 19, 610);
    }
    text(palette ? "COLOR   /   STUDY" : "SLIDE   /   STUDY", 143, 55, 19, 228);
    text(
      String((p.fillShot?.index ?? i) + 1).padStart(2, "0") +
        "   /   " +
        String(p.fillShot?.count ?? p.shots.length).padStart(2, "0"),
      615,
      55,
      19,
      135,
    );
    rect(ink, 44, 82, 632, 1);
    const caption =
      end && palette && shot.originalLine === shot.line
        ? "你选哪一色？"
        : (shot.caption ?? shot.line);
    const chars = [...caption],
      short = chars.length <= 11;
    if (short) {
      rect(a, 233, 188, 254 * enter, 13);
      text(caption, 360, 157 + (1 - enter) * 12, 64, 650);
      const subtitle = palette && shot.line && shot.line !== caption && !end;
      text(
        subtitle
          ? shot.line
          : palette
            ? end
              ? "PICK YOUR COLOR"
              : i
                ? tag
                : "PICK YOUR PALETTE"
            : "PRODUCT EDIT",
        360,
        234,
        subtitle ? 26 : 17,
        580,
      );
    } else {
      const mid = Math.ceil(chars.length / 2);
      text(chars.slice(0, mid).join(""), 360, 137, 41, 646);
      text(chars.slice(mid).join(""), 360, 204, 41, 646);
    }
    const [pic, x, y, w, h] = images[shot.productIndex],
      scale =
        Math.min(531 / w, 654 / h) *
        (1 + 0.034 * punch - 0.055 * (1 - enter)) *
        (p.rhythm.variant === 1
          ? 1 + 0.09 * ease(u / shot.seconds)
          : p.rhythm.variant === 2
            ? 1 - 0.1 * enter
            : 1);
    g.save();
    g.translate(
      360 + (palette ? 0 : sign * (1 - enter) * 645),
      641 + 7 * Math.sin(t * 3),
    );
    g.rotate(
      (end ? 0 : sign * (palette ? 0.105 : 0.047) * Math.cos(u * 0.6)) +
        0.018 * punch,
    );
    shadow();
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
  if (preview) {
    draw(0.55, 0);
    return canvas;
  }
  let i = 0,
    bytes = 0;
  const parts = [];
  for (let f = 0; f < frames; f++) {
    while (i + 1 < p.shots.length && f / 25 >= p.shots[i + 1].start) i++;
    draw(f / 25, i);
    const part = load
      ? await canvas.encode("jpeg", 91)
      : await new Promise((resolve) =>
          canvas.toBlob(resolve, "image/jpeg", 0.91),
        );
    if (!part) throw Error("动效帧编码失败");
    bytes += part.size ?? part.length;
    if (bytes > 319 * 1024 ** 2) throw Error("动效过大，请缩短参考视频");
    parts.push(part);
    if (f % 25 === 0) await progress(Math.floor((f / frames) * 100));
  }
  await progress(100);
  return post(
    "/kinetic?" +
      new URLSearchParams({
        frames,
        bpm,
        phase,
        ...(p.mute ? { mute: 1 } : {}),
      }),
    load ? parts : new Blob(parts),
  );
}
