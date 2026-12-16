import { XMLParser } from 'fast-xml-parser';
import { readBoundedText, stripUnsafeUnicode } from './security.js';
export const trendsUrl = 'https://trends.google.com/trending?geo=KR';
const rss = 'https://trends.google.com/trending/rss?geo=KR';

const namedEntities = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};
export function decodeEntities(value) {
  return String(value ?? '').replace(
    /&(#x[0-9a-f]{1,6}|#\d{1,7}|amp|lt|gt|quot|apos|nbsp);/gi,
    (full, token) => {
      const lower = token.toLowerCase();
      if (lower in namedEntities) return namedEntities[lower];
      const code = lower.startsWith('#x') ? parseInt(lower.slice(2), 16) : parseInt(lower.slice(1), 10);
      if (
        !Number.isInteger(code) ||
        code < 0x20 ||
        code === 0x7f ||
        (code >= 0x202a && code <= 0x202e) ||
        (code >= 0x2066 && code <= 0x2069) ||
        (code >= 0xd800 && code <= 0xdfff) ||
        code > 0x10ffff
      )
        return full;
      try {
        return String.fromCodePoint(code);
      } catch {
        return full;
      }
    },
  );
}

export function parseTrends(xml, now) {
  if (xml.length > 1000000 || /<!DOCTYPE/i.test(xml)) throw Error('Invalid feed');
  const parser = new XMLParser({ parseTagValue: false, processEntities: false });
  const items = parser.parse(xml).rss?.channel?.item;
  if (!items) throw Error('Missing feed');
  return [items]
    .flat()
    .flatMap((item) => {
      const published = Date.parse(item.pubDate);
      if (
        typeof item.title !== 'string' ||
        !item.title.trim() ||
        !Number.isFinite(published) ||
        published > now + 60000 ||
        now - published > 48 * 3600_000
      )
        return [];
      const term = stripUnsafeUnicode(decodeEntities(item.title.trim())).slice(0, 100);
      const link = new URL('https://trends.google.com/trends/explore');
      link.searchParams.set('geo', 'KR');
      link.searchParams.set('date', 'now 7-d');
      link.searchParams.set('q', term);
      return [{ term, published, url: link.href }];
    })
    .slice(0, 10);
}
// Only fetch a fixed public feed. No station requests or community text leave the local DB.
export function createTrends(fetcher = fetch, clock = Date.now) {
  let snapshot,
    pending,
    retryAt = 0;
  async function refresh() {
    const now = clock();
    try {
      const res = await fetcher(rss, { signal: AbortSignal.timeout(3200), redirect: 'error' });
      if (!res.ok) throw Error('Feed unavailable');
      const items = parseTrends(await readBoundedText(res, 1048576), now);
      if (!items.length) throw Error('No recent items');
      snapshot = { source: trendsUrl, items, checked: now, status: 'ok' };
      retryAt = now + 600000;
    } catch {
      snapshot =
        snapshot?.checked && now - snapshot.checked < 3600000
          ? { ...snapshot, status: 'cached' }
          : { source: trendsUrl, items: [], checked: null, status: 'unavailable' };
      retryAt = now + 60000;
    }
    return snapshot;
  }
  return async () => {
    if (clock() < retryAt) return snapshot;
    pending ??= refresh().finally(() => {
      pending = null;
    });
    return pending;
  };
}
export const getTrends = createTrends();
