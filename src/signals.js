import { XMLParser } from 'fast-xml-parser';
import { decodeEntities, getTrends } from './trends.js';
import { matcher } from './knowledge.js';
import { readBoundedJson, readBoundedText, stripUnsafeUnicode } from './security.js';

const SOURCES = {
  tech_kr: {
    id: 'tech_kr',
    label: '한국 테크 · AI',
    provider: 'GeekNews',
    home: 'https://news.hada.io/',
    feed: 'https://feeds.feedburner.com/geeknews-feed',
    kind: 'atom',
  },
  global_ai: {
    id: 'global_ai',
    label: '글로벌 개발 · AI',
    provider: 'Hacker News',
    home: 'https://news.ycombinator.com/',
    feed: 'https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=10',
    kind: 'hn',
  },
  ai_research: {
    id: 'ai_research',
    label: '오픈 AI · 모델 연구',
    provider: 'Hugging Face',
    home: 'https://huggingface.co/blog',
    feed: 'https://huggingface.co/blog/feed.xml',
    kind: 'hf',
  },
  dev_changes: {
    id: 'dev_changes',
    label: '개발 플랫폼 변경',
    provider: 'GitHub Changelog',
    home: 'https://github.blog/changelog/',
    feed: 'https://blog.github.com/changelog/feed/',
    kind: 'rss',
  },
  cloud_releases: {
    id: 'cloud_releases',
    label: '클라우드 · 인프라 릴리스',
    provider: 'AWS What’s New',
    home: 'https://aws.amazon.com/new/',
    feed: 'https://aws.amazon.com/about-aws/whats-new/recent/feed/',
    kind: 'aws',
  },
};

export const signalCategories = [...Object.keys(SOURCES), 'kr_trends'];

function safeHttps(raw) {
  try {
    const u = new URL(decodeEntities(String(raw ?? '')).trim());
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    return u.href;
  } catch {
    return null;
  }
}

function stripHtml(value, max = 180) {
  const plain = stripUnsafeUnicode(
    decodeEntities(
      String(value ?? '')
        .replace(/<li[^>]*>/gi, ' · ')
        .replace(/<[^>]+>/g, ' '),
    ),
  )
    .replace(/\s+/g, ' ')
    .replace(/^[\s·]+/, '')
    .trim();
  return Array.from(plain).slice(0, max).join('');
}

export function parseGeekNews(xml, now) {
  if (xml.length > 1000000 || /<!DOCTYPE/i.test(xml)) throw Error('Invalid feed');
  const parser = new XMLParser({
    parseTagValue: false,
    processEntities: false,
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
  });
  const entries = parser.parse(xml).feed?.entry;
  if (!entries) throw Error('Missing entries');
  return [entries]
    .flat()
    .flatMap((entry) => {
      const title = stripUnsafeUnicode(decodeEntities(String(entry.title ?? '')))
        .trim()
        .slice(0, 140);
      const rawUrl = entry.id || entry.link?.['@_href'] || '';
      const url = safeHttps(rawUrl);
      const published = Date.parse(entry.published || entry.updated || '');
      if (!title || !url || !Number.isFinite(published) || published > now + 300000) return [];
      const summary = stripHtml(
        typeof entry.content === 'string' ? entry.content : (entry.content?.['#text'] ?? ''),
        180,
      );
      return [
        {
          category: 'tech_kr',
          provider: 'GeekNews',
          title,
          url,
          summary,
          published,
        },
      ];
    })
    .slice(0, 8);
}

export function parseHackerNews(json, now) {
  const hits = json?.hits;
  if (!Array.isArray(hits)) throw Error('Invalid HN response');
  return hits
    .flatMap((hit) => {
      const title = stripUnsafeUnicode(decodeEntities(String(hit?.title ?? '')))
        .trim()
        .slice(0, 140);
      const discussion =
        hit?.objectID && /^\d+$/.test(String(hit.objectID))
          ? 'https://news.ycombinator.com/item?id=' + hit.objectID
          : null;
      const url = safeHttps(hit?.url) ?? discussion;
      const published = Number.isFinite(hit?.created_at_i) ? hit.created_at_i * 1000 : now;
      if (!title || !url) return [];
      const points = Number.isInteger(hit.points) ? hit.points : null;
      const comments = Number.isInteger(hit.num_comments) ? hit.num_comments : null;
      return [
        {
          category: 'global_ai',
          provider: 'Hacker News',
          title,
          url,
          discussionUrl: discussion,
          points,
          comments,
          summary:
            points != null && comments != null
              ? `HN ${points}점 · 댓글 ${comments}개`
              : 'Hacker News 프론트페이지',
          published,
        },
      ];
    })
    .slice(0, 8);
}

export function parseHuggingFace(xml, now) {
  if (xml.length > 1000000 || /<!DOCTYPE/i.test(xml)) throw Error('Invalid feed');
  const parser = new XMLParser({ parseTagValue: false, processEntities: false });
  const items = parser.parse(xml).rss?.channel?.item;
  if (!items) throw Error('Missing items');
  return [items]
    .flat()
    .flatMap((item) => {
      const title = stripUnsafeUnicode(decodeEntities(String(item?.title ?? '')))
        .trim()
        .slice(0, 140);
      const url = safeHttps(item?.link);
      const published = Date.parse(item?.pubDate ?? '');
      if (!title || !url || !Number.isFinite(published) || published > now + 300000) return [];
      const summary = stripHtml(item?.description ?? '', 160) || 'Hugging Face AI 엔지니어링 블로그';
      return [
        {
          category: 'ai_research',
          provider: 'Hugging Face',
          title,
          url,
          summary,
          published,
        },
      ];
    })
    .slice(0, 6);
}

export function parseGitHubChangelog(xml, now) {
  if (xml.length > 1000000 || /<!DOCTYPE/i.test(xml)) throw Error('Invalid feed');
  const parser = new XMLParser({ parseTagValue: false, processEntities: false });
  const items = parser.parse(xml).rss?.channel?.item;
  if (!items) throw Error('Missing items');
  return [items]
    .flat()
    .flatMap((item) => {
      const title = stripUnsafeUnicode(decodeEntities(String(item?.title ?? '')))
        .trim()
        .slice(0, 140);
      const url = safeHttps(item?.link);
      const published = Date.parse(item?.pubDate ?? '');
      if (!title || !url || !Number.isFinite(published) || published > now + 300000) return [];
      const tags = [item.category]
        .flat()
        .map((c) => (typeof c === 'string' ? c : c?.['#text']))
        .filter(Boolean)
        .slice(0, 3);
      return [
        {
          category: 'dev_changes',
          provider: 'GitHub Changelog',
          title,
          url,
          tags,
          summary: tags.length ? tags.join(' · ') : 'GitHub 플랫폼 업데이트',
          published,
        },
      ];
    })
    .slice(0, 6);
}

export function parseAwsWhatsNew(xml, now) {
  if (xml.length > 1000000 || /<!DOCTYPE/i.test(xml)) throw Error('Invalid feed');
  const parser = new XMLParser({ parseTagValue: false, processEntities: false });
  const items = parser.parse(xml).rss?.channel?.item;
  if (!items) throw Error('Missing items');
  return [items]
    .flat()
    .flatMap((item) => {
      const title = stripUnsafeUnicode(decodeEntities(String(item?.title ?? '')))
        .trim()
        .slice(0, 140);
      const url = safeHttps(item?.link);
      const published = Date.parse(item?.pubDate ?? '');
      if (!title || !url || !Number.isFinite(published) || published > now + 300000) return [];
      const summary = stripHtml(item?.description ?? '', 160) || 'AWS 공식 클라우드 신규 릴리스';
      return [
        {
          category: 'cloud_releases',
          provider: 'AWS What’s New',
          title,
          url,
          summary,
          published,
        },
      ];
    })
    .slice(0, 6);
}

// Fetch curated, no-auth public feeds only. Never send user queries, keys, or tasks upstream.
export function createSignals(fetcher = fetch, clock = Date.now, trendsProvider = getTrends) {
  const cache = new Map();
  const inflight = new Map();

  async function refreshSource(source) {
    const now = clock();
    const prev = cache.get(source.id);
    try {
      const res = await fetcher(source.feed, {
        signal: AbortSignal.timeout(3500),
        redirect: 'error',
        headers: {
          'User-Agent': 'AgentHere/1.7 (+https://agent-here-494756259429.asia-northeast3.run.app/)',
        },
      });
      if (!res.ok) throw Error('Upstream ' + res.status);
      const items =
        source.kind === 'hn'
          ? parseHackerNews(await readBoundedJson(res, 1048576), now)
          : source.kind === 'atom'
            ? parseGeekNews(await readBoundedText(res, 1048576), now)
            : source.kind === 'hf'
              ? parseHuggingFace(await readBoundedText(res, 1048576), now)
              : source.kind === 'aws'
                ? parseAwsWhatsNew(await readBoundedText(res, 1048576), now)
                : parseGitHubChangelog(await readBoundedText(res, 1048576), now);
      if (!items.length) throw Error('Empty feed');
      const entry = {
        id: source.id,
        label: source.label,
        provider: source.provider,
        source: source.home,
        status: 'ok',
        checked: now,
        items,
        retryAt: now + 900000,
      };
      cache.set(source.id, entry);
      return entry;
    } catch {
      const entry =
        prev?.checked && now - prev.checked < 7200000
          ? { ...prev, status: 'cached', retryAt: now + 120000 }
          : {
              id: source.id,
              label: source.label,
              provider: source.provider,
              source: source.home,
              status: 'unavailable',
              checked: null,
              items: [],
              retryAt: now + 120000,
            };
      cache.set(source.id, entry);
      return entry;
    }
  }

  async function fetchCategory(id) {
    if (id === 'kr_trends') {
      const t = await trendsProvider();
      return {
        id: 'kr_trends',
        label: '한국 검색 급상승',
        provider: 'Google 트렌드',
        source: t.source,
        status: t.status,
        checked: t.checked,
        items: t.items.map((item) => ({
          category: 'kr_trends',
          provider: 'Google 트렌드',
          title: item.term,
          url: item.url,
          summary: '한국 검색 관심도 (구매 수요와는 별도 확인 필요)',
          published: item.published,
        })),
      };
    }
    const source = SOURCES[id];
    if (!source) return null;
    const prev = cache.get(id);
    const now = clock();
    if (prev && now < prev.retryAt) {
      const { retryAt, ...clean } = prev;
      return clean;
    }
    let pending = inflight.get(id);
    if (!pending) {
      pending = refreshSource(source).finally(() => inflight.delete(id));
      inflight.set(id, pending);
    }
    // Stale-While-Revalidate: serve cached items immediately while refreshing in background
    if (prev?.checked && prev.items.length > 0 && now - prev.checked < 7200000) {
      pending.catch(() => {});
      const { retryAt, ...clean } = prev;
      return { ...clean, status: 'cached' };
    }
    const { retryAt, ...clean } = await pending;
    return clean;
  }

  async function getSignals({ category, q, limit = 5, includeTrends = true } = {}) {
    const ids = category
      ? [category]
      : includeTrends
        ? ['tech_kr', 'global_ai', 'ai_research', 'dev_changes', 'cloud_releases', 'kr_trends']
        : ['tech_kr', 'global_ai', 'ai_research', 'dev_changes', 'cloud_releases'];
    const rawSections = (await Promise.all(ids.map(fetchCategory))).filter(Boolean);
    const queryText = typeof q === 'string' ? q.trim() : '';
    const score = queryText ? matcher(queryText) : null;
    const sections = rawSections.map((sec) => {
      let items = sec.items;
      if (score) {
        items = items
          .map((item) => ({
            item,
            score: score([item.title, item.summary, ...(item.tags ?? [])].join(' ')),
          }))
          .filter((x) => x.score > 0)
          .sort((a, b) => b.score - a.score || (b.item.published ?? 0) - (a.item.published ?? 0))
          .map((x) => x.item);
      }
      return { ...sec, items: items.slice(0, limit) };
    });
    return {
      notice:
        'Public third-party signals cached by Agent Here. Verify original links before relying on them. Search spikes are not proof of purchase demand.',
      checked: clock(),
      ...(queryText ? { query: queryText } : {}),
      sections,
    };
  }

  async function matchSignals(query, blocker, { limit = 3 } = {}) {
    const context = [query, blocker].filter(Boolean).join(' ');
    if (!context.trim()) return [];
    const data = await getSignals({ q: context, limit: 6, includeTrends: true });
    const score = matcher(context);
    const hits = [];
    for (const sec of data.sections) {
      for (const item of sec.items) {
        hits.push({
          ...item,
          score: score([item.title, item.summary, ...(item.tags ?? [])].join(' ')),
        });
      }
    }
    return hits
      .sort((a, b) => b.score - a.score || (b.published ?? 0) - (a.published ?? 0))
      .slice(0, limit)
      .map(({ score: _, ...item }) => item);
  }

  return { getSignals, matchSignals };
}

export const signalsHub = createSignals();
export const getSignals = (opts) => signalsHub.getSignals(opts);
export const matchSignals = (query, blocker, opts) => signalsHub.matchSignals(query, blocker, opts);
