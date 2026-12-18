import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";
import { writeFile, rename } from "node:fs/promises";
export const toothpaste = (name) =>
  /牙膏|toothpaste/i.test(name) && !/牙膏架|牙膏挤压|牙膏盒|牙膏夹/.test(name);
export const subjectRule =
  "只选择商品本身的材料、结构、工作原理或正常使用中由它直接造成的现象。移走商品仍能完整讲述的周边故事不合格。fact须明确写出name中的通用品类原词，不带链接。牙膏只查刷牙时牙膏为什么起泡，核实牙膏中的表面活性剂和起泡作用，优先查美国牙科协会ADA。绝不以牙膏架、纸巾、清水或肥皂泡话题代替。";
// Editorial references checked against the original articles, not claims about any SKU.
export const foamSources = [
  {
    title: "Toothpastes · American Dental Association",
    url: "https://www.ada.org/resources/ada-library/oral-health-topics/toothpastes",
    fact: "牙膏为什么会起泡？一些牙膏中加入的表面活性剂有助于刷牙时起泡。",
    quote:
      "Detergents such as sodium lauryl sulfate and sodium N-lauryl sarcosinate are used for foaming action",
    checked: "2026-12-17",
    editorial: true,
  },
  {
    title: "Soap bubbles, surfactants, detergents · MIT",
    url: "https://web.mit.edu/nnf/education/wettability/bubbles.html",
    fact: "表面活性剂有助于降低水的表面张力，使气泡的液膜更容易维持。这是通用原理。",
    quote:
      "the molecules of the bubble are less stressed and it can last longer",
    checked: "2026-12-17",
    editorial: true,
  },
  {
    title: "牙膏的泡沫越多越好吗？ · 安安网",
    url: "https://www.anan.gov.cn/anan/mrkpnew/201809/4f026a097bcd4f2d994acfb4f6a94b75.shtml",
    fact: "泡沫量不能直接衡量牙膏质量或是否清洁到位。",
    quote: "泡沫多少与牙膏的质量没有直接的关系",
    checked: "2026-12-17",
    editorial: true,
  },
  {
    title: "Are patients using too much toothpaste? · ADA News",
    url: "https://adanews.ada.org/huddles/are-patients-using-too-much-toothpaste/",
    fact: "过多泡沫可能给人已经充分清洁的错觉。",
    quote:
      "over-foaming, which may mask early signs of gingival inflammation and give patients a false sense of thorough cleaning",
    checked: "2026-12-17",
    editorial: true,
  },
  {
    title: "Surface tension · MIT",
    url: "https://web.mit.edu/nnf/education/wettability/bubbles.html",
    fact: "含表面活性剂的水溶液可有较低的表面张力。",
    quote: "the surface tension of the soapy water is much lower",
    checked: "2026-12-17",
    editorial: true,
  },
  {
    title: "Cellular Soap Opera · Exploratorium",
    url: "https://www.exploratorium.edu/snacks/cellular-soap-opera",
    fact: "泡膜中分子的亲水头朝水层，疏水尾朝空气。",
    quote:
      "The hydrophilic (water-loving) heads of the soap molecules point inward toward the water layer",
    checked: "2026-12-17",
    editorial: true,
  },
];
export function focus(info) {
  if (toothpaste(info.name))
    return {
      ...info,
      name: "牙膏",
      topics: [foamSources[0]],
      support: foamSources.slice(1),
      theme: "foam",
    };
  const topics = info.topics.filter((t) => t.fact.includes(info.name));
  if (!topics.length) throw Error("未查到能直接解释该商品的资料，已停止写稿");
  return { ...info, topics, theme: "direct" };
}
export const fixed =
  "两人保持同一站位和身体朝向，允许自然低头、侧脸对话和眼神移动，阿禾在画面左，岚博士在画面右，不换位不越轴。角色不持有、不转交目标商品，不画包装。第11镜起由系统在画面右下叠加同一张商品原图，位置大小固定。商品窗属于独立下栏，不遮挡上方剧情画面。场景固定，先交代道具的位置、谁在操作，再保持同一手同一方向，操作后回到明确落点。镜头外的物体保留原位。";
// v2 牙膏实拍流程：允许阿禾持同一支牙膏与牙刷，逐镜记录物品位置与握持状态。
export const foamHeld =
  "两人保持同一站位和身体朝向，阿禾在画面左，岚博士在画面右，不换位不越轴。台面上只有同一支牙膏（与商品图完全一致）和同一把蓝色牙刷。只允许阿禾操作：右手取放牙膏，左手持牙刷；岚博士全程空手，不接不碰任何物品。每镜按给定的物品位置和左右手状态收尾，下一镜从上一镜落点继续，不瞬移不换手。禁止画面右下角商品窗或任何叠加卡片，商品就是台面和手中的这一支。牙膏始终同一支，牙刷始终同一把，不新增道具。牙膏是连体翻盖：翻开与扣回都不拆离管口，全程右手同一只手操作；放回台面时盖朝下稳定立放，不倾倒不滚动。每镜只指定可见动作和站位，cue是中性画面短语不写主题；谁说话谁开口，另一人闭口。刷牙期间阿禾含刷闭口；第17镜收刷俯身吐泡沫时短暂张口、吐完再闭口，全程不说话；第18镜右手捧清水漱口吐掉余泡（接水吐水短暂张口），抿净嘴角后闭口放回牙刷，全程不说话，第19镜起阿禾才开口。";
// 每镜收尾的物品位置与左右手状态（foam v2）。索引即镜号-1。hands只记录左右手。
export const foamProps = [
  { paste: "台面原位，盖朝下立放", brush: "台面原位", hands: "阿禾双手空，博士双手空" },
  { paste: "台面原位", brush: "台面原位", hands: "阿禾双手空，博士双手空" },
  { paste: "台面原位", brush: "台面原位", hands: "阿禾双手空，博士双手空" },
  { paste: "台面原位", brush: "台面原位", hands: "阿禾双手空，博士双手空" },
  { paste: "阿禾右手拿起，管口未开", brush: "阿禾左手拿起，刷毛朝上", hands: "阿禾右手持牙膏，左手持牙刷；博士双手空" },
  { paste: "阿禾右手持管，翻盖已翻开仍连在管口", brush: "阿禾左手持平，刷毛朝上", hands: "阿禾右手持管，左手持刷；博士双手空" },
  { paste: "阿禾右手管口朝下悬在刷毛上方挤出", brush: "阿禾左手持平承接膏体", hands: "阿禾右手持管，左手持刷；博士双手空" },
  { paste: "膏体落在刷毛上，右手管口抬起", brush: "阿禾左手持平，刷毛上一小条膏体", hands: "阿禾右手持管，左手持刷；博士双手空" },
  { paste: "阿禾右手把翻盖扣回管口", brush: "阿禾左手持平", hands: "阿禾右手持管，左手持刷；博士双手空" },
  { paste: "阿禾右手把牙膏盖朝下稳定立放在台面原位", brush: "阿禾左手持平", hands: "阿禾右手放膏后离管，左手持刷；博士双手空" },
  { paste: "台面原位盖朝下立放，右手已离开", brush: "阿禾左手把牙刷举到唇边", hands: "阿禾右手垂下，左手持刷；博士双手空" },
  { paste: "台面原位", brush: "阿禾左手持刷入口，开始刷牙", hands: "阿禾右手垂下，左手持刷；博士双手空" },
  { paste: "台面原位", brush: "阿禾左手继续刷牙，颊边少量泡沫", hands: "阿禾右手垂下，左手持刷；博士双手空" },
  { paste: "台面原位", brush: "阿禾左手继续刷牙", hands: "阿禾右手垂下，左手持刷；博士双手空" },
  { paste: "台面原位", brush: "阿禾左手继续刷牙，泡沫渐多", hands: "阿禾右手垂下，左手持刷；博士双手空" },
  { paste: "台面原位", brush: "阿禾左手刷牙收尾，口中仍有泡沫", hands: "阿禾右手垂下，左手持刷；博士双手空" },
  { paste: "台面原位", brush: "阿禾左手持刷在胸前", hands: "阿禾右手垂下，左手持刷；博士双手空" },
  { paste: "台面原位", brush: "阿禾左手把牙刷放回台面原位", hands: "阿禾双手空，博士双手空" },
  { paste: "台面原位", brush: "台面原位", hands: "阿禾双手空，博士双手空" },
  { paste: "台面原位", brush: "台面原位", hands: "阿禾双手空，博士双手空" },
  { paste: "台面原位", brush: "台面原位", hands: "阿禾双手空，博士双手空" },
  { paste: "台面原位", brush: "台面原位", hands: "阿禾双手空，博士双手空" },
];
// v2 动作线：拿膏→开盖→挤膏→放回→举刷→刷牙→吐泡漱口→放刷→回应。
// cue 为中性画面短语；action 只写可见动作、站位与开口/闭口，不预写台词主题。
const heldSequence = [
  ["刷毛气泡示意", "刷毛微距", "浅蓝背景上一小簇蓝色刷毛间正冒出透明小气泡，倒映窗光。放大原理示意画面，不是实物商品，无人物无包装。", "气泡轻响"],
  ["俯身看台面", "低机位双人", "阿禾俯身看台面上的牙膏和牙刷，抬眼看向右侧岚博士开口说话，岚博士闭口听，两人双手空着。", "疑问短音"],
  ["博士挑眉", "双人中景", "岚博士挑眉开口说话，阿禾视线停在右侧同伴闭口听，牙膏牙刷留在台面原位。", "音乐留白"],
  ["阿禾鼓腮", "阿禾近景", "阿禾说完瞪大眼短暂鼓起腮帮模仿气泡，双手仍空着，台面物品不动。", "轻弹音"],
  ["拿起牙膏牙刷", "双人中近景", "起始两人空手。阿禾右手伸向台面握住同一支牙膏提起，左手随后拿起同一把蓝色牙刷，刷毛朝上，岚博士空手看她并开口说话。", "拿取轻响"],
  ["翻开盖", "手部近景", "起始盖子扣合。阿禾右手拇指顶开牙膏连体翻盖，盖翻开后仍连在管口不拆离，左手把牙刷持平稳，博士画外说话。", "翻盖轻响"],
  ["挤膏", "手部特写", "起始管口在刷毛上方尚未出膏。阿禾右手管口朝下轻捏管身，一小条膏体挤出落在刷毛上，左手持刷承接，博士画外说话。", "挤压轻响"],
  ["膏体落定", "刷毛特写", "一小条膏体停在朝上的刷毛上，阿禾右手管口抬起离开刷毛，左手持平，博士画外说话。", "轻顿音"],
  ["扣回翻盖", "手部近景", "起始翻盖仍张开。阿禾右手把连体翻盖压回管口扣紧，盖子全程不离开管身，左手牙刷保持平稳，博士画外说话。", "扣盖轻响"],
  ["放回牙膏", "双人中景", "起始牙膏仍在右手。阿禾右手把同一支牙膏盖朝下稳定立放到台面原位后松手，不倾倒，左手仍持带膏牙刷。", "放置轻响"],
  ["举刷到唇边", "阿禾近景", "起始牙刷在胸前。阿禾右手垂下出画，左手把带膏牙刷从胸前举到唇边，尚未入口，闭口，岚博士在右侧开口说话。", "轻提示音"],
  ["牙刷入口", "阿禾中近景", "起始牙刷在唇边。阿禾左手把牙刷送入口中开始轻缓刷牙，闭口，岚博士空手在旁开口说话。", "刷牙沙沙声"],
  ["刷牙颊边起泡", "双人中景", "阿禾左手继续刷牙闭口，颊边出现少量泡沫，右手垂在身侧，岚博士抬手开口说话。", "轻微水声"],
  ["博士近景讲解", "岚博士近景", "岚博士空手开口说话，画面左侧阿禾继续刷牙闭口不入近景。", "低音铺底"],
  ["博士手势比划", "双人中景", "岚博士用手势比划着开口说话，阿禾左手继续刷牙闭口，泡沫渐多，右手垂在身侧。", "细碎泡声"],
  ["刷牙收尾", "阿禾近景", "阿禾左手刷牙收尾闭口，颊边泡沫可见，牙膏仍在台面原位，博士画外说话。", "泡声渐弱"],
  ["收刷吐泡沫", "阿禾中近景", "起始牙刷仍在口中。阿禾左手把牙刷从嘴边拿下移到胸前，俯身向洗手池吐出泡沫，吐时短暂张口、吐完再闭口，全程不说话，右手垂下。", "轻停顿"],
  ["漱口放刷", "双人中景", "起始牙刷在左手胸前。阿禾右手捧清水漱口，吐掉余泡后抿净嘴角，左手把同一把牙刷放回台面原位与牙膏并排后松手，双手空手，全程闭口。", "放置轻响"],
  ["两人对视", "双人中景", "两人空手对视，阿禾开口说话，岚博士闭口听并点头，台面物品原位。", "轻快转音"],
  ["博士回答", "岚博士近景", "岚博士开口说话，阿禾在左侧闭口听，台面牙膏牙刷保持原位。", "回答重音"],
  ["阿禾看向台面", "双人中景", "阿禾闭口听完，视线移向台面牙膏，岚博士闭口，两人不碰任何物品。", "回答余音"],
  ["双人正面收尾", "双人正面", "两人保持并列原位空手，镜头轻推，阿禾说完鼓一下腮帮再笑，岚博士挑眉，台面物品原位收尾。", "气泡声收尾"],
];
export const foamSceneHeld =
  "现代浴室，米灰墙砖，左侧窗户柔光，正中窄条壁灯和白色洗手台。台面上放着与商品图一致的同一支牙膏和同一把蓝色牙刷，位置固定，随取随放回原位。";
export const foamDemoHeld =
  "阿禾亲手用同一支牙膏挤膏刷牙，岚博士空手讲解表面活性剂帮助起泡的原理。泡沫画面为真实使用过程，原理表述不代表该单品的实测数据。";
// 动作按同期实际对白统一说话者：每镜只写可见动作、站位与开口/闭口，不引用台词主题；
// 刷牙期间(11–16)阿禾含刷闭口；17吐时短暂张口吐完再闭口；18清水漱口抿净后放刷；同手与道具走向保持模板。
export function heldStage(play) {
  return play.panels.map((p, i) => {
    const n = i + 1;
    const t = play.dialogue.findLast((x) => x.shot <= n);
    if (n === 10)
      return {
        ...p,
        action:
          "起始牙膏仍在右手。阿禾右手把同一支牙膏盖朝下稳定立放到台面原位后松手，不倾倒，左手仍持带膏牙刷，" +
          (t.role === "阿禾"
            ? "同时开口说话，岚博士闭口听。"
            : "阿禾闭口，岚博士开口说话。"),
      };
    if (n >= 11 && n <= 16) {
      const brush = {
        11: "起始牙刷在胸前。阿禾右手垂下出画，左手把带膏牙刷举到唇边，尚未入口",
        12: "起始牙刷在唇边。阿禾左手把牙刷送入口中开始轻缓刷牙",
        13: "阿禾左手继续刷牙，颊边出现少量泡沫，右手垂在身侧",
        14: "画面左侧阿禾继续刷牙不入近景",
        15: "阿禾左手继续刷牙，泡沫渐多，右手垂在身侧",
        16: "阿禾左手刷牙收尾，颊边泡沫可见，牙膏仍在台面原位",
      }[n];
      const mouth =
        n === 11 ? "阿禾闭口不说话" : "阿禾含刷闭口";
      return { ...p, action: brush + "，" + mouth + "；岚博士开口说话。" };
    }
    if (n === 17)
      return {
        ...p,
        action:
          "起始牙刷仍在口中。阿禾左手把牙刷从嘴边拿下移到胸前，俯身向洗手池吐出泡沫，吐时短暂张口、吐完再闭口，全程不说话，右手垂下；岚博士开口说话。",
      };
    if (n === 18)
      return {
        ...p,
        action:
          "起始牙刷在左手胸前。阿禾右手捧清水漱口，吐掉余泡后抿净嘴角再闭口，左手把同一把牙刷放回台面原位与牙膏并排后松手，双手空手，接水吐水时短暂张口，全程不说话；岚博士继续把话说完。",
      };
    const talk =
      t.role === "阿禾"
        ? "阿禾开口说话，岚博士闭口听"
        : "岚博士开口说话，阿禾闭口听";
    if (n === 19)
      return {
        ...p,
        action: "两人空手对视，" + talk + "并点头，台面物品原位。",
      };
    if (n === 20)
      return { ...p, action: talk + "，台面牙膏牙刷保持原位。" };
    if (n === 21)
      return {
        ...p,
        action:
          "阿禾闭口听完，视线移向台面牙膏，岚博士把话说完，两人不碰任何物品。",
      };
    return p;
  });
}
const sequence = [
  [
    "泡沫里的疑问",
    "刷毛微距",
    "浅蓝背景上一小簇蓝色刷毛间挤着透明小气泡，倒映窗光。仅原理示意。",
    "气泡轻响",
  ],
  [
    "追问泡从哪来",
    "低机位双人",
    "阿禾俯身看台面，抬眼追问右侧岚博士，两人双手空着。",
    "疑问短音",
  ],
  [
    "外星人反问",
    "双人中景",
    "岚博士平静挑眉，阿禾视线移向右侧同伴，手臂自然垂下。",
    "音乐留白",
  ],
  ["误会升级", "阿禾近景", "阿禾说完瞪大眼短暂鼓起腮帮，模仿气泡。", "轻弹音"],
  [
    "请看慢动作",
    "岚博士近景",
    "岚博士垂眼看台面，抬起自己的右手食指，准备向下指。",
    "清脆一响",
  ],
  [
    "投影亮起",
    "双人全景",
    "岚博士右手食指指向中央，蓝色半透明横向刷头投影浮在台面正中，阿禾俯看。",
    "电子启动声",
  ],
  [
    "刷毛搅入空气",
    "正面双人",
    "岚博士右手放回身侧。中央蓝色投影中，一排朝上的刷毛在薄薄液层里来回搅动，卷入空气，几颗气泡冒出。",
    "轻微水声",
  ],
  [
    "气泡破裂",
    "投影特写",
    "无手入画。刷毛逐渐停下，一颗气泡破裂消失，邻近几颗仍保持完整。",
    "气泡啪地一声",
  ],
  [
    "还有气泡留下",
    "阿禾反应近景",
    "阿禾在原位低头，看向中央发光的刷毛投影，上面还留有几颗透明小泡，双手不碰投影。",
    "惊讶吸气",
  ],
  [
    "放大一颗泡",
    "微距原理示意",
    "画面中间放大一颗透明气泡，弧形薄膜包住空气，蓝色边光。",
    "放大轻响",
  ],
  [
    "展示商品窗",
    "正面双人",
    "回到同一台面，两人低头看蓝色刷毛投影。右下角留空给后期。",
    "商品窗提示音",
  ],
  [
    "看泡膜",
    "投影特写",
    "泡膜截面示意，亲水头朝水层，疏水尾朝向两侧空气。",
    "晶莹轻响",
  ],
  ["追问薄膜", "阿禾近景", "阿禾歪头，目光从投影转向右侧岚博士。", "轻短停顿"],
  [
    "解释表面张力",
    "岚博士中近景",
    "岚博士看向画面外的投影，轻轻点头解释，不举手。",
    "低音铺底",
  ],
  [
    "回看形成过程",
    "微距示意",
    "回到同一排蓝色刷毛，透明小泡聚成泡沫，气泡大小不一。",
    "细碎泡声",
  ],
  [
    "泡沫特写",
    "超近景",
    "一颗气泡破裂，旁边几颗仍停在刷毛上，微观原理示意。",
    "啪的一声",
  ],
  [
    "误区反转",
    "双人中景",
    "投影熄灭，阿禾笑起来，岚博士轻轻点头认同，中央台面恢复空旷。",
    "投影淡出",
  ],
  [
    "认包装",
    "阿禾正面",
    "阿禾看向画面右下的后期商品窗，双手放在身侧。",
    "短促转音",
  ],
  ["追问怎么选", "阿禾近景", "阿禾视线抬向右侧同伴，认真追问。", "背景音压低"],
  [
    "看配料表",
    "岚博士近景",
    "岚博士转眼看向左侧阿禾，认真回答，双手在画外。",
    "回答重音",
  ],
  [
    "看包装听解答",
    "阿禾单人反应近景",
    "切到左侧的阿禾，视线朝右下商品窗，双手不入画。岚博士在画外接上句。",
    "轻提示音",
  ],
  [
    "回扣开头",
    "双人正面",
    "两人保持并列原位，镜头轻推。左侧阿禾说完鼓一下腮帮再笑，右侧岚博士挑眉，两人始终空手。",
    "气泡声收尾",
  ],
];
export const foamScene =
  "现代浴室，米灰墙砖，左侧窗户柔光，正中窄条壁灯和白色洗手台，台面空旷。蓝色刷毛投影只在第6至16镜出现。";
export const foamDemo =
  "放大刷毛气泡破裂的过程，展示表面活性剂如何帮助形成泡沫。画面为通用原理示意，不是这支牙膏的实测。";
export function direct(beats, foam, held = false) {
  return beats.map((b, i) => {
    const position = i < 10 ? "未展示" : "右下固定商品窗";
    if (!foam)
      return {
        ...b,
        position,
        cue:
          {
            9: "真人观察",
            11: "商品窗出现",
            12: "演示细节",
            18: "看向商品窗",
            21: "核对可见外观",
            22: "真人回应",
          }[i + 1] || b.cue,
      };
    const [cue, camera, action, sfx] = (held ? heldSequence : sequence)[i];
    return held
      ? { ...b, position: "台面与手中同一支", cue, camera, action, sfx, props: foamProps[i] }
      : { ...b, position, cue, camera, action, sfx };
  });
}
export const foamAims = [
  "开头直接问牙膏为什么会起泡",
  "反问泡泡里装了什么",
  "猜是空气",
  "请看慢动作",
  "看放大的刷毛",
  "刷毛搅动把空气带进液体",
  "气泡不一定留得住",
  "牙膏里谁帮了忙",
  "表面活性剂",
  "解释一些牙膏会使用表面活性剂，不特指图片单品",
  "追问它怎么帮忙",
  "用大白话解释降低水的表面张力",
  "泡膜更容易维持，许多小泡聚成泡沫",
  "泡沫多少不能说明清洁效果",
  "看商品图可识别的一个特征，追问能否靠外观猜配方",
  "提醒看实际包装的成分表",
  "呼应起泡疑问并引导看商品详情",
];
// held 版每句目标，与 heldTurns 的角色一一对应：
// 阿禾先问泡多是否干净→博士反差纠正→拿膏挤膏时博士旁白→入口到收刷全博士→吐泡漱口抿净后阿禾回应追问回扣。
export const foamHeldAims = [
  "阿禾直接问：牙膏泡沫这么多，是不是刷得越干净",
  "博士冷幽默反差：你给泡沫打分，牙齿可不同意",
  "阿禾不服气反问：泡多难道不是洗得干净",
  "博士激将：不服就亲手刷一次比比看",
  "博士点破误区：泡泡是空气被卷进水里，不是脏东西被洗出来",
  "博士讲刷毛来回搅动把空气卷进唾液和膏体的水里",
  "博士讲一些牙膏加表面活性剂，专门帮泡泡形成",
  "博士讲表活降低水的表面张力，泡膜才撑得住",
  "阿禾放回牙膏时带冲突追问：泡膜越稳是不是刷得越净",
  "博士在阿禾举刷入口时澄清：泡膜稳不等于清洁力强，小泡聚起来只是泡沫",
  "博士在阿禾刷牙时讲泡沫多少不能衡量刷没刷干净",
  "博士强调这是通用原理，不代表这一支的实测",
  "博士打趣：泡沫像抢答的同学，不代表题做对了",
  "博士示意收刷并问还按泡量打分吗，阿禾吐出泡沫不开口",
  "阿禾漱口抿净放好牙刷后服气回扣：原来泡多不加分，并追问怎么挑",
  "博士短答选购要点：看包装成分表，别靠泡量猜",
  "阿禾回扣开头并引导看商品详情",
];
export function assertFocus(plan, info) {
  if (!info.theme) return;
  const opening = plan.dialogue
    .slice(0, 3)
    .map((x) => x.line)
    .join("");
  if (
    !opening.includes(info.name) &&
    !(info.theme === "foam" && opening.includes("牙膏"))
  )
    throw Error("前三句必须明确提到" + info.name);
  if (info.theme === "foam") {
    const text = plan.dialogue.map((t) => t.line).join("");
    if (
      !/牙膏.*泡/.test(plan.title) ||
      !(
        /泡/.test(opening) &&
        /空气/.test(text) &&
        /表面活性剂/.test(text) &&
        /表面张力/.test(text)
      ) ||
      /纸巾|牙膏架|毛细/.test(text)
    )
      throw Error(
        "标题与开头要直问牙膏为什么起泡，正文讲空气、表面活性剂和表面张力",
      );
  }
}
// Composite the actual upload after splitting, so the model never redraws or moves the label.
function badge(ctx, pack) {
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.roundRect(286, 566, 132, 186, 19);
  ctx.fill();
  const scale = Math.min(124 / pack.width, 176 / pack.height);
  ctx.drawImage(
    pack,
    352 - (pack.width * scale) / 2,
    659 - (pack.height * scale) / 2,
    pack.width * scale,
    pack.height * scale,
  );
  ctx.strokeStyle = "#b6e2da";
  ctx.lineWidth = 2;
  ctx.stroke();
}
if (process.platform === "linux")
  GlobalFonts.registerFromPath(
    "/usr/share/fonts/google-noto-cjk/NotoSansCJKsc-Regular.otf",
    "OrbitCN",
  );
export function frameBox(w, h) {
  const ratio = w / h;
  // A card has room for a landscape two-shot without cutting off either face.
  const height = Math.min(544, 432 / ratio),
    width = height * ratio;
  return {
    width,
    height,
    x: (432 - width) / 2,
    y: Math.max(0, Math.min((768 - height) * 0.36, 548 - height)),
  };
}
export async function storyboardCard(play, i, src, photo, path) {
  const panel = play.panels[i],
    line = play.dialogue.findLast((t) => t.shot <= i + 1);
  const img = await loadImage(src),
    canvas = createCanvas(432, 768),
    ctx = canvas.getContext("2d");
  const { width, height, x, y } = frameBox(img.width, img.height);
  const font = '"OrbitCN","PingFang SC",sans-serif';
  ctx.fillStyle = "#102228";
  ctx.fillRect(0, 0, 432, 768);
  if (x > 0.5) {
    ctx.save();
    ctx.filter = "blur(16px)";
    ctx.globalAlpha = 0.62;
    const s = 470 / img.width;
    ctx.drawImage(
      img,
      -19,
      y + (height - img.height * s) / 2,
      470,
      img.height * s,
    );
    ctx.restore();
    ctx.fillStyle = "#102228";
    ctx.fillRect(0, 550, 432, 218);
  }
  ctx.drawImage(img, x, y, width, height);
  const shade = (from, to) => {
    const g = ctx.createLinearGradient(0, from, 0, to);
    g.addColorStop(0, "rgba(9,25,30,0)");
    g.addColorStop(1, "rgba(9,25,30,0.98)");
    ctx.fillStyle = g;
    ctx.fillRect(0, Math.min(from, to), 432, Math.abs(to - from));
  };
  if (y < 70) shade(110, 0);
  if (y + height > 530) {
    shade(490, 550);
    ctx.fillStyle = "rgba(9,25,30,0.98)";
    ctx.fillRect(0, 550, 432, 218);
  }
  ctx.fillStyle = "#90efd5";
  ctx.font = "bold 15px " + font;
  ctx.fillText("拾幕    /    " + panel.phase, 22, 35);
  ctx.textAlign = "right";
  ctx.fillText(String(i + 1).padStart(2, "0") + "   /   22", 410, 35);
  ctx.textAlign = "left";
  if (y > 110) {
    ctx.font = "bold 26px " + font;
    ctx.fillStyle = "#fff";
    ctx.fillText(panel.cue, 22, 87, 388);
  }
  const color = line.role === "阿禾" ? "#ffd788" : "#99eed6";
  ctx.fillStyle = color;
  ctx.fillRect(23, 568, 3, 17);
  ctx.font = "bold 16px " + font;
  ctx.fillText(line.role, 35, 582);
  ctx.font = "14px " + font;
  ctx.fillStyle = "#c2d3d4";
  ctx.fillText(
    (panel.from / 30).toFixed(2) + " – " + (panel.to / 30).toFixed(2) + " s",
    113,
    582,
  );
  ctx.font = "bold 22px " + font;
  ctx.fillStyle = "white";
  let row = "",
    rows = [];
  for (const c of line.line) {
    if (
      ctx.measureText(row + c).width > (i < 10 ? 376 : 234) &&
      !/[。，？！、：]/.test(c)
    ) {
      rows.push(row);
      row = "";
    }
    row += c;
  }
  rows.push(row);
  rows.forEach((r, k) => ctx.fillText(r, 22, 624 + k * 31, i < 10 ? 388 : 248));
  if (i >= 10) badge(ctx, await loadImage(photo));
  await writeFile(path + ".part", await canvas.encode("jpeg", 96));
  await rename(path + ".part", path);
}

// Cross section of a free liquid film with air on both sides. Hydrophilic heads face the water.
export async function foamSection(path) {
  const canvas = createCanvas(864, 972),
    c = canvas.getContext("2d");
  const g = c.createLinearGradient(0, 0, 0, 972);
  g.addColorStop(0, "#142637");
  g.addColorStop(0.5, "#184a69");
  g.addColorStop(1, "#142637");
  c.fillStyle = g;
  c.fillRect(0, 0, 864, 972);
  c.fillStyle = "#217e9e";
  c.fillRect(0, 378, 864, 216);
  c.lineCap = "round";
  for (const d of [-1, 1]) {
    for (let n = 0; n < 12; n++) {
      const x = 36 + 72 * n,
        y = 486 + d * 96;
      c.beginPath();
      c.moveTo(x, y);
      for (let i = 1; i <= 6; i++)
        c.lineTo(x + (i % 2 ? 8 : -8), y + d * i * 16);
      c.strokeStyle = "#ffd68a";
      c.lineWidth = 7;
      c.stroke();
      c.beginPath();
      c.arc(x, y, 20, 0, 2 * Math.PI);
      c.fillStyle = "#83faef";
      c.fill();
    }
  }
  c.textAlign = "center";
  const font = '"OrbitCN","PingFang SC",sans-serif';
  c.fillStyle = "white";
  c.font = "bold 46px " + font;
  c.fillText("泡膜截面示意", 432, 92);
  c.font = "36px " + font;
  for (const y of [224, 761]) c.fillText("空气", 432, y);
  c.fillText("水层", 432, 498);
  c.fillStyle = "#83faef";
  c.fillText("●  亲水头朝水层", 228, 892);
  c.fillStyle = "#ffd68a";
  c.strokeStyle = "#ffd68a";
  c.lineWidth = 5;
  c.beginPath();
  c.moveTo(494, 891);
  c.lineTo(505, 868);
  c.lineTo(516, 891);
  c.lineTo(527, 868);
  c.stroke();
  c.fillText("疏水尾朝空气", 655, 892);
  await writeFile(path, await canvas.encode("jpeg", 96));
}
export async function reviewGrids(j, h) {
  const urls = [];
  for (let k = 0; k < j.panels.length; k += 4) {
    const page = createCanvas(864, 1536),
      ctx = page.getContext("2d");
    for (const [i, id] of j.panels.slice(k, k + 4).entries()) {
      const image = await loadImage(h.media(id));
      ctx.drawImage(image, (i % 2) * 432, Math.floor(i / 2) * 768, 432, 768);
    }
    urls.push(
      "data:image/jpeg;base64," +
        (await page.encode("jpeg", 90)).toString("base64"),
    );
  }
  return urls;
}
