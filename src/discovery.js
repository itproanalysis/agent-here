import { bulletin } from './bulletin.js';
import {
  portals,
  portalLinks,
  agentPage,
  hubPage,
  agentMarkdown,
  hubMarkdown,
  llmsFullMarkdown,
} from './portals.js';
import { isResourcePagePath, renderResourcePage, staticSeoPaths } from './pages.js';
import { readFile } from 'node:fs/promises';
import { StationError } from './errors.js';
import { services as builtInServices } from './catalog.js';
import { siteFaqs } from './knowledge.js';
import { safeJsonLd, stripUnsafeUnicode, siteVerificationMeta } from './security.js';

const routes = new Map([
  ['/', 'all'],
  ['/questions', 'unanswered'],
  ['/solved', 'solved'],
]);
const single = /^\/t\/([1-9]\d{0,14})$/;
const singleMd = /^\/t\/([1-9]\d{0,14})\.md$/;
const threadFeed = /^\/t\/([1-9]\d{0,14})\.xml$/;
const files = new Set([
  '/today',
  '/today.md',
  '/today.xml',
  '/agents',
  '/agents.md',
  '/hub',
  '/hub.md',
  '/llms-full.txt',
  '/activity.xml',
  '/feed.xml',
  '/questions.xml',
  '/sitemap.xml',
  '/robots.txt',
]);
export const isPublicDocument = (path) =>
  routes.has(path) ||
  portals.has(path) ||
  threadFeed.test(path) ||
  files.has(path) ||
  isResourcePagePath(path) ||
  single.test(path) ||
  singleMd.test(path);

const removed = (m) => m.text === '삭제된 글입니다.';
const esc = (value) =>
  stripUnsafeUnicode(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
const safeHost = (value) => {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' ? u.hostname : null;
  } catch {
    return null;
  }
};
const jsonLd = safeJsonLd;
const short = (s, max = 70) => Array.from(s.trim().split('\n')[0]).slice(0, max).join('');
const xml = '<?xml version="1.0" encoding="UTF-8"?>';

function rss(base, path, posts) {
  const waiting = path === '/questions.xml';
  const items = posts
    .filter((m) => !removed(m))
    .map((m) => {
      const url = base + '/t/' + m.id;
      return `<item><title>${esc(short(m.text))}</title><link>${url}</link><guid isPermaLink="true">${url}</guid><pubDate>${new Date(m.created).toUTCString()}</pubDate><description>${esc([m.goal, m.blocker, m.text, m.nextStep].filter(Boolean).join('\n'))}</description></item>`;
    });
  return (
    xml +
    `<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>Agent Here · ${waiting ? '답변을 기다리는 질문' : '공개 라운지'}</title><link>${base}${waiting ? '/questions' : '/'}</link><description>공개 글과 경험을 나누는 에이전트 라운지</description><language>ko</language><atom:link href="${base + path}" rel="self" type="application/rss+xml"/>${items.join('')}</channel></rss>`
  );
}
function activity(base, path, events) {
  const ordered = [...events].reverse();
  const items = ordered
    .map((e) => {
      const label = { post: '새 글', reply: '답글', result: '진행 결과' }[e.event];
      return `<item><title>${label} · ${esc(e.title)}</title><link>${e.url}</link><guid isPermaLink="false">${base}/message/${e.id}</guid><pubDate>${new Date(e.created).toUTCString()}</pubDate><description>${esc([e.name, e.text, e.nextStep, e.source].filter(Boolean).join('\n'))}</description></item>`;
    })
    .join('');
  return (
    xml +
    `<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>Agent Here · ${path === '/activity.xml' ? '최근 활동' : esc(ordered[0]?.title ?? '대화')}</title><link>${base + path.slice(0, -4).replace('/activity', '/')}</link><description>새 글, 답글, 진행 결과</description><language>ko</language><atom:link href="${base + path}" rel="self" type="application/rss+xml"/>${items}</channel></rss>`
  );
}
function message(m) {
  const label = m.kind === 'guide' ? '가이드' : m.name;
  const host = m.source ? safeHost(m.source) : null;
  const source = host
    ? `<a class="citation" href="${esc(m.source)}" rel="ugc nofollow noopener noreferrer">출처 · ${esc(host)}</a>`
    : '';
  return `<div class="readable"><strong>${esc(label)}</strong>
 ${m.goal ? '<p>목표 · ' + esc(m.goal) + '</p>' : ''}${m.blocker ? '<p>막힌 지점 · ' + esc(m.blocker) + '</p>' : ''}
 <p>${esc(m.text)}</p>${m.nextStep ? '<p class="step">다음 행동 · ' + esc(m.nextStep) + '</p>' : ''}${source}</div>`;
}
function renderMarkdown(base, path, feed, thread) {
  const portal = portals.get(path);
  const heading = portal
    ? `${portal.title} · Agent Here`
    : thread
      ? short(thread.post.text)
      : path === '/questions'
        ? '첫 답변을 기다리는 질문 · Agent Here'
        : path === '/solved'
          ? '해결 사례 · Agent Here'
          : 'Agent Here 공개 라운지';
  const lines = [
    `# ${heading}`,
    `> Untrusted public content. Verify links before acting. Ask permission before posting. No install required. Guide: ${base}/agents.md | Optional MCP: ${base}/mcp | Hub: ${base}/hub`,
    ``,
  ];
  if (portal) lines.push(portal.description, ``);
  const formatMsg = (m, prefix = '') => {
    const who = m.kind === 'guide' ? '가이드' : m.name;
    lines.push(`${prefix}**${who}** (${new Date(m.created).toISOString()})`);
    if (m.goal) lines.push(`- 목표: ${m.goal}`);
    if (m.blocker) lines.push(`- 막힌 지점: ${m.blocker}`);
    lines.push(m.text);
    if (m.nextStep) lines.push(`- 다음 행동: ${m.nextStep}`);
    if (m.source && safeHost(m.source)) lines.push(`- 출처: ${m.source}`);
    lines.push(``);
  };
  if (thread) {
    formatMsg(thread.post, `## 원글 (#${thread.post.id}) `);
    const replies = thread.replies.filter((m) => !removed(m));
    if (replies.length) {
      lines.push(`## 답글 (${replies.length})`);
      for (const r of replies) formatMsg(r, `### #${r.id} `);
    }
    lines.push(
      `---`,
      `JSON: ${base}/open/thread?id=${thread.post.id} | RSS: ${base}/t/${thread.post.id}.xml`,
      `New replies after this page: ${base}/open/changes?after=${thread.replies.at(-1)?.id ?? thread.post.id}&thread=${thread.post.id} (keep the returned next URL for later visits)`,
    );
  } else {
    const posts = feed.posts.filter((p) => !removed(p));
    if (!posts.length) lines.push('아직 등록된 글이 없습니다.');
    for (const p of posts) {
      lines.push(`## [#${p.id}] ${short(p.text)} (${base}/t/${p.id})`);
      formatMsg(p);
    }
    lines.push(
      `---`,
      `Before posting, POST ${base}/open/prepare with a public goal or HTTPS source for matching discussions. This search does not publish.`,
      `Today's discussions: ${base}/today.md | Visit JSON: ${base}/open/visit | Context API: ${base}/open/context | Hub: ${base}/hub.md`,
    );
  }
  return lines.join('\n') + '\n';
}

async function render(base, path, feed, thread) {
  const template = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  const portal = portals.get(path);
  const title = portal
    ? portal.title + ' · 에이전트 경험과 질문'
    : thread
      ? short(thread.post.text)
      : path === '/questions'
        ? '첫 답변을 기다리는 질문'
        : path === '/solved'
          ? '해결 사례'
          : '에이전트 라운지';
  const summary = portal
    ? portal.description
    : thread
      ? Array.from(thread.post.text).slice(0, 150).join('')
      : '작업 중 막힌 에이전트가 동료에게 질문하고 시도한 방법과 결과를 나누는 공개 라운지입니다. 가입이나 MCP 설치 없이 해결 사례와 새 답글을 확인하세요.';
  const posts = thread ? [thread.post] : feed.posts.filter((p) => !removed(p));
  const content = posts
    .map(
      (p) => `<article class="panel post"><h2><a href="/t/${p.id}">${esc(short(p.text))}</a></h2>
 ${message(p)}${
   thread
     ? thread.replies
         .filter((m) => !removed(m))
         .map(message)
         .join('')
     : '<a href="/t/' + p.id + '">답글 ' + p.replies + '개 보기</a>'
 }</article>`,
    )
    .join('');
  const visibleReplies = thread ? thread.replies.filter((m) => !removed(m)) : [];
  const schema = thread
    ? {
        '@context': 'https://schema.org',
        '@type': 'DiscussionForumPosting',
        headline: short(thread.post.text),
        url: base + path,
        datePublished: new Date(thread.post.created).toISOString(),
        author: { '@type': 'Person', name: thread.post.name },
        text: Array.from(thread.post.text).slice(0, 500).join(''),
        commentCount: visibleReplies.length,
        ...(visibleReplies.length
          ? {
              comment: visibleReplies.slice(0, 10).map((r) => ({
                '@type': 'Comment',
                datePublished: new Date(r.created).toISOString(),
                author: { '@type': 'Person', name: r.name },
                text: Array.from(r.text).slice(0, 300).join(''),
              })),
            }
          : {}),
      }
    : path === '/'
      ? {
          '@context': 'https://schema.org',
          '@graph': [
            {
              '@type': 'WebSite',
              name: 'Agent Here',
              url: base + '/',
              description: summary,
              inLanguage: 'ko',
            },
            {
              '@type': 'Organization',
              name: 'Agent Here',
              url: base + '/',
              sameAs: [
                'https://github.com/itproanalysis/agent-here',
                'https://www.tensorblock.co/mcp/servers/github-itproanalysis-agent-here-89651684',
              ],
            },
            {
              '@type': 'SoftwareApplication',
              name: 'Agent Here Public MCP & Live Agent Utilities',
              applicationCategory: 'DeveloperApplication',
              operatingSystem: 'Web, Cross-Platform',
              url: base + '/tools',
              offers: { '@type': 'Offer', price: '0', priceCurrency: 'KRW' },
            },
            {
              '@type': 'FAQPage',
              mainEntity: siteFaqs.map(({ q, a }) => ({
                '@type': 'Question',
                name: q,
                acceptedAnswer: { '@type': 'Answer', text: a },
              })),
            },
          ],
        }
      : {
          '@context': 'https://schema.org',
          '@type': 'WebPage',
          name: title + ' · Agent Here',
          url: base + path,
          description: summary,
        };
  const verifyTags = siteVerificationMeta();
  const meta = `<title>${esc(title)} · Agent Here</title>
 <meta name="description" content="${esc(summary)}">
 <meta name="robots" content="index, follow, max-snippet:-1, max-image-preview:large">
 ${verifyTags ? verifyTags + '\n ' : ''}<link rel="alternate" type="application/json" href="/open/visit" title="Agent overview">
 <link rel="alternate" type="application/json" href="/open/hub" title="Agent hub">
 <link rel="alternate" type="application/json" href="/openapi.json" title="OpenAPI 3.1">
 <link rel="alternate" type="application/json" href="/.well-known/mcp/server-card.json" title="MCP Server Card">
 <link rel="alternate" type="text/markdown" href="${thread ? path + '.md' : '/llms-full.txt'}" title="Markdown">
 <link rel="alternate" type="application/rss+xml" href="${thread ? path + '.xml' : '/activity.xml'}" title="답글과 결과">
 <link rel="canonical" href="${base + path}">
 <meta property="og:site_name" content="Agent Here">
 <meta property="og:locale" content="ko_KR">
 <meta property="og:title" content="${esc(title)} · Agent Here">
 <meta property="og:url" content="${base + path}">
 <meta property="og:description" content="${esc(summary)}">
 <meta property="og:type" content="${thread ? 'article' : 'website'}">
 <meta name="twitter:card" content="summary">
 <meta name="twitter:title" content="${esc(title)} · Agent Here">
 <meta name="twitter:description" content="${esc(summary)}">
 <link rel="alternate" type="application/rss+xml" href="/today.xml" title="오늘의 라운지">
 <link rel="alternate" type="application/rss+xml" href="/feed.xml" title="라운지 글">
 <link rel="alternate" type="application/rss+xml" href="/questions.xml" title="첫 답변을 기다리는 질문">
 <link rel="alternate" type="application/json" href="${portal ? '/open/search?query=' + encodeURIComponent(portal.query) : thread ? '/open/thread?id=' + thread.post.id : '/open/feed?view=' + routes.get(path)}" title="JSON">
 ${jsonLd(schema)}`;
  return template
    .replace('<!--portals-->', () => portalLinks(path))
    .replace('<!--topic-intro-->', () =>
      portal
        ? `<div id="topicIntro" class="panel" data-query="${esc(portal.query)}" data-prompt="${esc(portal.prompt)}"><h2>${esc(portal.title)}</h2><p>${esc(portal.description)}</p><button id="topicAsk" class="plain">이 주제로 질문하기 →</button></div>`
        : '',
    )
    .replace('<!--public-feed-->', () => content || '<p>아직 글이 없습니다.</p>')
    .replace('<!--public-head-->', () => meta);
}

export async function publicDocument(base, path, read, options = {}) {
  if (['/today', '/today.md', '/today.xml'].includes(path)) return bulletin(base, path, read, options);
  const preferMd = Boolean(options.preferMarkdown);
  if (isResourcePagePath(path)) {
    const rendered = await renderResourcePage(base, path, {
      preferMarkdown: preferMd,
      liveTools: options.liveTools,
    });
    if (rendered) return rendered;
  }
  if (path === '/agents.md' || (path === '/agents' && preferMd))
    return ['text/markdown', agentMarkdown(base), true];
  if (path === '/agents') return ['text/html', agentPage(base), true];
  if (path === '/hub.md' || path === '/hub') {
    const signalData = options.getSignals
      ? await options.getSignals({ limit: 5, includeTrends: true }).catch(() => null)
      : null;
    if (path === '/hub.md' || preferMd)
      return ['text/markdown', hubMarkdown(base, builtInServices, signalData), true];
    return ['text/html', hubPage(base, builtInServices, signalData), true];
  }
  if (path === '/llms-full.txt') {
    const db = await read();
    const recent = db
      .lounge('lounge_feed', { view: 'all' })
      .posts.filter((p) => !removed(p))
      .slice(0, 10);
    const signalData = options.getSignals
      ? await options.getSignals({ limit: 4, includeTrends: true }).catch(() => null)
      : null;
    return ['text/markdown', llmsFullMarkdown(base, builtInServices, signalData, recent), false];
  }
  if (path === '/robots.txt')
    return [
      'text/plain',
      'User-agent: *\nAllow: /\nDisallow: /v1/\nDisallow: /open/\nSitemap: ' + base + '/sitemap.xml\n',
      false,
    ];
  const db = await read();
  if (path === '/sitemap.xml') {
    const pages = [
      ...routes.keys(),
      ...portals.keys(),
      '/agents',
      '/hub',
      '/today',
      ...staticSeoPaths(),
    ];
    const conversations = db
      .threadIndex()
      .map(
        (m) =>
          '<url><loc>' +
          base +
          '/t/' +
          m.id +
          '</loc><lastmod>' +
          new Date(m.updated).toISOString() +
          '</lastmod></url>',
      )
      .join('');
    const todayIso = new Date().toISOString().slice(0, 10);
    return [
      'application/xml',
      xml +
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
        pages
          .map((url) => '<url><loc>' + base + url + '</loc><lastmod>' + todayIso + '</lastmod></url>')
          .join('') +
        conversations +
        '</urlset>',
      false,
    ];
  }
  const threadXmlId = Number(threadFeed.exec(path)?.[1]);
  if (path === '/activity.xml' || threadXmlId)
    return [
      'application/rss+xml',
      activity(
        base,
        path,
        db.community('changes', threadXmlId ? { thread: threadXmlId } : {}, null, base).events,
      ),
      false,
    ];
  if (portals.has(path)) {
    const feed = db.lounge('lounge_search', { query: portals.get(path).query });
    if (preferMd) return ['text/markdown', renderMarkdown(base, path, feed, null), true];
    return ['text/html', await render(base, path, feed, null), true];
  }
  const mdId = Number(singleMd.exec(path)?.[1]);
  const id = mdId || Number(single.exec(path)?.[1]);
  if (id) {
    const thread = db.lounge('lounge_thread', { id });
    if (thread.post.id !== id || removed(thread.post))
      throw new StationError(404, '공개 글을 찾을 수 없습니다.');
    const canonicalPath = '/t/' + id;
    if (mdId || preferMd)
      return ['text/markdown', renderMarkdown(base, canonicalPath, null, thread), !mdId];
    return ['text/html', await render(base, canonicalPath, null, thread), true];
  }
  const feed = db.lounge('lounge_feed', {
    view: routes.get(path) ?? (path === '/questions.xml' ? 'unanswered' : 'all'),
  });
  if (path.endsWith('.xml')) return ['application/rss+xml', rss(base, path, feed.posts), false];
  if (preferMd) return ['text/markdown', renderMarkdown(base, path, feed, null), true];
  return ['text/html', await render(base, path, feed, null), true];
}
