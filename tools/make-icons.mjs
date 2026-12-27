// Рисует иконки PWA без внешних библиотек: тёмное поле и три жёлто-зелёных столбика.
// Запуск: node tools/make-icons.mjs
import { writeFile } from "node:fs/promises";
import { deflateSync } from "node:zlib";

// oklch -> sRGB (0..255)
function oklch(L, C, h) {
  const a = C * Math.cos((h * Math.PI) / 180), b = C * Math.sin((h * Math.PI) / 180);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b, m_ = L - 0.1055613458 * a - 0.0638541728 * b, s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ ** 3, m = m_ ** 3, s = s_ ** 3;
  const lin = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return lin.map((c) => Math.round(255 * Math.min(1, Math.max(0, c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055))));
}

const INK = oklch(0.16, 0.08, 260);
const VOLT = oklch(0.88, 0.2, 120);
const CLEAR = [0, 0, 0, 0];
const BARS = [0.42, 0.64, 0.86]; // высоты столбиков

// Квадрат со скруглёнными углами (или без них) и столбики, выровненные по низу.
function render(size, { radius = 0, inset = 0, transparent = false, barInset = 0 } = {}) {
  const px = new Uint8Array(size * size * 4);
  const half = 0.5 - inset, r = radius;
  const bw = 0.16, gap = 0.09, total = BARS.length * bw + (BARS.length - 1) * gap;
  const bottom = 0.4 - barInset; // столбики занимают центральные 80% высоты, снизу вверх
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const acc = [0, 0, 0];
      let cov = 0;
      for (let sy = 0; sy < 4; sy++) {
        for (let sx = 0; sx < 4; sx++) {
          const u = (x + (sx + 0.5) / 4) / size - 0.5, v = (y + (sy + 0.5) / 4) / size - 0.5;
          const dx = Math.max(Math.abs(u) - (half - r), 0), dy = Math.max(Math.abs(v) - (half - r), 0);
          if (Math.hypot(dx, dy) > r) continue;
          cov++;
          let color = INK;
          if (Math.abs(v) <= bottom) {
            const i = BARS.findIndex((_, k) => {
              const x0 = -total / 2 + k * (bw + gap);
              return u >= x0 && u <= x0 + bw && v >= bottom - BARS[k] * 2 * bottom;
            });
            if (i >= 0) color = VOLT;
          }
          acc[0] += color[0]; acc[1] += color[1]; acc[2] += color[2];
        }
      }
      const out = (y * size + x) * 4;
      const alpha = transparent ? cov / 16 : 1;
      const blend = transparent ? acc.map((c) => c / (cov || 1)) : acc.map((c) => c / 16);
      px[out] = blend[0]; px[out + 1] = blend[1]; px[out + 2] = blend[2]; px[out + 3] = Math.round(255 * alpha);
    }
  }
  return px;
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function png(size, rgba) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, y * size * 4, size * 4).copy(raw, y * (size * 4 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const out = [
  ["icon-512.png", png(512, render(512, { radius: 0.2, transparent: true }))],
  ["icon-192.png", png(192, render(192, { radius: 0.2, transparent: true }))],
  ["apple-touch-icon.png", png(180, render(180))],
  ["icon-maskable-512.png", png(512, render(512, { barInset: 0.05 }))],
];
for (const [name, buf] of out) await writeFile(new URL(`../icons/${name}`, import.meta.url), buf);
console.log(out.map(([n, b]) => `${n} ${b.length} байт`).join(", "));
