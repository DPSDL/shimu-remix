import { test } from "node:test";
import assert from "node:assert/strict";
import { pulse, visuals, timing, analyze } from "../rhythm.mjs";
import { beat } from "../beat.mjs";
import { editedProject, labelShots } from "../public/kinetic.mjs";
import { remix } from "../public/remix.mjs";

test("节拍检测区分静音、持续音、单次敲击和非默认速度", () => {
  const samples = new Int16Array(8000 * 8);
  assert.equal(pulse(samples), null);
  samples.fill(900);
  assert.equal(pulse(samples), null);
  samples.fill(0);
  samples.fill(13000, 800, 1000);
  assert.equal(pulse(samples), null);
  for (let n = 0; n < 12; n++)
    samples.fill(13000, 800 + n * 4800, 1000 + n * 4800);
  assert.deepEqual(pulse(samples), { bpm: 100, phase: 0.1 });
});
test("白底多组色块自动变装，无变化使用滑切", () => {
  const pixels = Buffer.alloc(48 * 64 * 3 * 24, 255);
  assert.equal(visuals(pixels).palette, false);
  for (let i = 0; i < 24; i++)
    for (let j = 0; j < 800; j++) {
      const offset = 3 * (i * 3072 + j);
      pixels[offset + Math.floor(i / 8)] = 0;
    }
  const result = visuals(pixels);
  assert.ok(result.palette);
  assert.equal(result.changes.length, 2);
  assert.equal(timing(3, result, null, "auto").style, "palette");
  assert.equal(timing(3, result, null, "slide").style, "slide");
});
test("切点量化到25帧，避开片头和片尾，时长限制在调用模型前生效", async () => {
  const spec = timing(
    12,
    {
      palette: false,
      changes: [0.05, 2.3, 4.77, 11.9].map((at) => ({ at, score: 1 })),
    },
    { bpm: 100, phase: 0.1 },
    "auto",
  );
  assert.equal(spec.style, "slide");
  assert.equal(spec.anchors[0], 0);
  assert.ok(spec.anchors.length > 2);
  for (const t of spec.anchors.slice(1)) {
    assert.ok(Math.abs(t * 25 - Math.round(t * 25)) < 1e-6);
    assert.ok(Math.abs((t - 0.1) / 0.6 - Math.round((t - 0.1) / 0.6)) < 0.035);
    assert.ok(t <= 11.28);
  }
  await assert.rejects(
    analyze("file", { format: { duration: 65 } }, "auto"),
    /60/,
  );
});
test("卡点版精修使用修改后的图、字幕和镜长，不覆盖原稿", () => {
  const pics = [
    { id: "a", kind: "image" },
    { id: "b", kind: "image" },
  ];
  const project = remix(
    { cuts: [0, 2, 4], duration: 6, name: "参考" },
    pics,
    "牙膏",
    "",
  );
  project.rhythm = { style: "palette" };
  labelShots(project, "牙膏");
  const shots = structuredClone(project.shots);
  shots[0].clip = pics[1];
  shots[0].seconds = 3;
  shots[0].line = "选个颜色";
  const edit = editedProject(project, shots);
  assert.equal(edit.ref.duration, 7);
  assert.equal(edit.shots[1].start, 3);
  assert.equal(edit.shots[0].caption, "选个颜色");
  assert.equal(edit.products[0].id, "b");
  assert.equal(project.ref.duration, 6);
  shots[0].voice = { id: "x" };
  assert.throws(() => editedProject(project, shots), /配音/);
});
test("配乐与导出时长相同，立体声非静音", () => {
  const pcm = beat(2.24, 100, 0.1);
  assert.equal(pcm.length, 107520 * 4);
  assert.ok(pcm.some((x) => x !== 0));
});
