// Скачивает woff2 с кириллицей и латиницей в fonts/ и собирает fonts.css.
// Разовые замены темы Sport: её шрифты без кириллицы. Запуск: node tools/fetch-fonts.mjs
import { createHash } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const FAMILIES = [
  { css: "Oswald:wght@700", slug: "oswald-700" },
  { css: "Onest:wght@400;500;600", slug: "onest" },
  { css: "JetBrains+Mono:wght@500", slug: "jetbrains-mono-500" },
];
const KEEP = new Set(["cyrillic", "latin"]);

await rm(new URL("../fonts/", import.meta.url), { recursive: true, force: true });
await mkdir(new URL("../fonts/", import.meta.url), { recursive: true });

let out = "/* Шрифты с кириллицей, лежат в проекте ради офлайна. Пересобрать: node tools/fetch-fonts.mjs */\n";
for (const fam of FAMILIES) {
  const css = await (await fetch(`https://fonts.googleapis.com/css2?family=${fam.css}&display=swap`, { headers: { "user-agent": UA } })).text();
  const blocks = css.match(/\/\* ([a-z-]+) \*\/\s*(@font-face\s*\{[^}]*\})/g) || [];
  let n = 0;
  for (const block of blocks) {
    const subset = block.match(/\/\* ([a-z-]+) \*\//)[1];
    if (!KEEP.has(subset)) continue;
    const url = block.match(/url\(([^)]+)\)/)[1];
    const weight = block.match(/font-weight:\s*(\d+)/)[1];
    const family = block.match(/font-family:\s*'([^']+)'/)[1];
    const range = block.match(/unicode-range:\s*([^;]+);/)[1];
    // Имя от url: переменный шрифт отдаётся одним файлом на все веса
    const file = `${fam.slug}-${createHash("sha1").update(url).digest("hex").slice(0, 8)}-${subset}.woff2`;
    const buf = Buffer.from(await (await fetch(url, { headers: { "user-agent": UA } })).arrayBuffer());
    await writeFile(new URL(`../fonts/${file}`, import.meta.url), buf);
    out += `@font-face { font-family: "${family}"; font-style: normal; font-weight: ${weight}; font-display: swap; src: url("./fonts/${file}") format("woff2"); unicode-range: ${range}; }\n`;
    n++;
  }
  console.log(`${fam.slug}: ${n} файлов`);
}
await writeFile(new URL("../fonts.css", import.meta.url), out);
