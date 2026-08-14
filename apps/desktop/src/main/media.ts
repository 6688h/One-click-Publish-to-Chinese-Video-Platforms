import { app } from "electron";
import ffmpegStatic from "ffmpeg-static";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { VideoSelection } from "../shared/types";

type ProbeResult = {
  duration: number;
  width: number;
  height: number;
  videoCodec: string;
  audioCodec?: string;
};

export type MediaSession = {
  id: string;
  videoPath: string;
  tempDir: string;
  duration: number;
  width: number;
  height: number;
  size: number;
  formatName: string;
  videoCodec: string;
  audioCodec?: string;
  frames: Map<string, string>;
};

const VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".mkv", ".m4v", ".avi", ".webm"]);

function binaryPath(value: string | null) {
  if (!value) throw new Error("安装包中未找到 FFmpeg");
  return app.isPackaged ? value.replace("app.asar", "app.asar.unpacked") : value;
}

async function run(binary: string, args: string[]) {
  await new Promise<void>((resolve, reject) => {
    const process = spawn(binary, args, { windowsHide: true });
    let stderr = "";
    process.stderr.on("data", (chunk) => {
      stderr += String(chunk);
      if (stderr.length > 12_000) stderr = stderr.slice(-12_000);
    });
    process.on("error", reject);
    process.on("close", (code) => code === 0 ? resolve() : reject(new Error(stderr.trim() || `媒体处理失败（${code}）`)));
  });
}

async function probe(videoPath: string): Promise<ProbeResult> {
  return new Promise((resolve, reject) => {
    const process = spawn(binaryPath(ffmpegStatic), ["-hide_banner", "-i", videoPath], { windowsHide: true });
    let stderr = "";
    process.stderr.on("data", (chunk) => { stderr += String(chunk); });
    process.on("error", reject);
    process.on("close", () => {
      const durationMatch = /Duration:\s*(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(stderr);
      const videoLine = stderr.split(/\r?\n/).find((line) => /Video:/.test(line));
      if (!durationMatch || !videoLine) return reject(new Error("无法读取视频时长或画面信息"));
      const videoMatch = /Video:\s*([^,\s]+).*?[,\s](\d{2,5})x(\d{2,5})(?:[,\s]|$)/.exec(videoLine);
      if (!videoMatch) return reject(new Error("无法读取视频分辨率"));
      const audioLine = stderr.split(/\r?\n/).find((line) => /Audio:/.test(line));
      const audioMatch = audioLine ? /Audio:\s*([^,\s]+)/.exec(audioLine) : null;
      const duration = Number(durationMatch[1]) * 3600 + Number(durationMatch[2]) * 60 + Number(durationMatch[3]);
      resolve({
        duration,
        width: Number(videoMatch[2]),
        height: Number(videoMatch[3]),
        videoCodec: videoMatch[1],
        audioCodec: audioMatch?.[1],
      });
    });
  });
}

export function keyframeTimes(duration: number) {
  const safeDuration = Math.max(duration, 0.5);
  const ratios = [0.08, 0.24, 0.4, 0.56, 0.72, 0.88];
  return ratios.map((ratio) => Math.min(Math.max(safeDuration * ratio, 0), Math.max(safeDuration - 0.08, 0)));
}

export class MediaManager {
  private readonly sessions = new Map<string, MediaSession>();
  private readonly root: string;

  constructor() {
    this.root = path.join(app.getPath("temp"), "original-publisher");
  }

  get(sessionId: string) {
    return this.sessions.get(sessionId);
  }

  async cleanupExpired() {
    await mkdir(this.root, { recursive: true });
    const { readdir } = await import("node:fs/promises");
    const entries = await readdir(this.root, { withFileTypes: true });
    await Promise.all(entries.filter((entry) => entry.isDirectory()).map(async (entry) => {
      const candidate = path.resolve(this.root, entry.name);
      if (!candidate.startsWith(path.resolve(this.root) + path.sep)) return;
      try {
        const info = await stat(candidate);
        if (Date.now() - info.mtimeMs > 24 * 60 * 60 * 1_000) await rm(candidate, { recursive: true, force: true });
      } catch { /* another app instance may be cleaning the same directory */ }
    }));
  }

  async open(videoPath: string): Promise<VideoSelection> {
    if (!VIDEO_EXTENSIONS.has(path.extname(videoPath).toLowerCase())) throw new Error("请选择常见视频文件（MP4、MOV、MKV、AVI 或 WebM）");
    const resolved = await realpath(videoPath);
    const file = await stat(resolved);
    if (!file.isFile()) throw new Error("选择的路径不是视频文件");
    const metadata = await probe(resolved);
    if (!metadata.width || !metadata.height) throw new Error("没有在文件中识别到可用的视频画面");
    const duration = metadata.duration;
    if (!Number.isFinite(duration) || duration <= 0) throw new Error("无法确定视频时长");

    const id = randomUUID();
    const tempDir = path.join(this.root, id);
    await mkdir(tempDir, { recursive: true });
    const session: MediaSession = {
      id,
      videoPath: resolved,
      tempDir,
      duration,
      width: metadata.width,
      height: metadata.height,
      size: file.size,
      formatName: path.extname(resolved).toLowerCase(),
      videoCodec: metadata.videoCodec,
      audioCodec: metadata.audioCodec,
      frames: new Map(),
    };
    this.sessions.set(id, session);

    const frames = [];
    for (const [index, time] of keyframeTimes(duration).entries()) {
      const frameId = `frame-${index + 1}`;
      const framePath = path.join(tempDir, `${frameId}.jpg`);
      await run(binaryPath(ffmpegStatic), [
        "-hide_banner", "-loglevel", "error", "-ss", time.toFixed(3), "-i", resolved,
        "-frames:v", "1", "-vf", "scale=640:-2", "-q:v", "3", "-y", framePath,
      ]);
      session.frames.set(frameId, framePath);
      frames.push({ id: frameId, time, dataUrl: `data:image/jpeg;base64,${(await readFile(framePath)).toString("base64")}` });
    }

    return {
      sessionId: id,
      name: path.basename(resolved),
      duration,
      width: metadata.width,
      height: metadata.height,
      size: file.size,
      mediaUrl: `media://video/${id}`,
      frames,
    };
  }

  async saveCover(sessionId: string, dataUrl: string) {
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error("视频会话已失效，请重新选择视频");
    const match = /^data:image\/(jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    if (!match) throw new Error("封面图片格式无效");
    const buffer = Buffer.from(match[2], "base64");
    if (buffer.byteLength > 15 * 1024 * 1024) throw new Error("封面图片过大");
    const coverPath = path.join(session.tempDir, "cover.jpg");
    await writeFile(coverPath, buffer);
    return coverPath;
  }

  async prepareVideo(sessionId: string) {
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error("视频会话已失效，请重新选择视频");
    const isMp4 = path.extname(session.videoPath).toLowerCase() === ".mp4";
    const compatible = isMp4 && session.videoCodec === "h264" && (!session.audioCodec || session.audioCodec === "aac");
    if (compatible) return session.videoPath;
    const output = path.join(session.tempDir, "publish-ready.mp4");
    try {
      await stat(output);
      return output;
    } catch { /* transcode below */ }
    await run(binaryPath(ffmpegStatic), [
      "-hide_banner", "-loglevel", "error", "-i", session.videoPath,
      "-map", "0:v:0", "-map", "0:a:0?", "-c:v", "libx264", "-preset", "fast", "-crf", "21",
      "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-y", output,
    ]);
    return output;
  }
}
