// Steam "two-sided" artwork: Lucy over the Night City sky — v2 (bone/mesh animation)
// Canvas 615x944 -> panels 100 / 397 / 100 with 9px gaps
const sharp = require("sharp");
const fs = require("fs");
const path = require("path");

const S = 2;
const OUT_W = 615, OUT_H = 944;
const W = OUT_W * S, H = OUT_H * S;

const N = 48;
const FPS = 12;
const PAD = 260;

const CHAR = "assets/lucy.png";
const BG_DIR = "build/bgsrc_tall";
const FRAMES = "build/frames_tall";

const CFG = {
  charH: 1620,
  bgBrightness: 0.9,
  bgSaturation: 1.08,
  glowColor: [255, 52, 158],
  glowStrength: 0.42,
  vignette: 0.5,
};

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

async function place(buf, w, h, left, top) {
  let x0 = 0, y0 = 0, x1 = w, y1 = h;
  let dx = left, dy = top;
  if (dx < 0) { x0 = -dx; dx = 0; }
  if (dy < 0) { y0 = -dy; dy = 0; }
  if (dx + (x1 - x0) > W) x1 = x0 + (W - dx);
  if (dy + (y1 - y0) > H) y1 = y0 + (H - dy);
  const cw = x1 - x0, chh = y1 - y0;
  if (cw <= 0 || chh <= 0) return null;
  const cropped = await sharp(buf).extract({ left: x0, top: y0, width: cw, height: chh }).png().toBuffer();
  return { input: cropped, left: dx, top: dy };
}

// ---------- character prep ----------
async function loadChar() {
  const src = await sharp(CHAR).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const w0 = src.info.width, h0 = src.info.height;
  const d0 = src.data;
  const topOf = new Array(w0).fill(0);
  for (let x = 0; x < w0; x++) {
    let y = 0;
    while (y < h0 && d0[(y * w0 + x) * 4 + 3] < 8) y++;
    topOf[x] = y;
  }
  let cx0 = -1, cx1 = -1;
  for (let x = 0; x < w0; x++) {
    if (topOf[x] <= 1) { if (cx0 < 0) cx0 = x; cx1 = x; }
  }
  const CAP = 96;
  const padded = Buffer.alloc(w0 * (h0 + CAP) * 4);
  for (let y = 0; y < h0; y++) d0.copy(padded, ((y + CAP) * w0) * 4, y * w0 * 4, (y + 1) * w0 * 4);
  if (cx0 >= 0) {
    for (let x = cx0; x <= cx1; x++) {
      const u = (x - cx0) / Math.max(1, cx1 - cx0);
      const grow = 80 * Math.pow(Math.sin(Math.PI * u), 0.8);
      const top = CAP - grow;
      for (let y = Math.floor(top); y < CAP; y++) {
        const k = CAP - y;
        const sy = Math.max(topOf[x], Math.min(h0 - 1, k - 1));
        const si = (sy * w0 + x) * 4;
        const di = (y * w0 + x) * 4;
        const feather = smoothstep(top - 3, top + 3, y);
        padded[di] = d0[si]; padded[di + 1] = d0[si + 1]; padded[di + 2] = d0[si + 2];
        padded[di + 3] = Math.round(d0[si + 3] * feather);
      }
    }
  }

  const { data, info } = await sharp(padded, { raw: { width: w0, height: h0 + CAP, channels: 4 } })
    .resize({ height: CFG.charH, kernel: "lanczos3" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;

  // soften the hard left/right cut of the source artwork
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4 + 3;
      const fade = smoothstep(0, 105, x) * smoothstep(0, 105, w - 1 - x);
      data[i] = Math.round(data[i] * fade);
    }
  }

  if (process.env.DEBUG_RAW) {
    await sharp(data, { raw: { width: w, height: h, channels: 4 } }).png().toFile("build/debug_raw_char.png");
  }

  return { data, w, h };
}

// ---------- deformation field ----------
function buildField(ch, t) {
  const GW = 244, GH = 324;
  const fw = GW + 1, fh = GH + 1;
  const fx = new Float32Array(fw * fh);
  const fy = new Float32Array(fw * fh);
  const { w, h } = ch;
  const th = TAU * t;

  const headRot = 0.0078 * Math.sin(th + 0.7) +
                  0.0026 * Math.sin(2 * th + 2.1) +
                  0.0011 * Math.sin(3 * th + 0.3);
  const headBobX = 1.5 * S * Math.sin(th + 1.9);
  const headBobY = 1.1 * S * Math.sin(2 * th + 0.6);
  const px = 0.556 * w, py = 0.642 * h;

  const breath = Math.sin(th - 0.5);
  const breath2 = Math.sin(th - 1.2);

  for (let gy = 0; gy < fh; gy++) {
    const v = gy / GH;
    for (let gx = 0; gx < fw; gx++) {
      const u = gx / GW;
      const x = u * w, y = v * h;

      const Whead = smoothstep(0.73, 0.52, v);
      const Wbody = (1 - Whead) * (1 - smoothstep(0.94, 1.0, v));

      // --- head: rotate around the neck + tiny drift ---
      let dx = (-(y - py) * headRot + headBobX) * Whead;
      let dy = ((x - px) * headRot + headBobY) * Whead;

      // --- body: breathing + chest expansion + asymmetric shoulders ---
      const chest = smoothstep(0.58, 0.92, v);
      let bdx = 1.1 * S * Math.sin(th + 2.0) * Wbody;
      let bdy = -2.1 * S * breath * chest;
      bdx += (u - 0.56) * w * 0.0045 * breath2 * chest;

      const shL = Math.exp(-(Math.pow((u - 0.19) / 0.18, 2) + Math.pow((v - 0.69) / 0.15, 2)));
      const shR = Math.exp(-(Math.pow((u - 0.87) / 0.18, 2) + Math.pow((v - 0.69) / 0.15, 2)));
      bdy += -1.8 * S * breath * shL;
      bdy += -1.3 * S * Math.sin(th - 0.9) * shR;
      bdx += 0.9 * S * Math.sin(th + 0.8) * (shL - shR);

      dx += bdx * Wbody;
      dy += bdy * Wbody;

      // --- hair secondary motion ---
      const face = Math.exp(-2.2 * (Math.pow((u - 0.53) / 0.155, 2) + Math.pow((v - 0.44) / 0.175, 2)));
      const notFace = 1 - 0.92 * clamp(face, 0, 1);

      // crown / top of the bob (lags behind the head)
      const crown = smoothstep(0.47, 0.07, v) *
        Math.exp(-2.0 * Math.pow((u - 0.52) / 0.34, 2)) * notFace;
      const ct = clamp((0.47 - v) / 0.4, 0, 1);
      const crownW = crown * Math.pow(ct, 1.2);
      dx += 7.2 * S * crownW * Math.sin(th + 2.35 + v * 6.0);
      dy += 1.6 * S * crownW * Math.sin(th + 0.9);

      // left side lock
      const lw = lineWeight(u, v, 0.185, 0.29, 0.245, 0.615, 0.05);
      const lW = lw.w * lw.t * notFace;
      dx += 4.8 * S * lW * Math.sin(th + 1.25 - v * 2.3);
      dy += 1.3 * S * lW * Math.sin(th + 0.2);

      // right side bob
      const rw = lineWeight(u, v, 0.775, 0.28, 0.875, 0.55, 0.055);
      const rW = rw.w * rw.t * notFace;
      dx += 4.2 * S * rW * Math.sin(th + 3.55 - v * 1.8);
      dy += 1.1 * S * rW * Math.sin(th + 2.4);

      // long blonde strand (root above the cheek, tip on the chest)
      const st = strandWeight(u, v);
      const sW = st.w * Math.pow(st.t, 1.1) * (1 - 0.35 * clamp(face, 0, 1));
      dx += 6.4 * S * sW * Math.sin(th + 0.35 - st.t * 1.9);
      dy += 1.6 * S * sW * Math.sin(th + 2.35 - st.t * 1.2);

      // fine flutter across the hair
      const hairW = clamp(crownW + lW + rW + sW, 0, 1);
      dx += 0.85 * S * hairW * Math.sin(3 * th + u * 10 + v * 8);
      dy += 0.65 * S * hairW * Math.cos(3 * th + u * 8 - v * 9);

      fx[gy * fw + gx] = dx;
      fy[gy * fw + gx] = dy;
    }
  }
  return { fx, fy, fw, fh, GW, GH };
}

function lineWeight(u, v, x0, y0, x1, y1, rad) {
  const vx = x1 - x0, vy = y1 - y0;
  const wx = u - x0, wy = v - y0;
  const len2 = vx * vx + vy * vy;
  let t = (wx * vx + wy * vy) / len2;
  t = clamp(t, 0, 1);
  const cx = x0 + vx * t, cy = y0 + vy * t;
  const d = Math.hypot(u - cx, v - cy);
  return { w: Math.exp(-Math.pow(d / rad, 2) * 1.6), t };
}

function strandWeight(u, v) {
  // polyline root -> mid -> tip
  const pts = [[0.615, 0.30], [0.605, 0.55], [0.552, 0.80]];
  let best = 1e9, bestT = 0, total = 0;
  const lens = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const l = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    lens.push(l); total += l;
  }
  let acc = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
    const vx = x1 - x0, vy = y1 - y0;
    const len2 = vx * vx + vy * vy;
    let t = ((u - x0) * vx + (v - y0) * vy) / len2;
    t = clamp(t, 0, 1);
    const cx = x0 + vx * t, cy = y0 + vy * t;
    const d = Math.hypot(u - cx, v - cy);
    if (d < best) {
      best = d;
      bestT = (acc + t * lens[i]) / total;
    }
    acc += lens[i];
  }
  return { w: Math.exp(-Math.pow(best / 0.052, 2) * 1.8), t: bestT };
}

function sampleField(field, u, v) {
  const gx = clamp(u * field.GW, 1, field.GW - 2);
  const gy = clamp(v * field.GH, 1, field.GH - 2);
  const x0 = Math.floor(gx), y0 = Math.floor(gy);
  const tx = gx - x0, ty = gy - y0;
  const cr = (p0, p1, p2, p3, t) =>
    p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
  const fw = field.fw, fh = field.fh;
  const xs = [
    clamp(x0 - 1, 0, fw - 1), x0,
    clamp(x0 + 1, 0, fw - 1), clamp(x0 + 2, 0, fw - 1),
  ];
  const rows = [];
  for (let r = 0; r < 4; r++) {
    const y = clamp(y0 - 1 + r, 0, fh - 1);
    const base = y * fw;
    const ax = [field.fx[base + xs[0]], field.fx[base + xs[1]], field.fx[base + xs[2]], field.fx[base + xs[3]]];
    const ay = [field.fy[base + xs[0]], field.fy[base + xs[1]], field.fy[base + xs[2]], field.fy[base + xs[3]]];
    rows.push([cr(ax[0], ax[1], ax[2], ax[3], tx), cr(ay[0], ay[1], ay[2], ay[3], tx)]);
  }
  return [
    cr(rows[0][0], rows[1][0], rows[2][0], rows[3][0], ty),
    cr(rows[0][1], rows[1][1], rows[2][1], rows[3][1], ty),
  ];
}

function warp(ch, field) {
  const { w, h, data } = ch;
  const out = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [dx, dy] = sampleField(field, (x + 0.5) / w, (y + 0.5) / h);
      const sx = x - dx, sy = y - dy;
      const o = (y * w + x) * 4;
      if (sx < 0 || sy < 0 || sx >= w - 1 || sy >= h - 1) continue;
      const x0 = Math.floor(sx), y0 = Math.floor(sy);
      const tx = sx - x0, ty = sy - y0;
      const i00 = (y0 * w + x0) * 4;
      const i10 = i00 + 4;
      const i01 = i00 + w * 4;
      const i11 = i01 + 4;
      for (let c = 0; c < 4; c++) {
        const a = data[i00 + c] * (1 - tx) + data[i10 + c] * tx;
        const b = data[i01 + c] * (1 - tx) + data[i11 + c] * tx;
        out[o + c] = Math.round(a * (1 - ty) + b * ty);
      }
    }
  }
  // unpremultiply for PNG encoding
  for (let i = 0; i < out.length; i += 4) {
    const a = out[i + 3];
    if (a > 0 && a < 255) {
      const k = 255 / a;
      out[i] = Math.min(255, Math.round(out[i] * k));
      out[i + 1] = Math.min(255, Math.round(out[i + 1] * k));
      out[i + 2] = Math.min(255, Math.round(out[i + 2] * k));
    }
  }
  return out;
}

// ---------- lighting / effects ----------
async function buildGlow(ch) {
  const pw = ch.w + PAD * 2, ph = ch.h + PAD * 2;
  const alpha = Buffer.alloc(pw * ph);
  for (let y = 0; y < ch.h; y++) {
    for (let x = 0; x < ch.w; x++) {
      alpha[(y + PAD) * pw + (x + PAD)] = ch.data[(y * ch.w + x) * 4 + 3];
    }
  }
  const raw = { width: pw, height: ph, channels: 1 };
  const soft = await sharp(alpha, { raw }).blur(14).raw().toBuffer();
  const tight = Buffer.alloc(pw * ph);
  for (let i = 0; i < pw * ph; i++) tight[i] = clamp(soft[i] - alpha[i], 0, 255);
  const ring = await sharp(tight, { raw }).blur(30).raw().toBuffer();
  const wide = await sharp(alpha, { raw }).blur(110).raw().toBuffer();
  const mask = Buffer.alloc(pw * ph);
  for (let i = 0; i < pw * ph; i++) mask[i] = clamp(ring[i] * 0.9 + wide[i] * 0.1, 0, 255);
  return { mask, w: pw, h: ph };
}

function glowPNG(glow, strength) {
  const { mask, w, h } = glow;
  const rgba = Buffer.alloc(w * h * 4);
  const [r, g, b] = CFG.glowColor;
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = r; rgba[i * 4 + 1] = g; rgba[i * 4 + 2] = b;
    rgba[i * 4 + 3] = Math.round(clamp(mask[i] * strength, 0, 255));
  }
  return sharp(rgba, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();
}

async function rimPNG(rgbaBuf, w, h) {
  const alpha = Buffer.alloc(w * h);
  for (let i = 0; i < w * h; i++) alpha[i] = rgbaBuf[i * 4 + 3];
  const raw = { width: w, height: h, channels: 1 };
  const soft = await sharp(alpha, { raw }).blur(4).raw().toBuffer();
  const edge = Buffer.alloc(w * h);
  for (let i = 0; i < w * h; i++) edge[i] = clamp(Math.abs(soft[i] - alpha[i]) * 2.4, 0, 255);
  const ring = await sharp(edge, { raw }).blur(8).raw().toBuffer();
  const out = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const s = smoothstep(0.1, 0.7, x / w);
      const r = 80 + 175 * s;
      const g = 215 - 155 * s;
      const b = 255 - 100 * s;
      out[i * 4] = r; out[i * 4 + 1] = g; out[i * 4 + 2] = b;
      out[i * 4 + 3] = Math.round(ring[i] * 0.8);
    }
  }
  return sharp(out, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();
}

function particlePNG(p, glitchBoost) {
  const buf = Buffer.alloc(W * H * 4);
  const add = (cx, cy, radius, r, g, b, a) => {
    const x0 = Math.max(0, Math.floor(cx - radius)), x1 = Math.min(W - 1, Math.ceil(cx + radius));
    const y0 = Math.max(0, Math.floor(cy - radius)), y1 = Math.min(H - 1, Math.ceil(cy + radius));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const d = Math.hypot(x - cx, y - cy) / radius;
        if (d > 1) continue;
        const f = Math.pow(1 - d, 2.2) * a;
        const i = (y * W + x) * 4;
        buf[i] = Math.min(255, buf[i] + r * f);
        buf[i + 1] = Math.min(255, buf[i + 1] + g * f);
        buf[i + 2] = Math.min(255, buf[i + 2] + b * f);
        buf[i + 3] = Math.min(255, buf[i + 3] + 255 * f);
      }
    }
  };
  for (let i = 0; i < 60; i++) {
    const seed = i * 7.31;
    const speed = 14 + (i % 6) * 7;
    const y = H - (((i * 173.7 + p * speed * 22) % (H + 160)) - 80);
    const x = (i * 211.7 + Math.sin(p * TAU + seed) * (18 + (i % 4) * 12)) % W;
    const size = 1.4 + (i % 6) * 0.8;
    const tw = 0.55 + 0.45 * Math.sin(p * TAU * 2 + seed * 3);
    const cyan = i % 3 === 0;
    add(x, y, size, cyan ? 150 : 255, cyan ? 240 : 130, cyan ? 255 : 215, 0.1 + 0.16 * tw);
  }
  const stars = [
    [70, 150, 2.6], [170, 320, 1.8], [40, 470, 1.5], [120, 90, 1.4],
    [260, 180, 1.2], [30, 250, 1.1], [210, 600, 1.3], [95, 740, 1.0],
    [330, 420, 1.1], [520, 140, 1.5], [575, 350, 1.2], [450, 260, 1.0],
  ];
  for (const [x, y, s] of stars) {
    const tw = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(p * TAU * 2 + x * 0.13 + y * 0.07));
    add(x, y, s * 3, 210, 225, 255, 0.2 * tw);
  }
  if (glitchBoost > 0) {
    for (let i = 0; i < 14; i++) {
      const x = (i * 131 + Math.round(p * 100)) % W;
      const y = (i * 271 + Math.round(p * 300)) % H;
      add(x, y, 2, 255, 90, 180, 0.45 * glitchBoost);
    }
  }
  return sharp(buf, { raw: { width: W, height: H, channels: 4 } }).png().toBuffer();
}

function radialPNG(cx, cy, radius, color, strength, aspect = 1) {
  const buf = Buffer.alloc(W * H * 4);
  const [r, g, b] = color;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const d = Math.hypot(x - cx, (y - cy) * aspect) / radius;
      if (d >= 1) continue;
      const f = Math.pow(1 - d, 2.4) * strength;
      const i = (y * W + x) * 4;
      buf[i] = r; buf[i + 1] = g; buf[i + 2] = b;
      buf[i + 3] = Math.round(255 * f);
    }
  }
  return sharp(buf, { raw: { width: W, height: H, channels: 4 } }).png().toBuffer();
}

function vignettePNG() {
  const buf = Buffer.alloc(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const nx = (x - W / 2) / (W / 2);
      const ny = (y - H / 2) / (H / 2);
      const r = Math.min(1, Math.hypot(nx * 0.82, ny * 0.62));
      const f = 1 - CFG.vignette * Math.pow(r, 2.4) * 0.55;
      const i = (y * W + x) * 4;
      buf[i] = 255 * f; buf[i + 1] = 255 * f; buf[i + 2] = 255 * f; buf[i + 3] = 255;
    }
  }
  return sharp(buf, { raw: { width: W, height: H, channels: 4 } }).png().toBuffer();
}

function glitchChar(base, w, h, amount, seed) {
  const out = Buffer.from(base);
  const split = Math.round(4 * amount);
  for (let y = 0; y < h; y++) {
    const row = y * w * 4;
    const rowCopy = Buffer.from(base.subarray(row, row + w * 4));
    for (let x = 0; x < w; x++) {
      const xr = clamp(x - split, 0, w - 1);
      const xb = clamp(x + split, 0, w - 1);
      out[row + x * 4] = rowCopy[xr * 4];
      out[row + x * 4 + 2] = rowCopy[xb * 4 + 2];
    }
  }
  let s = seed >>> 0;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const bands = 6 + Math.floor(rnd() * 4);
  for (let b = 0; b < bands; b++) {
    const by = Math.floor(rnd() * h);
    const bh = Math.floor(10 + rnd() * 90);
    const shift = Math.round((rnd() - 0.5) * 28 * amount);
    for (let y = by; y < Math.min(h, by + bh); y++) {
      const row = y * w * 4;
      const rowCopy = Buffer.from(out.subarray(row, row + w * 4));
      for (let x = 0; x < w; x++) {
        const sx = clamp(x - shift, 0, w - 1);
        rowCopy.copy(out, row + x * 4, sx * 4, sx * 4 + 4);
      }
    }
  }
  return out;
}

// ---------- frame ----------
async function renderFrame(i, ch, glow, vig, halo) {
  const p = i / N;
  const bgFile = path.join(BG_DIR, `f${String(i + 1).padStart(3, "0")}.png`);
  const bg0 = await sharp(bgFile)
    .modulate({ brightness: CFG.bgBrightness, saturation: CFG.bgSaturation })
    .blur(0.55)
    .png()
    .toBuffer();

  const scale = 1.025 + 0.007 * Math.sin(p * TAU);
  const bg = await sharp(bg0)
    .resize(Math.round(W * scale), Math.round(H * scale))
    .extract({
      left: Math.round((W * scale - W) / 2 + 5 * Math.sin(p * TAU)),
      top: Math.round((H * scale - H) / 2 + 6 * Math.sin(p * TAU + 1)),
      width: W, height: H,
    })
    .png()
    .toBuffer();

  let g = 0, gs = 0;
  if (i >= 22 && i <= 24) { g = [0.45, 1, 0.55][i - 22]; gs = 1; }
  if (i >= 35 && i <= 37) { g = [0.5, 0.85, 0.3][i - 35]; gs = 0.8; }
  if (i >= 45 && i <= 46) { g = [0.55, 0.2][i - 45]; gs = 0.5; }

  const pulse = 0.5 + 0.5 * Math.sin(p * TAU - Math.PI / 2);
  const glowStrength = CFG.glowStrength * (0.8 + 0.3 * pulse) * (1 + 0.5 * g);
  const glowLayer = await glowPNG(glow, glowStrength);

  const field = buildField(ch, p);
  let cdata = warp(ch, field);
  if (g > 0) cdata = glitchChar(cdata, ch.w, ch.h, g, 1234 + i * 77);
  const charPng = await sharp(cdata, { raw: { width: ch.w, height: ch.h, channels: 4 } }).png().toBuffer();
  if (process.env.DEBUG_CHAR) fs.writeFileSync(`build/debug_char_${i}.png`, charPng);
  const rim = await rimPNG(cdata, ch.w, ch.h);

  // placement: gentle drift of the whole figure, bottom flush with the canvas
  const charX = Math.round((W - ch.w) / 2 + 1.2 * S * Math.sin(p * TAU + 0.4));
  const charTop = H - ch.h;

  const particles = await particlePNG(p, gs);
  const glowPos = await place(glowLayer, glow.w, glow.h, charX - PAD, charTop - PAD);
  const charPos = await place(charPng, ch.w, ch.h, charX, charTop);
  const rimPos = await place(rim, ch.w, ch.h, charX, charTop);

  const layers = [];
  layers.push({ input: halo, left: 0, top: 0, blend: "screen" });
  if (glowPos) layers.push({ input: glowPos.input, left: glowPos.left, top: glowPos.top, blend: "screen" });
  if (charPos) layers.push({ input: charPos.input, left: charPos.left, top: charPos.top });
  if (rimPos) layers.push({ input: rimPos.input, left: rimPos.left, top: rimPos.top, blend: "screen" });
  layers.push({ input: particles, left: 0, top: 0, blend: "screen" });
  layers.push({ input: vig, left: 0, top: 0, blend: "multiply" });

  if (g > 0.55) {
    const bar = await sharp({
      create: { width: W, height: 3, channels: 4, background: { r: 255, g: 160, b: 220, alpha: 0.45 } },
    }).png().toBuffer();
    layers.push({ input: bar, left: 0, top: Math.round(420 + (i % 5) * 130), blend: "screen" });
  }

  const composed = await sharp(bg).composite(layers).png().toBuffer();
  return sharp(composed)
    .resize(OUT_W, OUT_H, { kernel: "lanczos3" })
    .modulate({ saturation: 1.03 })
    .png()
    .toBuffer();
}

(async () => {
  fs.mkdirSync(FRAMES, { recursive: true });
  const ch = await loadChar();
  const glow = await buildGlow(ch);
  const vig = await vignettePNG();
  const halo = await radialPNG(W * 0.5, H * 0.42, W * 0.72, [255, 50, 145], 0.09, 0.85);

  const only = process.argv.slice(2).map(Number).filter((n) => !Number.isNaN(n));
  const idxs = only.length ? only : [...Array(N).keys()];
  for (const i of idxs) {
    const buf = await renderFrame(i, ch, glow, vig, halo);
    fs.writeFileSync(path.join(FRAMES, `f${String(i).padStart(3, "0")}.png`), buf);
    process.stdout.write(`frame ${i}\n`);
  }
})();
