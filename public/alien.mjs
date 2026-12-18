export const cast = [
  "阿禾",
  "咕探",
  "阿禾",
  "咕探",
  "阿禾",
  "咕探",
  "阿禾",
  "咕探",
];
export const timing = [3, 3, 4, 6, 3, 4, 3, 4];
export const stages = [
  "疑问",
  "线索",
  "观察",
  "揭晓",
  "追问",
  "演示",
  "回扣",
  "选购",
];
export const example = {
  scene: "alien",
  name: "小飞碟杯垫（假设款）",
  claims: "黄色圆形杯垫，边缘凸起",
  ban: "吸水、防漏、保证、绝对、全网",
  audience: "夏天常在桌边喝冰饮的上班族",
  seconds: 30,
  model: "gpt-6.3-astra",
  directions: ["误会反转", "生活痛点", "结果前置"],
  knowledge: "空气中的水蒸气遇到足够冷的杯壁会凝结成水珠。杯垫不会阻止凝结。",
  source:
    "https://www.usgs.gov/water-science-school/science/condensation-and-water-cycle",
};
export const brief = `固定栏目《地球小事调查局》。阿禾是咖啡店主，咕探是穿黄夹克的外星科学家。两人像老朋友斗嘴。8镜严格按以下顺序，每镜只能由指定角色说一句话：
${stages.map((s, i) => [cast[i], s, timing[i] + "秒"].join(" ")).join("；")}。
前三镜从反常现象提出问题，展示可拍的对照或观察，不要编造实验结论。第四镜咕探用大白话说清提供的科普知识，evidence填“科普资料”。第五镜阿禾从现象引出还没解决的具体麻烦。第六镜首次露出商品，咕探用可见结构演示用途，evidence逐字摘录商品依据。第七镜用外星笑点呼应开头，第八镜给一个商品卡选购建议。不要把科学原理当商品功效。禁止捏造测试、规格、价格、功效。按方向变换冲突、道具和笑点，保持两人身份不变。每句必须有对白，line不含角色名，按每秒4字控制。每镜action写可实拍的动作。没有依据的镜头evidence写空字符串。`;

const presenters = {
  yabao: {
    name: "芽宝",
    look: "薄荷绿绒毛、双叶嫩芽带露珠、一颗小门牙、奶油白航天服橙色领口，颈部没有耳机",
    style: "明亮温暖的少年感，歪头思考，喜欢用简单对比讲原理",
  },
  waiwai: {
    name: "歪歪",
    look: "珊瑚粉梨形身体、两根高低眼柄、奶油白马甲和湖绿帽子",
    style: "机灵俏皮，轻微鼻音，先吐槽再用生活比喻解释",
  },
  cafe: {
    name: "咕探",
    look: "薄荷绿尖耳、红圆眼镜、黄夹克",
    style: "幽默认真的外星科学家，略带惊奇",
  },
  lan: {
    name: "岚博士",
    look: "写实风格银灰色皮肤、银白短发向后梳、尖长耳、深藏蓝立领制服带铜金滚边",
    style: "沉稳克制的冷幽默女博士，语气笃定，先纠正误区再讲原理",
    gender: "女声",
    image: "/orbitlan.png",
  },
};
export const defaultHost = "lan";
export const hostKeys = ["lan", "yabao", "waiwai"];
export function hostKey(id) {
  return hostKeys.includes(id) ? id : defaultHost;
}
// 显式 cafe、旧草稿或未知旧值保留旧讲解员；只有全新入口缺省（undefined/null）才用岚博士。
export function presenter(id) {
  const key = hostKeys.includes(id)
    ? id
    : id === undefined || id === null
      ? defaultHost
      : "cafe";
  const p = presenters[key];
  return {
    ...p,
    key,
    image: p.image || "/" + key + ".png",
    cast: cast.map((name, i) => (i % 2 ? p.name : name)),
    identity:
      "唯一外星讲解员" +
      p.name +
      "（" +
      p.look +
      "），听众阿禾为真人风格" +
      (key === "lan"
        ? "成年东亚女性，黑色长直发中分、黑色圆领卫衣、深灰长裤、白鞋"
        : "成年女店主，短发、白衬衫、深青围裙") +
      "。保持角色外观，不增加其他讲解员。",
  };
}
export function hostBrief(id) {
  const p = presenter(id);
  if (p.key === "cafe") return brief;
  const guide = brief
    .replace(
      "阿禾是咖啡店主，咕探是穿黄夹克的外星科学家。两人像老朋友斗嘴。",
      p.identity +
        p.name +
        "的风格是" +
        p.style +
        "。阿禾先提问、听讲、追问，再亲自体验。第三镜两人同框，阿禾回应，第四镜外星人演示原理。",
    )
    .replaceAll("咕探", p.name);
  return guide;
}
export function hostSample(template, id) {
  const p = presenter(id);
  const sample = structuredClone(template);
  if (p.key === "cafe") return sample;
  sample.spec.host = p.key;
  const adapt = (t) =>
    t.replaceAll("穿黄夹克的咕探", p.name).replaceAll("咕探", p.name);
  for (const s of sample.scripts) {
    s.idea = adapt(s.idea);
    for (const x of s.shots) {
      x.action = adapt(x.action);
      x.line = adapt(x.line);
    }
    if (s.board !== "cafe") continue;
    s.idea =
      "阿禾挑取餐铃，音量调小了还是尖。" +
      p.name +
      "用两条波形解释音调，阿禾戴上耳机继续挑。";
    const scenes = [
      ["阿禾听见吧台传来的尖锐取餐铃，低头皱眉。", "都调小了，怎么还这么尖？"],
      [
        p.name + "抬手打趣，示意阿禾听下一声。",
        id === "waiwai" || id === "lan"
          ? "谁在倒飞碟？换一声！"
          : "像飞碟倒车！换一声。",
      ],
      [
        "阿禾托腮听完低音，转向" + p.name + "追问。",
        "这声明明更低，音量没动呀？",
      ],
      [
        p.name + "用铅笔先指密集波形再指稀疏波形，阿禾听讲。",
        "音量管响不响。振动频率越高，音调越高。",
      ],
      ["阿禾看一眼身后读书的客人，抬手示意小声。", "还得试听，别吵着人家。"],
      [
        p.name + "提起奶油白耳机，展示弧形头梁和椭圆耳罩。",
        "戴上这副，慢慢挑。",
      ],
      ["阿禾戴好耳机，跟着节拍微笑点头。", "第一声，留给你倒飞碟。"],
      [
        p.name + "指向耳垫内圈，保持开口清晰。",
        "挑耳机，记得对照耳罩内圈尺寸。",
      ],
    ];
    if (id === "waiwai") {
      s.title = "谁把取餐铃换成了飞碟警报？";
      s.idea =
        "阿禾戴耳机选铃声，突来的尖声让她摘下耳机。歪歪画出波形，帮她分清音量和音调。";
      s.productFirst = true;
      scenes[0] = [
        "阿禾戴着奶油白耳机试听，听到尖声，睁眼摘下耳机。",
        "音量这么小，咋还这么尖？",
      ];
      scenes[4][1] = "嘘，外放会吵到客人。";
      scenes[6][0] = "阿禾低头看向吧台，抬眼调侃歪歪。";
      scenes[1][0] = "歪歪一只眼盯吧台，另一只眼看阿禾，摊手示意再听。";
      scenes[3][1] = "响不响看音量。瞧，振动频率越高，调子越尖！";
      scenes[5][1] = "用这副听，别让全店陪考。";
      scenes[6][1] = "行，第一声给你倒飞碟！";
      scenes[7][1] = "怕挤耳朵？先对照商品页内圈尺寸。";
    } else if (id === "lan") {
      scenes[1][0] = "岚博士平静挑眉，银白短发纹丝不乱，抬手示意阿禾再听。";
      scenes[3][1] = "音量管响不响。振动频率越高，音调越高。";
      scenes[5][1] = "戴上这副，慢慢挑，别急。";
      scenes[6][0] = "阿禾低头看向吧台，抬眼调侃岚博士。";
      scenes[7][1] = "挑耳机，先对照商品页耳罩内圈尺寸。";
    } else {
      scenes[1][0] = "芽宝歪头，叶尖轻颤，抬手示意阿禾再听。";
      scenes[5][1] = "戴上这副，咱们挨个听。";
      scenes[7][1] = "量量耳朵，再对照商品页内圈尺寸。";
    }
    scenes.forEach(([action, line], i) =>
      Object.assign(s.shots[i], { action, line }),
    );
  }
  return sample;
}

// null means the uploaded product photo. Preview and submission must agree.
export function shotSources(host, fixed, productFirst = false) {
  if (fixed && productFirst && host === "waiwai")
    return [6, 1, 2, 3, 4, 5, 0, 7];
  if (fixed) return timing.map((_, i) => i);
  const frames =
    presenter(host).key === "cafe" ? [0, 1, 0, 1, 4] : [0, 1, 2, 1, 0];
  return [...frames, null, null, null];
}

export function framePosition(i) {
  return ((i % 4) * 100) / 3 + "% " + (i < 4 ? 0 : 100) + "%";
}
