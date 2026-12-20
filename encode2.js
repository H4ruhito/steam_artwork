const sharp = require("sharp");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const FF = path.join(__dirname, "node_modules", "ffmpeg-static", "ffmpeg.exe");
const SRC = path.join(__dirname, "build", "frames_tall");
const OUT = path.join(__dirname, "build", "two");
const N = Number(process.env.N || 40);
const SRC_N = 48;
const FPS = Number(process.env.FPS || 10);
const COLORS = Number(process.env.COLORS || 224);
const DITHER = process.env.DITHER || "sierra2_4a";
const TAG = process.env.TAG || "test";
const ONLY = process.env.ONLY || "";

const PARTS = {
  main: { left: 0, width: 506, colors: COLORS },
  side: { left: 515, width: 100, colors: 256 },
};

(async () => {
  for (const [name, p] of Object.entries(PARTS)) {
    if (ONLY && ONLY !== name) continue;
    fs.mkdirSync(path.join(OUT, name), { recursive: true });
    for (let i = 0; i < N; i++) {
      const si = Math.min(SRC_N - 1, Math.round((i * SRC_N) / N));
      await sharp(path.join(SRC, `f${String(si).padStart(3, "0")}.png`))
        .extract({ left: p.left, top: 0, width: p.width, height: 944 })
        .png()
        .toFile(path.join(OUT, name, `f${String(i).padStart(3, "0")}.png`));
    }
    const args = [
      "-y", "-hide_banner", "-loglevel", "error",
      "-framerate", String(FPS),
      "-i", path.join(OUT, name, "f%03d.png"),
      "-filter_complex",
      `[0:v]split[a][b];[a]palettegen=max_colors=${p.colors}:stats_mode=full[p];[b][p]paletteuse=dither=${DITHER}:diff_mode=rectangle`,
      "-loop", "0",
      path.join(__dirname, "build", `${TAG}_${name}.gif`),
    ];
    execFileSync(FF, args, { stdio: "inherit" });
    const st = fs.statSync(path.join(__dirname, "build", `${TAG}_${name}.gif`));
    console.log(name, st.size, (st.size / 1048576).toFixed(2) + " MiB");
  }
})();
