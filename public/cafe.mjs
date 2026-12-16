import { presenter } from "./alien.mjs";
const claims = "奶油白头戴式耳机，弧形头梁，椭圆耳罩，环形耳垫";
const lines = [
  [
    "咖啡店主阿禾听到手机尖锐的提示音，吓了一跳，拇指按音量键，微微皱眉看手机。",
    "都调小了，怎么还这么尖？",
  ],
  [
    "黄夹克咕探戴着红圆眼镜，躲在吧台后，双眼望向上方，竖起大耳朵，惊讶地发问。",
    "谁在倒飞碟？",
  ],
  [
    "手指轻点手机播放键切换取餐提示音，手持手机近景，焦点保持在屏幕。",
    "取餐铃！换这声就低了。",
  ],
  [
    "咕探戴红眼镜，铅笔笔尖先指纸上密集的波形，再指向下方稀疏的波形，认真解释。保持纸面图案。",
    "调音量，只改变响不响。振动频率越高，音调越高。",
  ],
  [
    "阿禾瞥见身后读书的客人，食指抵住嘴唇做噤声手势，轻轻放下手机。",
    "还有八个，别吵着人家。",
  ],
  [
    "咕探提起奶油白头戴耳机的弧形头梁，朝镜头轻轻转动一点，展示两个完整耳罩，红眼镜保持不变。",
    "戴上这个，慢慢挑。",
  ],
  [
    "短发阿禾一直戴着同一副耳机，听着点点头，看向手机，调皮地笑。",
    "第一声，留给你倒飞碟。",
  ],
  [
    "特写咕探把耳机的椭圆耳垫靠近自己的尖耳朵做大小对比，耳罩内圈清晰朝镜头，镜头稳定。",
    "耳朵跟我一样大？先看耳罩内圈。",
  ],
];
export const cafe = {
  spec: {
    scene: "alien",
    name: "奶油白头戴式耳机",
    claims,
    knowledge: "振动频率越高，音调越高。音量控制与音高不同。",
    source: "https://www.exploratorium.edu/snacks/siren-disk",
    ban: "降噪、防水",
    audience: "咖啡店主",
    model: "gpt-6.3-astra",
    seconds: 30,
    directions: ["生活痛点"],
  },
  scripts: [
    {
      title: "谁把飞碟开进咖啡店了？",
      angle: "生活痛点",
      idea: "选取餐铃时，一声高音把咕探吓到吧台下。店里还有人在读书，阿禾戴上耳机继续挑。",
      model: "导演校订版 · 频率与音调",
      selected: true,
      board: "cafe",
      shots: lines.map(([action, line], i) => ({
        action,
        line,
        evidence: i === 3 ? "科普资料" : i === 5 ? claims : "",
      })),
    },
  ],
};
export function caption(
  line,
  i,
  upper = i === 3,
  host,
  speaker = presenter(host).cast[i],
) {
  const canvas = document.createElement("canvas");
  canvas.width = 720;
  canvas.height = 1280;
  const g = canvas.getContext("2d");
  const gold = "#ffda83";
  function box(x, y, w, h, color) {
    g.fillStyle = color;
    g.beginPath();
    g.roundRect(x, y, w, h, 14);
    g.fill();
  }
  box(34, 54, 264, 46, "#061d21b8");
  g.fillStyle = gold;
  g.font = '600 21px "PingFang SC", sans-serif';
  g.fillText("地球小事调查局    0" + (i + 1) + " / 08", 50, 85);
  g.textAlign = "right";
  g.fillStyle = "white";
  g.shadowColor = "#000";
  g.shadowBlur = 5;
  g.fillText("AI 画面及配音", 680, 85);
  g.shadowBlur = 0;
  let chunks = [],
    row = "";
  g.font = 'bold 40px "PingFang SC", sans-serif';
  for (const c of line) {
    if (
      [...line].length > 16 &&
      g.measureText(row + c).width > 592 &&
      !/^[，。！？、；：…,.!?]$/.test(c)
    ) {
      chunks.push(row);
      row = "";
    }
    row += c;
  }
  chunks.push(row);
  if (chunks.length === 2) {
    const a = [...line].findIndex(
      (c, n) =>
        "？，。！".includes(c) && n >= 5 && n < 14 && line.length - n <= 15,
    );
    if (a >= 0) chunks = [line.slice(0, a + 1), line.slice(a + 1)];
  }
  const y = upper ? 194 : 1080 - chunks.length * 56;
  box(40, y - 38, 640, 55 + chunks.length * 56, "#06161bd6");
  g.textAlign = "center";
  g.fillStyle = "#fff";
  chunks.forEach((v, n) => g.fillText(v, 360, y + 23 + n * 56, 600));
  box(66, y - 64, 112, 42, speaker !== "阿禾" ? gold : "#aff1dc");
  g.fillStyle = "#082325";
  g.font = 'bold 26px "PingFang SC", sans-serif';
  g.fillText(speaker, 122, y - 34);
  return canvas.toDataURL();
}
