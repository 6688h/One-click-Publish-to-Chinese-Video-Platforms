import { spawn } from "node:child_process";

export type MediaProbe = {
  width?: number;
  height?: number;
  durationSeconds?: number;
  videoCodec?: string;
  audioCodec?: string;
  raw?: unknown;
};

export async function probeMedia(path: string): Promise<MediaProbe> {
  const executable = process.env.FFPROBE_PATH ?? "ffprobe";
  const output = await new Promise<string>((resolve, reject) => {
    const process = spawn(executable, [
      "-v", "error",
      "-print_format", "json",
      "-show_format",
      "-show_streams",
      path,
    ]);
    let stdout = "";
    let stderr = "";
    process.stdout.on("data", (chunk) => (stdout += chunk.toString()));
    process.stderr.on("data", (chunk) => (stderr += chunk.toString()));
    process.once("error", reject);
    process.once("close", (code) => code === 0 ? resolve(stdout) : reject(new Error(stderr || `ffprobe exited ${code}`)));
  });
  const raw = JSON.parse(output) as {
    streams?: Array<{ codec_type?: string; codec_name?: string; width?: number; height?: number }>;
    format?: { duration?: string };
  };
  const video = raw.streams?.find((stream) => stream.codec_type === "video");
  const audio = raw.streams?.find((stream) => stream.codec_type === "audio");
  if (!video) throw new Error("上傳文件中沒有可識別的視頻流");
  return {
    width: video.width,
    height: video.height,
    durationSeconds: raw.format?.duration ? Number(raw.format.duration) : undefined,
    videoCodec: video.codec_name,
    audioCodec: audio?.codec_name,
    raw,
  };
}

