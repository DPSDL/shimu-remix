// Only these locally authored camera notes can enter a job. Never send gallery
// text, dialogue, sample identities or URLs to a generation endpoint.
const looks = {
  时尚特写: "用柔和侧光勾勒材质，保留真实纹理，焦点干净。",
  自拍Vlog: "保留自然环境光与生活感，手持时只留轻微呼吸感。",
  男友POV视角互动: "互动时注意视线落点和自然停顿，前后景层次清楚。",
  "80/90年代怀旧视频": "低反差胶片质感，细颗粒和柔和高光，商品颜色准确。",
  转场与变装特效: "仅在原有切点前后对齐主体位置与动作方向，不自行变装。",
  电影感剧情短片: "用光影层次突出叙事重点，保留动作前后的反应。",
  舞蹈与动作表演: "保持重心和肢体轨迹连贯，在原节拍上自然收势。",
  纪实与自然风光: "自然散射光，真实环境层次，保持空间纵深。",
  古风与东方美学: "构图适当留白，明暗过渡柔和，保留材质细节。",
  其他视频: "按原片景别保持主体轮廓清晰，前后景自然分离。",
};
const details = [
  [/逆光|轮廓光/, "保留轮廓光细节。"],
  [/浅景深|背景虚化/, "轻柔分离背景，商品标识仍清晰。"],
  [/微距|特写/, "近景突出细节，不额外切镜。"],
  [/跟拍|跟随/, "跟随运动时保持主体在画面中的比例。"],
  [/固定机位|固定镜头/, "静态镜头避免漂移。"],
  [/胶片|颗粒/, "暗部保留细微纹理。"],
];
export function cameraNote([slug, title, topic, , , text]) {
  if (!Object.hasOwn(looks, topic)) return null;
  const cues = details.filter(([re]) => text.split(/[。，；\n]/).some(
    part => !/不|禁止|避免|不要|无|拒绝/.test(part) && re.test(part)
  )).slice(0, 2).map(([, cue]) => cue);
  return { slug, title, cue: looks[topic] + cues.join("") };
}
export const guidance = note => note
  ? "仅在符合原片动作、机位、时序及商品外观时参考以下摄影建议：" + note.cue
  : "";
