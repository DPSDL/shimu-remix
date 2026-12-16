import { randomUUID, createHash } from "node:crypto";
import { link, mkdir, writeFile, rename, rm, stat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolve, dirname } from "node:path";
import { pipeline } from "node:stream/promises";
import { beat } from "./beat.mjs";
const exec = promisify(execFile);
export function entryName(name) {
  if (
    typeof name !== "string" ||
    !/^([\p{L}\p{N}_-]{1,80}\/){2}[\p{L}\p{N}_-]{1,80}\.mp4$/u.test(name)
  )
    throw Error("压缩包路径无效");
  return name;
}
export async function archive(rows, res, media) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 5000)
    throw Error("打包清单无效");
  const dir = resolve(".data", randomUUID());
  await mkdir(dir);
  try {
    const manifest = [];
    for (const row of rows) {
      const name = entryName(row.name);
      if (!row.id.endsWith(".mp4")) throw Error("仅支持 MP4");
      const path = dir + "/" + name;
      await mkdir(dirname(path), { recursive: true });
      await link(media(row.id), path);
      manifest.push({ name, review: row.review, shots: row.shots });
    }
    await writeFile(dir + "/manifest.json", JSON.stringify(manifest, null, 2));
    // zipfile sets UTF-8 flags on both directory entries and file headers.
    await exec(
      "python3",
      [
        "-I",
        "-c",
        `from pathlib import Path
import zipfile,sys
with zipfile.ZipFile(sys.argv[1],"x",allowZip64=True) as archive:
 for item in sorted(Path(".").rglob("*")):
  if item.is_file(): archive.write(item,item.as_posix())`,
        dir + ".zip",
      ],
      { cwd: dir, timeout: 180000 },
    ).catch((e) => {
      throw Error(
        e.code === "ENOENT"
          ? "打包需要 Python 3"
          : "打包失败，请检查剩余磁盘空间",
      );
    });
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", "attachment; filename=shimu.zip");
    res.setHeader("Content-Length", (await stat(dir + ".zip")).size);
    await pipeline(createReadStream(dir + ".zip"), res);
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(dir + ".zip", { force: true });
  }
}
export async function master(data, { media, run, input, probe }) {
  const { id, narration, music, bpm, phase, shots } = data;
  const file = media(id);
  if (
    !file.endsWith(".mp4") ||
    !Array.isArray(shots) ||
    !shots.length ||
    shots.length > 80 ||
    !(bpm >= 84 && bpm <= 156 && phase >= 0 && phase <= 1)
  )
    throw Error("音轨参数无效");
  const duration = shots.reduce((s, x) => s + x.seconds, 0);
  if (!Number.isFinite(duration) || duration < 0.95 || duration > 60.01)
    throw Error("时长不正确");
  const dir = ".data/" + randomUUID();
  await mkdir(dir);
  try {
    const args = ["-v", "error", ...input(file)];
    const filters = [],
      tracks = [];
    if (music) {
      await writeFile(dir + "/beat.pcm", beat(duration, bpm, phase));
      args.push(
        "-f",
        "s16le",
        "-ar",
        "48000",
        "-ac",
        "2",
        "-i",
        dir + "/beat.pcm",
      );
    } else args.push("-i", file);
    filters.push("[1:a]volume=" + (narration ? 0.22 : 1) + "[bed]");
    tracks.push("[bed]");
    let offset = 0;
    const warnings = [];
    if (narration) {
      if (process.platform !== "darwin")
        throw Error("请在 macOS 安装中文系统语音");
      for (const [i, s] of shots.entries()) {
        if (
          typeof s.line !== "string" ||
          s.line.length > 128 ||
          !(s.seconds >= 0.25)
        )
          throw Error("请检查台词和时长");
        const line = s.line.replace(/[\[\]]/g, "").trim();
        if (line) {
          const voice = dir + "/" + i + ".aiff";
          await run("/usr/bin/say", [
            "-v",
            "Tingting",
            "-r",
            "265",
            "-o",
            voice,
            "--",
            line,
          ]);
          const length = Number(
            JSON.parse(
              await run("ffprobe", [
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "json",
                voice,
              ]),
            ).format.duration,
          );
          const speed = Math.max(1, length / (s.seconds - 0.05));
          if (speed > 1.65)
            warnings.push("第 " + (i + 1) + " 镜配音过快，请精简台词");
          args.push("-i", voice);
          const n = tracks.length;
          filters.push(
            "[" +
              (n + 1) +
              ":a]aresample=48000,atempo=" +
              speed +
              ",atrim=duration=" +
              s.seconds +
              ",adelay=" +
              Math.round(offset * 1000) +
              ":all=1[v" +
              n +
              "]",
          );
          tracks.push("[v" + n + "]");
        }
        offset += s.seconds;
      }
    }
    filters.push(
      tracks.join("") +
        "amix=inputs=" +
        tracks.length +
        ":duration=first:normalize=0,alimiter=limit=0.96[a]",
    );
    const result = randomUUID() + ".mp4";
    await run("ffmpeg", [
      ...args,
      "-filter_complex",
      filters.join(";"),
      "-map",
      "0:v",
      "-map",
      "[a]",
      "-c:v",
      "copy",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-t",
      String(duration),
      "-movflags",
      "+faststart",
      dir + "/out.mp4",
    ]);
    await rename(dir + "/out.mp4", media(result));
    return { id: result, warnings };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
export async function inspect({ id, duration }, { media, run, input }) {
  const path = media(id);
  if (!path.endsWith(".mp4") || !Number.isFinite(duration))
    throw Error("请检查视频");
  const info = JSON.parse(
    await run("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "stream=codec_type,width,height,duration:format=duration",
      "-of",
      "json",
      ...input(path),
    ]),
  );
  const video = info.streams.find((x) => x.codec_type === "video"),
    audio = info.streams.find((x) => x.codec_type === "audio");
  const warnings = [];
  if (video?.width !== 720 || video?.height !== 1280) warnings.push("尺寸异常");
  if (Math.abs(info.format.duration - duration) > 0.16)
    warnings.push("时长偏差");
  if (!audio || Math.abs(audio.duration - video?.duration) > 0.16)
    warnings.push("音视频时长异常");
  const log = await run("ffmpeg", [
    "-hide_banner",
    "-nostats",
    "-xerror",
    ...input(path),
    "-t",
    "61",
    "-vf",
    "scale=160:-2,blackdetect=d=0.35,freezedetect=n=-55dB:d=2",
    "-af",
    "volumedetect",
    "-f",
    "null",
    "-",
  ]);
  if (log.includes("black_start:")) warnings.push("疑似黑屏");
  if (log.includes("freeze_start:")) warnings.push("疑似长时间重复画面");
  if (/max_volume: -(?:inf|9\d)/.test(log)) warnings.push("音轨静音");
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return {
    warnings,
    hash: hash.digest("hex"),
    duration: +info.format.duration,
  };
}
