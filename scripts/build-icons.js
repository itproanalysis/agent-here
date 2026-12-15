import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));

const sprite = readFileSync('node_modules/lucide-static/sprite.svg', 'utf8');
const symbols = new Map();
for (const match of sprite.matchAll(/<symbol\s+[^>]*id="([^"]+)"[^>]*>[\s\S]*?<\/symbol>/g)) {
  symbols.set(match[1], match[0]);
}

const files = [
  'public/index.html',
  'public/app.js',
  'public/lounge.js',
  'public/exchange.js',
  'public/partners.js',
  'public/account.js',
  'src/catalog.js',
  'src/impact.js',
  'src/portals.js',
];

const used = new Set([
  'bell-ring',
  'bell-plus',
  'bookmark-check',
  'bookmark',
  'circle-help',
  'message-circle-question-mark',
  'bot',
  'armchair',
  'cat',
  'database',
  'hotel',
  'book-open',
  'sparkles',
  'radio',
  'wrench',
  'shield-check',
  'layers',
  'terminal',
  'newspaper',
  'cpu',
]);

for (const file of files) {
  let content;
  try {
    content = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  for (const m of content.matchAll(/(?:data-icon=|icon\(|icon:\s*)['"]([a-z0-9-]+)['"]/g)) {
    used.add(m[1]);
  }
  for (const m of content.matchAll(/\['([a-z0-9-]+)',\s*'[^']+',\s*'[^']+'/g)) {
    if (symbols.has(m[1])) used.add(m[1]);
  }
}

const missing = [...used].filter((id) => !symbols.has(id));
if (missing.length) throw Error('Missing Lucide icons: ' + missing.join(', '));

const sorted = [...used].sort();
const output =
  '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">' +
  sorted.map((id) => symbols.get(id)).join('') +
  '</svg>\n';

writeFileSync('public/icons.svg', output, 'utf8');
console.log(
  `Built public/icons.svg (${sorted.length} icons, ${(output.length / 1024).toFixed(1)} KB vs ${(sprite.length / 1024).toFixed(1)} KB full sprite)`,
);
