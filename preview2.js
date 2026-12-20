const sharp = require("sharp");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const FF = path.join(__dirname, "node_modules", "ffmpeg-static", "ffmpeg.exe");
const SRC = path.join(__dirname, "build", "frames_tall");
const OUT = path.join(__dirname, "build", "preview2");
const N = 48;

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  for (let i = 0; i < N; i++) {
    const f = path.join(SRC, `f${String(i).padStart(3, "0")}.png`);
    const buf = await sharp({ create: { width: 615, height: 944, channels: 3, background: { r: 9, g: 4, b: 18 } } })
      .composite([
        { input: await sharp(f).extract({ left: 0, top: 0, width: 506, height: 944 }).png().toBuffer(), left: 0, top: 0 },
        { input: await sharp(f).extract({ left: 515, top: 0, width: 100, height: 944 }).png().toBuffer(), left: 515, top: 0 },
      ])
      .png()
      .toBuffer();
    fs.writeFileSync(path.join(OUT, `f${String(i).padStart(3, "0")}.png`), buf);
    if (i === 0) fs.writeFileSync(path.join(__dirname, "preview.png"), buf);
  }
  execFileSync(FF, [
    "-y", "-hide_banner", "-loglevel", "error",
    "-framerate", "12", "-i", path.join(OUT, "f%03d.png"),
    "-vf", "pad=616:944:0:0:black",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20", "-movflags", "+faststart",
    path.join(__dirname, "preview.mp4"),
  ], { stdio: "inherit" });
  console.log("preview done");
})();
