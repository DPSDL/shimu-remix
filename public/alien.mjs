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
