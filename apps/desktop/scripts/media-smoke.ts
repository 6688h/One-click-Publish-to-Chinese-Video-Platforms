import { app } from "electron";
import ffmpegStatic from "ffmpeg-static";
import { spawn } from "node:child_process";
import { rm } from "node:fs/promises";
import path from "node:path";
import { MediaManager } from "../src/main/media";

function run(binary: string, args: string[]) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(binary, args, { windowsHide: true });
    let stderr = "";
    child.stderr.on("data", (chunk) => { stderr += String(chunk); });
    child.on("error", reject);
    child.on("close", (code) => code === 0 ? resolve() : reject(new Error(stderr)));
  });
}

app.whenReady().then(async () => {
  if (!ffmpegStatic) throw new Error("FFmpeg missing");
  const samplePath = path.join(app.getPath("temp"), `original-publisher-smoke-${Date.now()}.mp4`);
  try {
    await run(ffmpegStatic, [
      "-hide_banner", "-loglevel", "error",
      "-f", "lavfi", "-i", "testsrc2=size=720x1280:rate=25",
      "-f", "lavfi", "-i", "sine=frequency=660:sample_rate=44100",
      "-t", "3", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", "-y", samplePath,
    ]);
    const manager = new MediaManager();
    const selection = await manager.open(samplePath);
    const prepared = await manager.prepareVideo(selection.sessionId);
    if (selection.frames.length !== 6) throw new Error(`Expected 6 frames, got ${selection.frames.length}`);
    if (selection.width !== 720 || selection.height !== 1280) throw new Error("Unexpected dimensions");
    process.stdout.write(JSON.stringify({ frames: selection.frames.length, duration: selection.duration, dimensions: `${selection.width}x${selection.height}`, prepared: path.basename(prepared) }));
  } finally {
    await rm(samplePath, { force: true });
    app.quit();
  }
}).catch((error) => {
  process.stderr.write(error instanceof Error ? error.stack ?? error.message : String(error));
  app.exit(1);
});
