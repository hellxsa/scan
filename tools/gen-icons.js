// 生成扩展图标：圆角渐变底 + 二维码定位块图案
const fs = require('fs');
const zlib = require('zlib');
const path = require('path');

const OUT_DIR = path.join(__dirname, '..', 'icons');
const SS = 4; // 超采样倍数，用于抗锯齿

function crc32(buf) {
  let table = crc32.table;
  if (!table) {
    table = crc32.table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
  }
  let crc = -1;
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const body = Buffer.concat([typeBuf, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePNG(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ---------- 绘制工具（归一化坐标 0~1） ---------- */
function inRoundRect(x, y, rx, ry, rw, rh, r) {
  if (x < rx || y < ry || x > rx + rw || y > ry + rh) return false;
  const cx = Math.min(Math.max(x, rx + r), rx + rw - r);
  const cy = Math.min(Math.max(y, ry + r), ry + rh - r);
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= r * r;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function draw(size) {
  const w = size * SS;
  const h = size * SS;
  const buf = Buffer.alloc(w * h * 4, 0);

  const CX1 = [0x3b, 0x82, 0xf6]; // 蓝
  const CX2 = [0x6d, 0x5c, 0xf5]; // 紫

  // 定位块：白色外框 + 中心白色实心
  const placeBlock = (x, y, bx, by, s) => {
    const lx = x - bx;
    const ly = y - by;
    if (lx < 0 || ly < 0 || lx > s || ly > s) return false;
    if (!inRoundRect(lx, ly, 0, 0, s, s, s * 0.03)) return false;
    const hole = s * 0.30;
    if (inRoundRect(lx, ly, hole, hole, s - hole * 2, s - hole * 2, s * 0.02)) return true; // 中心方块
    const ringIn = s * 0.19;
    if (inRoundRect(lx, ly, ringIn, ringIn, s - ringIn * 2, s - ringIn * 2, s * 0.02)) return false; // 框内空白
    return true; // 外框
  };

  const blocks = [
    [0.13, 0.13, 0.29],
    [0.58, 0.13, 0.29],
    [0.13, 0.58, 0.29],
  ];
  // 右下角散点，看起来更像二维码
  const dots = [
    [0.58, 0.58, 0.115],
    [0.725, 0.58, 0.115],
    [0.58, 0.725, 0.115],
  ];

  const placeDot = (x, y, dx, dy, ds) => {
    const lx = x - dx;
    const ly = y - dy;
    if (lx < 0 || ly < 0 || lx > ds || ly > ds) return false;
    return inRoundRect(lx, ly, 0, 0, ds, ds, ds * 0.22);
  };

  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      const x = (px + 0.5) / w;
      const y = (py + 0.5) / h;
      const i = (py * w + px) * 4;

      if (!inRoundRect(x, y, 0, 0, 1, 1, 0.235)) continue;

      const t = Math.min(1, Math.max(0, (x * 0.55 + y * 0.45)));
      let r = lerp(CX1[0], CX2[0], t);
      let g = lerp(CX1[1], CX2[1], t);
      let b = lerp(CX1[2], CX2[2], t);

      let white = false;
      for (const [bx, by, s] of blocks) if (placeBlock(x, y, bx, by, s)) { white = true; break; }
      if (!white) {
        for (const [dx, dy, ds] of dots) {
          if (placeDot(x, y, dx, dy, ds)) { white = true; break; }
        }
      }

      if (white) {
        r = 255;
        g = 255;
        b = 255;
      }
      buf[i] = Math.round(r);
      buf[i + 1] = Math.round(g);
      buf[i + 2] = Math.round(b);
      buf[i + 3] = 255;
    }
  }

  // 下采样
  const out = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const i = ((y * SS + sy) * w + (x * SS + sx)) * 4;
          const alpha = buf[i + 3] / 255;
          r += buf[i] * alpha;
          g += buf[i + 1] * alpha;
          b += buf[i + 2] * alpha;
          a += buf[i + 3];
        }
      }
      const o = (y * size + x) * 4;
      const n = SS * SS;
      const alphaAvg = a / n;
      if (alphaAvg > 0) {
        const wsum = a / 255 || 1;
        out[o] = Math.round(r / wsum);
        out[o + 1] = Math.round(g / wsum);
        out[o + 2] = Math.round(b / wsum);
      }
      out[o + 3] = Math.round(alphaAvg);
    }
  }
  return encodePNG(size, size, out);
}

if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });
for (const size of [16, 32, 48, 128]) {
  const file = path.join(OUT_DIR, `icon${size}.png`);
  fs.writeFileSync(file, draw(size));
  console.log('wrote', file, fs.statSync(file).size, 'bytes');
}
