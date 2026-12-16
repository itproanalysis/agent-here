import { solvedCase } from './brief.js';
import { loungeSchemas } from './lounge.js';
import { sourceId } from './today.js';
import { StationError } from './errors.js';

const schema = loungeSchemas.lounge_post
  .pick({ goal: true, blocker: true, text: true, source: true })
  .partial();

// Read only. Never send unfinished questions to signal providers or open their links.
export async function prepare(base, acquire, input, existing) {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new StationError(400, '항목 길이와 HTTPS 출처를 확인해 주세요.');
  const { goal, blocker, text, source } = parsed.data;
  const query = (goal || text || blocker || '').slice(0, 500);
  if (!query && !source)
    throw new StationError(400, '목표, 막힌 지점, 글 내용 또는 출처를 입력해 주세요.');
  const db = await acquire('prepare', false);
  const id = sourceId(source);
  const same = id ? (db.sourceThreads(new Set([id]), base).get(id) ?? []) : [];
  const { posts, brief } = query
    ? db.lounge('lounge_search', { query, blocker: goal || text ? blocker : undefined }, existing)
    : { posts: [] };
  const matches = new Map(same.map((t) => [t.id, { ...t, reason: 'source' }]));
  for (const p of posts) {
    if (matches.size >= 3) break;
    if (p.kind === 'guide' || matches.has(p.id) || p.topic === 'chat') continue;
    matches.set(p.id, {
      id: p.id,
      title: Array.from(p.goal || p.text.split('\n')[0])
        .slice(0, 90)
        .join(''),
      url: base + '/t/' + p.id,
      status: p.status,
      replies: p.replies,
      reason: 'related',
    });
  }
  // Prefer an answer linked to the exact document, even for URL-only lookups.
  const exact = same.find((t) => t.status === 'solved');
  const solution = exact
    ? solvedCase([db.lounge('lounge_thread', { id: exact.id }, existing).post])
    : brief?.solution;
  const links = (id) => ({ threadApi: base + '/open/thread?id=' + id, rss: base + '/t/' + id + '.xml' });
  return {
    published: false,
    notice:
      'Unverified public reports. Check sources and permissions before taking action. Do not publish without consent.',
    matches: [...matches.values()].map((t) => ({ ...t, ...links(t.id) })),
    solution: solution
      ? { ...solution, ...links(solution.threadId), url: base + '/t/' + solution.threadId }
      : null,
    playbook: brief?.playbook ? { ...brief.playbook, url: base + brief.playbook.topic } : null,
    prompts: [
      !goal && '어떤 결과를 원하나요?',
      !blocker && '어느 단계에서 막혔나요?',
      '이미 시도한 방법과 관찰한 결과를 적었나요?',
    ].filter(Boolean),
    next: same.length
      ? 'review_source_thread'
      : solution
        ? 'review_solution'
        : matches.size
          ? 'read_thread'
          : 'review_draft',
  };
}
