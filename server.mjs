import { queue, limit } from "./queue.mjs";
import { submission, produce } from "./background.mjs";
import { series } from "./series.mjs";
import { orbitQueue } from "./orbit.mjs";
import { orbitFilm } from "./orbit-film.mjs";
import { match } from "./match.mjs";
import { library } from "./works.mjs";
import { archive, inspect, master } from "./factory.mjs";
import { auditFrames } from "./ai.mjs";
import { beat } from "./beat.mjs";
import { analyze } from "./rhythm.mjs";
import { film } from "./film.mjs";
import { videoTask, museConfig } from "./muse.mjs";
import { adapt, modelList, batchScripts, researchPhoto } from "./ai.mjs";
import { readFile } from "node:fs/promises";
import http from "node:http";
import { spawn } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import { stat, mkdir, rm, writeFile, rename } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
process.chdir(fileURLToPath(new URL(".", import.meta.url)));
await mkdir(".data/works", { recursive: true });
const works = library(".data");
const orbit = orbitQueue(".data/orbit", { frame, media, input, run });
// Server-private scratch space for AIFF/PCM intermediates; never served by
// /media and never mixed into the public media id namespace.
const tmpRoot = ".data/private";
await mkdir(tmpRoot, { recursive: true, mode: 0o700 });
const orbitCut = orbitFilm(".data/orbit-film", {
  sourceDir: ".data/orbit",
  media,
  input,
  run,
  probe,
  frame,
  normalize,
  works,
  lastFrame,
  sliceClip,
  tmp: async () => {
    const dir = tmpRoot + "/" + randomUUID();
    await mkdir(dir, { mode: 0o700 });
    return dir;
  },
});
const port = Number(process.env.PORT || 4386),
  host = "127.0.0.1:" + port;
const types = {
  html: "text/html; charset=utf-8",
  css: "text/css",
  mjs: "text/javascript",
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
};
function check(ok, msg = "参数错误") {
  if (!ok) throw Error(msg);
}
function media(id) {
  check(
    /^[a-f0-9-]{36}\.(mp4|mov|webm|png|jpg|jpeg|webp|mp3|wav|m4a)$/.test(id),
  );
  return ".data/" + id;
}
function run(binary, args) {
  return new Promise((resolve, reject) => {
    const proc = spawn(binary, args, {
      timeout: 180000,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "",
      err = "";
    proc.stdout.on("data", (b) => (out += b));
    proc.stderr.on("data", (b) => (err = (err + b).slice(-100000)));
    proc.on("error", () => reject(Error("请安装 FFmpeg 和 ffprobe")));
    proc.on("close", (code) => {
      if (code !== 0) {
        console.error(err.slice(-500));
        reject(Error("媒体处理失败，请检查格式、时长和文件完整性"));
      } else resolve(out + err);
    });
  });
}
function input(path) {
  return [
    "-protocol_whitelist",
    "file",
    "-format_whitelist",
    "mov,matroska,webm,image2,png_pipe,jpeg_pipe,webp_pipe,wav,mp3",
    "-i",
    path,
  ];
}
async function probe(path) {
  return JSON.parse(
    await run("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "stream=codec_type:format=duration",
      "-of",
      "json",
      ...input(path),
    ]),
  );
}
async function upload(req, url) {
  const id = randomUUID() + "." + url.searchParams.get("ext"),
    path = media(id);
  try {
    await pipeline(req, createWriteStream(path, { flags: "wx" }));
    const info = await probe(path),
      duration = Number(info.format.duration) || 0;
    const kind = /\.(png|jpe?g|webp)$/.test(id)
      ? "image"
      : /\.(mp3|wav|m4a)$/.test(id)
        ? "audio"
        : "video";
    check(
      info.streams.some(
        (s) => s.codec_type === (kind === "audio" ? "audio" : "video"),
      ),
      "格式与扩展名不符",
    );
    check(kind === "image" || duration > 0, "无法读取时长");
    const cuts = [0];
    if (url.searchParams.has("detect")) {
      check(
        kind === "video" && duration >= 1 && duration <= 360,
        "参考片支持 1 至 360 秒视频",
      );
      const log = await run("ffmpeg", [
        "-hide_banner",
        "-nostats",
        ...input(path),
        "-an",
        "-vf",
        "fps=8,scale=192:-2,scdet=threshold=9",
        "-f",
        "null",
        "-",
      ]);
      for (const m of log.matchAll(/lavfi.scd.time: ([\d.]+)/g)) {
        let t = +m[1];
        if (t - cuts.at(-1) >= 0.75 && duration - t >= 0.75 && cuts.length < 80)
          cuts.push(t);
      }
    }
    if (url.searchParams.has("detect"))
      await writeFile(
        path + ".cuts",
        JSON.stringify({ id, duration, kind, cuts }),
      );
    return { id, duration: kind === "image" ? 0 : duration, kind, cuts };
  } catch (e) {
    await rm(path, { force: true });
    throw e;
  }
}
const encode = limit(1);
const kinetic = (...args) => encode(() => encodeKinetic(...args));
const assemble = (...args) => encode(() => encodeShots(...args));
async function render(req) {
  let buf = [];
  for await (const part of req) buf.push(part);
  return assemble(JSON.parse(Buffer.concat(buf)));
}
async function encodeKinetic(req, url) {
  const frames = Number(url.searchParams.get("frames")),
    bpm = Number(url.searchParams.get("bpm")),
    phase = Number(url.searchParams.get("phase"));
  check(
    Number.isInteger(frames) &&
      frames >= 25 &&
      frames <= 1500 &&
      Number.isInteger(bpm) &&
      bpm >= 84 &&
      bpm <= 156 &&
      phase >= 0 &&
      phase <= 0.72,
  );

  const dir = ".data/" + randomUUID();
  try {
    await mkdir(dir);
    await pipeline(req, createWriteStream(dir + "/frames.mjpg"));
    await writeFile(
      dir + "/music.pcm",
      url.searchParams.get("mute") === "1"
        ? Buffer.alloc(frames * 7680)
        : beat(frames / 25, bpm, phase),
    );
    const output = dir + "/video.mp4";
    await run("ffmpeg", [
      "-v",
      "error",
      "-f",
      "mjpeg",
      "-framerate",
      "25",
      "-i",
      dir + "/frames.mjpg",
      "-f",
      "s16le",
      "-ar",
      "48000",
      "-ac",
      "2",
      "-i",
      dir + "/music.pcm",
      "-t",
      String(frames / 25),
      "-pix_fmt",
      "yuv420p",
      "-c:v",
      "libx264",
      "-crf",
      "17",
      "-preset",
      "veryfast",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-movflags",
      "+faststart",
      output,
    ]);
    const count = await run("ffprobe", [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=nb_frames",
      "-of",
      "json",
      output,
    ]);
    check(
      Number(JSON.parse(count).streams[0].nb_frames) === frames,
      "动效帧不完整，请重新导出",
    );
    const id = randomUUID() + ".mp4";
    await rename(output, media(id));
    return { id };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
async function encodeShots(shots, exact = false) {
  const dir = ".data/" + randomUUID();
  try {
    await mkdir(dir);

    check(Array.isArray(shots) && shots.length && shots.length <= 100);
    let list = "",
      total = 0;
    for (const [i, s] of shots.entries()) {
      const t = s.seconds;
      total += t;
      check(
        Number.isFinite(t) && t >= 0.25 && total <= 600,
        "每段至少 0.25 秒，全片最长 600 秒",
      );
      const layers = exact && s.layers ? s.layers : [s.overlay];
      const png = dir + "/" + i + ".png";
      check(/^data:image\/png;base64,/.test(layers[0]));
      await writeFile(png, Buffer.from(layers[0].split(",")[1], "base64"));
      const clip = s.clip ? media(s.clip) : null;
      const args = ["-hide_banner", "-loglevel", "error"];
      let audio = null,
        layer = 0;
      if (clip) {
        const meta = await probe(clip);
        if (!/(png|jpe?g|webp)$/.test(clip)) {
          check(+meta.format.duration + 0.04 >= t, "视频过短，请调整镜头时长");
          if (meta.streams.some((x) => x.codec_type === "audio")) audio = 0;
        } else args.push("-loop", "1");
        args.push(...input(clip));
        layer = 1;
      }
      args.push("-loop", "1", "-i", png);
      if (s.voice) {
        args.push(...input(media(s.voice)));
        audio = layer + 1;
      }
      if (audio === null) {
        args.push("-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo");
        audio = layer + 1;
      }
      const baseFilter =
        "[0:v]scale=720:1280:force_original_aspect_ratio=decrease:out_range=tv,format=yuv420p,pad=720:1280:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=25,tpad=stop_mode=clone:stop_duration=0.1[bg]";
      let filter = clip
        ? baseFilter + ";[bg][1:v]overlay=shortest=1[v]"
        : "[0:v]fps=25[v]";
      if (exact && s.layers) {
        check(clip && s.starts?.length === layers.length, "分段字幕缺少时间");
        filter = baseFilter;
        for (const [k, data] of layers.entries()) {
          if (k) {
            const extra = dir + "/" + i + "-" + k + ".png";
            await writeFile(extra, Buffer.from(data.split(",")[1], "base64"));
            args.push(...input(extra));
          }
          const end = s.starts[k + 1] ?? Math.round(t * 25);
          filter +=
            ";[" +
            (k ? "sub" + k : "bg") +
            "][" +
            (k ? k + 2 : 1) +
            ":v]overlay=enable='between(n," +
            s.starts[k] +
            "," +
            (end - 1) +
            ")'[" +
            (k === layers.length - 1 ? "v" : "sub" + (k + 1)) +
            "]";
        }
      }
      args.push(
        "-filter_complex",
        filter,
        "-map",
        "[v]",
        "-map",
        audio + ":a:0",
        "-af",
        "apad",
        "-t",
        String(t),
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        exact ? "pcm_s16le" : "aac",
        "-ar",
        "48000",
        "-ac",
        "2",
        dir + "/" + i + (exact ? ".mov" : ".mp4"),
      );
      await run("ffmpeg", args);
      list += "file " + i + (exact ? ".mov\n" : ".mp4\n");
    }
    await writeFile(dir + "/list", list);
    await run("ffmpeg", [
      "-loglevel",
      "error",
      "-f",
      "concat",
      "-safe",
      "1",
      "-i",
      dir + "/list",
      "-c",
      "copy",
      ...(exact ? ["-c:a", "aac", "-b:a", "160k", "-t", "30"] : []),
      "-movflags",
      "+faststart",
      dir + "/out.mp4",
    ]);
    const id = randomUUID() + ".mp4";
    await rename(dir + "/out.mp4", media(id));
    return { id };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function frame(id, t) {
  const path = media(id);
  const still = t === undefined;
  check(
    still ? /\.(png|jpe?g|webp)$/.test(path) : /\.(mp4|mov|webm)$/.test(path),
  );
  const dest = ".data/" + randomUUID() + ".jpg";
  try {
    await run("ffmpeg", [
      "-loglevel",
      "error",
      ...(still ? [] : ["-ss", String(t)]),
      ...input(path),
      "-frames:v",
      "1",
      "-an",
      "-vf",
      "scale=512:512:force_original_aspect_ratio=decrease",
      "-q:v",
      "3",
      dest,
    ]);
    const jpg = await readFile(dest);
    return "data:image/jpeg;base64," + jpg.toString("base64");
  } finally {
    await rm(dest, { force: true });
  }
}
async function normalize(temp, seconds, episode = false) {
  const meta = await probe(temp);
  const actual = Number(meta.format.duration);
  check(
    actual > 0 &&
      actual < 600 &&
      meta.streams.some((x) => x.codec_type === "video"),
    "Muse 返回文件无有效视频流",
  );
  const id = randomUUID() + ".mp4";
  const skip = episode ? Math.min(0.42, actual * 0.08) : 0;
  const keepAudio =
    !episode && meta.streams.some((x) => x.codec_type === "audio");
  const stretch = Math.max(keepAudio ? 0.8 : 1, seconds / (actual - skip));
  try {
    await run("ffmpeg", [
      "-loglevel",
      "error",
      ...(skip ? ["-ss", String(skip)] : []),
      ...input(temp),
      ...(keepAudio
        ? [
            "-map",
            "0:v:0",
            "-map",
            "0:a:0",
            "-af",
            "asetpts=PTS-STARTPTS,atempo=" + 1 / stretch + ",apad",
            "-c:a",
            "aac",
            "-b:a",
            "160k",
            "-ar",
            "48000",
            "-ac",
            "2",
          ]
        : ["-an"]),
      "-vf",
      "setpts=" +
        stretch +
        "*(PTS-STARTPTS),scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=25,tpad=stop_mode=clone:stop_duration=0.3",
      "-t",
      String(seconds),
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      media(id),
    ]);
    const out = await probe(media(id));
    check(
      Number(out.format.duration) + 0.04 >= seconds,
      "Muse 镜头过短，请核对任务",
    );
    return {
      id,
      name: "Muse 镜头.mp4",
      kind: "video",
      duration: Number(out.format.duration),
      originalDuration: actual,
      originalAudio: keepAudio,
    };
  } catch (e) {
    await rm(media(id), { force: true });
    throw e;
  }
}
// 2.0 剧情段：取上一段有效结尾的真实画面（倒数0.12秒内最后一帧）作下段首帧。
// 返回持久化媒体ID（.data/uuid.jpg），由 h.frame 编码后发送；不接受外部URL。
async function lastFrame(clip) {
  const path = media(clip);
  check(/\.(mp4|mov|webm)$/.test(path));
  const meta = await probe(path);
  const dur = Number(meta.format.duration);
  check(dur > 0.3, "上一段素材过短，无法提取结尾画面");
  const id = randomUUID() + ".jpg";
  await run("ffmpeg", [
    "-loglevel", "error",
    "-ss", String(Math.max(0, dur - 0.12)),
    ...input(path),
    "-frames:v", "1",
    "-an",
    "-vf", "scale=512:512:force_original_aspect_ratio=decrease",
    "-q:v", "3",
    media(id),
  ]);
  check((await stat(media(id))).size > 0, "结尾画面为空");
  return id;
}
// 把段素材按原22镜时间线切回单镜；保留段内原声供逐句核对。
// 直接按30fps时间轴取帧（与合成端 shotFrames 同一公式），累计恒等于1530帧，
// 不受25fps换算的浮点/取整漂移影响；合成端会统一重采样到30fps。
async function sliceClip(clip, offset, seconds) {
  const src = media(clip);
  check(/\.(mp4|mov|webm)$/.test(src) && seconds > 0);
  const meta = await probe(src);
  const hasAudio = meta.streams.some((x) => x.codec_type === "audio");
  const frames = Math.round(seconds * 30);
  check(Math.abs(frames / 30 - seconds) < 1e-6, "镜头时长须为30fps整帧");
  const id = randomUUID() + ".mp4";
  try {
    await run("ffmpeg", [
      "-loglevel", "error",
      "-ss", String(Math.round(offset * 30) / 30),
      ...input(src),
      "-map", "0:v:0",
      ...(hasAudio
        ? ["-map", "0:a:0", "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2"]
        : ["-an"]),
      "-vf",
      "fps=30,tpad=stop_mode=clone:stop_duration=0.3,trim=end_frame=" +
        frames + ",setpts=N/30/TB",
      "-frames:v", String(frames),
      "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p",
      "-movflags", "+faststart",
      media(id),
    ]);
    const out = JSON.parse(
      await run("ffprobe", [
        "-v", "error", "-select_streams", "v:0",
        "-show_entries", "stream=nb_frames", "-of", "json", ...input(media(id)),
      ]),
    );
    check(
      Number(out.streams[0].nb_frames) === frames,
      "剧情段切分帧数不符，请核对任务",
    );
    return { id, originalAudio: hasAudio };
  } catch (e) {
    await rm(media(id), { force: true });
    throw e;
  }
}
async function muse(req) {
  check(Number(req.headers["content-length"]) <= 32000);
  const chunks = [];
  for await (const c of req) chunks.push(c);
  let data;
  try {
    data = JSON.parse(Buffer.concat(chunks));
  } catch {
    throw Error("无效的 Muse 参数");
  }
  return videoTask(data, { picture: (id) => frame(id), normalize });
}
let writing = false;
async function script(req, path) {
  check(!writing, "已有改编任务正在进行");
  check(Number(req.headers["content-length"]) < 16384);
  writing = true;
  try {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    let data;
    try {
      data = JSON.parse(Buffer.concat(chunks));
    } catch {
      throw Error("参数格式有误");
    }
    if (path === "/research") return await researchPhoto(data.photo, frame);
    return await (path === "/scripts" ? batchScripts : adapt)(data, frame);
  } finally {
    writing = false;
  }
}
const command = await queue(".data/background", (j, stage) =>
  produce(j, stage, {
    media,
    probe,
    input,
    frame,
    assemble,
    kinetic,
    works,
    video: (data) => videoTask(data, { picture: (id) => frame(id), normalize }),
  }),
);
http
  .createServer(async (req, res) => {
    try {
      check(req.headers.host === host, "仅允许本机访问");
      const u = new URL(req.url, "http://" + host),
        path = u.pathname;
      res.setHeader("X-Content-Type-Options", "nosniff");
      if (
        ["GET", "HEAD"].includes(req.method) &&
        ["/batch.html", "/studio.html"].includes(path)
      ) {
        res.writeHead(302, {
          Location: path === "/batch.html" ? "/" : "/#works",
          "Cache-Control": "no-store",
        });
        res.end();
        return;
      }
      if (req.method === "GET" && path === "/works") {
        res.setHeader("Content-Type", "application/json");
        res.setHeader("Cache-Control", "no-store");
        res.end(JSON.stringify(await works.list()));
        return;
      }
      if (req.method === "GET" && path === "/models") {
        res.setHeader("Content-Type", "application/json");
        res.setHeader("Cache-Control", "no-store");
        res.end(
          JSON.stringify({
            ...modelList(),
            muse: {
              ...museConfig(),
              localVoice: process.platform === "darwin",
            },
          }),
        );
        return;
      }
      if (req.method === "POST") {
        check(
          req.headers.origin === "http://" + host &&
            req.headers["x-shimu"] === "1",
        );
        check(
          Number(req.headers["content-length"]) <=
            (["/upload", "/kinetic"].includes(path) ? 320 : 40) * 1024 ** 2,
          "上传文件过大",
        );
        if (["/pack", "/inspect", "/master", "/audit"].includes(path)) {
          const chunks = [];
          for await (const c of req) chunks.push(c);
          const data = JSON.parse(Buffer.concat(chunks));
          if (path === "/pack") return await archive(data, res, media);
          const result =
            path === "/audit"
              ? await auditFrames(data, frame)
              : await (path === "/inspect" ? inspect : master)(data, {
                  media,
                  run,
                  input,
                  probe,
                });
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(result));
          return;
        }
        if (path === "/rhythm" || path === "/kinetic") {
          res.setHeader("Content-Type", "application/json");
          if (path === "/kinetic")
            res.end(
              JSON.stringify(
                await works.publish(await kinetic(req, u), req.headers),
              ),
            );
          else {
            const file = media(u.searchParams.get("video"));
            check(/\.(mp4|webm|mov)$/.test(file));
            res.end(
              JSON.stringify(
                await analyze(
                  file,
                  await probe(file),
                  u.searchParams.get("mode"),
                  input,
                ),
              ),
            );
          }
          return;
        }
        if (path === "/film") {
          const chunks = [];
          for await (const c of req) chunks.push(c);
          const task = await film(JSON.parse(Buffer.concat(chunks)), {
            media,
            probe,
            run,
            frame,
            normalize,
            render: assemble,
          });
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(task));
          return;
        }
        if (path === "/background") {
          check(Number(req.headers["content-length"]) <= 24000);
          const chunks = [];
          for await (const c of req) chunks.push(c);
          const data = JSON.parse(Buffer.concat(chunks));
          const result = await command({
            ...data,
            input:
              data.op === "submit" ? await submission(data, media) : undefined,
          });
          res.setHeader("Content-Type", "application/json");
          res.setHeader("Cache-Control", "no-store");
          res.end(JSON.stringify(result));
          return;
        }
        if (path === "/series") {
          check(Number(req.headers["content-length"]) <= 512 * 1024);
          const chunks = [];
          for await (const c of req) chunks.push(c);
          const result = await series(JSON.parse(Buffer.concat(chunks)), {
            media,
            probe,
            run,
            input,
            frame,
          });
          res.setHeader("Content-Type", "application/json");
          res.setHeader("Cache-Control", "no-store");
          res.end(JSON.stringify(result));
          return;
        }
        if (path === "/orbit") {
          check(Number(req.headers["content-length"]) <= 4096);
          const chunks = [];
          for await (const c of req) chunks.push(c);
          const result = await orbit(JSON.parse(Buffer.concat(chunks)));
          res.setHeader("Content-Type", "application/json");
          res.setHeader("Cache-Control", "no-store");
          res.end(JSON.stringify(result));
          return;
        }
        if (path === "/orbit-film") {
          check(Number(req.headers["content-length"]) <= 4096);
          const chunks = [];
          for await (const c of req) chunks.push(c);
          const result = await orbitCut(JSON.parse(Buffer.concat(chunks)));
          res.setHeader("Content-Type", "application/json");
          res.setHeader("Cache-Control", "no-store");
          res.end(JSON.stringify(result));
          return;
        }
        if (path === "/match") {
          check(Number(req.headers["content-length"]) <= 12000);
          const chunks = [];
          for await (const c of req) chunks.push(c);
          const data = JSON.parse(Buffer.concat(chunks));
          const result = await match(data, {
            media,
            probe,
            run,
            input,
            frame,
            works,
          });
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(result));
          return;
        }
        if (path === "/muse") {
          const task = await muse(req);
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(task));
          return;
        }
        if (["/adapt", "/scripts", "/research"].includes(path)) {
          const plan = await script(req, path);
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(plan));
          return;
        }
        check(path === "/upload" || path === "/render");
        const result = await (path === "/upload"
          ? upload(req, u)
          : render(req).then((r) => works.publish(r, req.headers)));
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify(result));
        return;
      }
      check(req.method === "GET" || req.method === "HEAD");
      const name = path === "/" ? "index.html" : path.slice(1);
      const f = path.startsWith("/media/")
        ? media(path.slice(7))
        : /^[a-z][a-z-]*\.(html|mjs|css|png)$/.test(name)
          ? "public/" + name
          : null;
      check(f, "不存在");
      const { size } = await stat(f);
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || "");
      const start = range ? +range[1] : 0,
        end = range && range[2] ? Math.min(size - 1, +range[2]) : size - 1;
      check(start <= end);
      if (range) {
        res.statusCode = 206;
        res.setHeader(
          "Content-Range",
          "bytes " + start + "-" + end + "/" + size,
        );
      }
      res.setHeader("Accept-Ranges", "bytes");
      res.setHeader("Content-Length", end - start + 1);
      res.setHeader("Content-Type", types[f.split(".").pop()]);
      if (req.method === "HEAD") res.end();
      else createReadStream(f, { start, end }).pipe(res);
    } catch (e) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      res.statusCode = 400;
      res.end(e.code ? "文件不可用" : e.message);
    }
  })
  .listen(port, "127.0.0.1", () => console.log("拾幕 http://" + host));
