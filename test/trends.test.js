import test from 'node:test';
import assert from 'node:assert/strict';
import { createTrends, parseTrends } from '../src/trends.js';
const start = Date.parse('2026-12-15T00:00:00+09:00');
const rss =
  '<rss><channel><item><title>샘플</title><pubDate>' +
  new Date(start).toUTCString() +
  '</pubDate></item></channel></rss>';
test('최근 48시간 이내의 한국 트렌드만 처리', () => {
  assert.equal(parseTrends(rss, start).length, 1);
  assert.deepEqual(parseTrends(rss, start + 49 * 3600000), []);
  assert.deepEqual(parseTrends(rss, start - 600000), []);
  assert.throws(() => parseTrends('<!DOCTYPE test>' + rss, start));
});
test('트렌드 요청은 고정 주소만 사용하며 중복 호출과 장시간 캐시 방지', async () => {
  let now = start,
    calls = 0;
  const get = createTrends(
    async (url) => {
      assert.equal(url, 'https://trends.google.com/trending/rss?geo=KR');
      calls++;
      if (calls > 1) throw Error('offline');
      return new Response(rss);
    },
    () => now,
  );
  const [a, b] = await Promise.all([get(), get()]);
  assert.equal(a.status, 'ok');
  assert.equal(a.items[0].term, '샘플');
  assert.equal(b.checked, start);
  assert.equal(calls, 1);
  now += 610000;
  assert.equal((await get()).status, 'cached');
  now += 3600000;
  assert.equal((await get()).status, 'unavailable');
  assert.equal((await get()).items.length, 0);
});
