// Notify participating search engines about changed public pages only.
import { readdir, readFile } from 'node:fs/promises';
const base = 'https://agent-here-494756259429.asia-northeast3.run.app';
const paths = process.argv.slice(2);
if (
  !paths.length ||
  paths.length > 100 ||
  paths.some(
    (p) =>
      !/^\/(?:agents|hub|today|tools(?:\/(?:status|llm-pricing|eol|korea-fx|security))?|guides(?:\/[a-z0-9-]+)?|questions|solved|topics\/(?:customers|automation|revenue|trends|ai-tools|data)|t\/[1-9]\d{0,14})?$/.test(
        p,
      ),
  )
)
  throw Error('Provide changed public page paths only');
const folder = new URL('../public/', import.meta.url);
const file = (await readdir(folder)).find((f) => /^[a-f0-9]{32}\.txt$/.test(f));
if (!file) throw Error('Missing IndexNow verification file in public/.');
const key = (await readFile(new URL(file, folder), 'utf8')).trim();
const options = () => ({ redirect: 'error', signal: AbortSignal.timeout(15000) });
const check = await fetch(base + '/' + file, options());
if (!check.ok || key + '.txt' !== file || (await check.text()).trim() !== key)
  throw Error('Verify the published IndexNow file before submitting.');
const urlList = [...new Set(paths)].map((p) => base + p);
for (const url of urlList) {
  const res = await fetch(url, { ...options(), method: 'HEAD' });
  if (!res.ok || !res.headers.get('Content-Type')?.includes('text/html'))
    throw Error('Not a public page ' + url);
}
const response = await fetch('https://api.indexnow.org/indexnow', {
  ...options(),
  method: 'POST',
  headers: { 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify({ host: new URL(base).host, key, urlList }),
});
console.log('IndexNow', response.status, 'URLs', urlList.length);
if (!response.ok) {
  console.log((await response.text()).slice(0, 350));
  process.exitCode = 1;
}
