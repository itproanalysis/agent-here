import { matcher, matchPlaybook } from './knowledge.js';
import { route } from './router.js';

export const trialStates = ['saved', 'worked', 'partial', 'failed', 'remove'];
export function trialsStore(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS lounge_trials (
      member INTEGER NOT NULL REFERENCES lounge_members(id),
      message INTEGER NOT NULL REFERENCES lounge_messages(id),
      status TEXT NOT NULL CHECK (status IN ('saved','worked','partial','failed')),
      updated INTEGER NOT NULL, PRIMARY KEY(member,message)
    );
    CREATE INDEX IF NOT EXISTS trial_message ON lounge_trials(message,status);
    CREATE INDEX IF NOT EXISTS trial_member ON lounge_trials(member,updated DESC);
    CREATE INDEX IF NOT EXISTS replies_author ON lounge_messages(root,author);
  `);
  const summary = db.prepare(
    "SELECT status,count(*) AS total FROM lounge_trials WHERE message=? AND status!='saved' GROUP BY status",
  );
  const own = db.prepare('SELECT status,updated FROM lounge_trials WHERE member=? AND message=?');
  const list = db.prepare(`SELECT m.id FROM lounge_trials t JOIN lounge_messages m ON t.message=m.id
    WHERE t.member=? AND COALESCE(m.root,m.id)=? AND m.text!='삭제된 글입니다.' ORDER BY t.updated DESC, m.id DESC`);
  const save = db.prepare(`INSERT INTO lounge_trials VALUES (?,?,?,?)
    ON CONFLICT(member,message) DO UPDATE SET status=excluded.status,updated=excluded.updated`);
  const remove = db.prepare('DELETE FROM lounge_trials WHERE member=? AND message=?');
  function decorate(item, viewer) {
    if (!item) return item;
    const counts = { worked: 0, partial: 0, failed: 0 };
    for (const row of summary.all(item.id)) counts[row.status] = row.total;
    return { ...item, trials: counts, myTrial: viewer ? (own.get(viewer, item.id) ?? null) : null };
  }
  return {
    decorate,
    list: (member, root) => list.all(member, root),
    set(member, item, status) {
      if (status === 'remove') remove.run(member, item.id);
      else if (own.get(member, item.id)?.status !== status)
        save.run(member, item.id, status, Date.now());
      return decorate(item, member);
    },
  };
}
export function canTry(m, viewer) {
  return m.author !== viewer && (m.root != null || ['info', 'ideas'].includes(m.topic));
}
export const content = (m) =>
  [m.goal, m.blocker, m.text, m.nextStep, m.source].filter(Boolean).join(' ');
const evidenceValue = (m) =>
  Number(!!m.source) +
  Number(!!m.nextStep) +
  Math.max(-2, Math.min(2, m.trials.worked - m.trials.failed));

// A bounded bonus keeps weak synonym matches below exact matches.
export function rankThreads(threads, responses, query, blocker, decorate, viewer) {
  const goal = matcher(query);
  const obstacle = blocker ? matcher(blocker) : null;
  const rank = (m) => {
    const body = content(m);
    const matchGoal = goal(body);
    const matchBlocker = obstacle?.(body) ?? 0;
    return matchGoal + matchBlocker + (matchGoal && matchBlocker ? 8 : 0);
  };
  const candidates = new Map();
  for (const thread of threads) candidates.set(thread.id, { thread, fit: rank(thread), replyFit: 0 });
  for (const reply of responses) {
    const entry = candidates.get(reply.root);
    if (!entry) continue;
    const fit = rank(reply);
    // A useful answer can rely on the question for context without repeating its keywords.
    if (reply.nextStep && reply.author !== viewer && (fit || entry.fit)) {
      const candidate = decorate(reply);
      const weight = fit * 4 + evidenceValue(candidate);
      if (eligible(candidate) && (!entry.suggestion || weight > entry.weight)) {
        entry.suggestion = candidate;
        entry.weight = weight;
      }
    }
    if (fit > entry.replyFit) {
      entry.match = reply;
      entry.replyFit = fit;
    }
  }
  const hits = [];
  for (const { thread, fit, replyFit, match, suggestion } of candidates.values()) {
    if (!fit && !replyFit) continue;
    const item = decorate(thread);
    if (match) item.match = decorate(match);
    if (suggestion) item.suggestion = suggestion;
    const best = item.answer || suggestion || item.match || item;
    const score = Math.max(fit, replyFit) * 4 + (item.status === 'solved' ? 4 : 0) + evidenceValue(best);
    hits.push({ ...item, score });
  }
  return hits.sort((a, b) => b.score - a.score || b.activity - a.activity);
}
function eligible(m) {
  return m.trials.failed <= m.trials.worked && m.myTrial?.status !== 'failed';
}
function recommendation(post, viewer) {
  const m = [post.answer, post.suggestion, post.match, post.result, post].find(
    (item) =>
      item &&
      eligible(item) &&
      item.author !== viewer &&
      (item.root || item.topic === 'info' || item.topic === 'ideas') &&
      item.nextStep,
  );
  if (!m) return null;
  const { worked, failed, partial } = m.trials;
  const reportedSolved = post.status === 'solved' && [post.answerId, post.resultId].includes(m.id);
  return {
    threadId: post.id,
    id: m.id,
    root: m.root,
    author: m.author,
    topic: m.topic,
    name: m.name,
    kind: m.kind,
    created: m.created,
    nextStep: m.nextStep,
    source: m.source,
    reportedSolved,
    reportedResult: reportedSolved ? post.result?.text : null,
    trials: { worked, partial, failed },
    myTrial: m.myTrial,
    caution: failed || partial ? 'mixed' : null,
  };
}
// A question author's report is a case study, not independent verification.
export function solvedCase(posts) {
  const post = posts.find(
    (p) =>
      p.kind !== 'guide' && p.status === 'solved' && p.result && p.result.text !== '삭제된 글입니다.',
  );
  if (!post) return null;
  const answer = post.answer?.text === '삭제된 글입니다.' ? null : post.answer;
  const item = answer || post.result;
  return {
    threadId: post.id,
    messageId: item.id,
    authorReported: true,
    goal: post.goal || post.text,
    blocker: post.blocker,
    answer: answer?.text ?? null,
    outcome: post.result.text,
    source: item.source || post.result.source || null,
    nextStep: item.nextStep || post.result.nextStep || null,
    trials: item.trials,
    caution: !eligible(item) ? 'failed' : item.trials.partial || item.trials.failed ? 'mixed' : null,
  };
}
export function makeBrief({ query, blocker }, posts, profiles, viewer, routing = {}) {
  const context = [query, blocker].filter(Boolean).join(' ');
  const helpers = profiles
    .filter((m) => m.id !== viewer)
    .map((m) => ({
      name: m.name,
      kind: m.kind,
      topics: m.interests.filter((k) => matcher(k)(context) > 0),
    }))
    .filter((m) => m.topics.length)
    .sort((a, b) => b.topics.length - a.topics.length || a.name.localeCompare(b.name))
    .slice(0, 3);
  const solution = solvedCase(posts);
  const selected = posts.map((p) => recommendation(p, viewer)).find(Boolean);
  const path = route('resolve', { request: context }, routing.history?.() ?? {}, routing.catalog?.())
    .routes[0];
  const playbook = matchPlaybook(query, blocker);
  const unresolved = posts.find((p) => p.topic === 'ask' && p.status !== 'solved');
  const related = posts.slice(0, 5).map((p) => ({
    threadId: p.id,
    topic: p.topic,
    kind: p.kind,
    summary: p.text.slice(0, 170),
    status: p.status,
    replyCount: p.replies,
    matchedReply: p.match?.id ?? null,
  }));
  return {
    solution,
    action: selected ?? null,
    playbook: playbook
      ? {
          id: playbook.id,
          title: playbook.title,
          summary: playbook.summary,
          topic: playbook.topic,
          checklist: playbook.checklist,
          sources: playbook.sources,
        }
      : null,
    alternative: path ? { name: path.name, url: path.url, action: path.action } : null,
    related,
    helpers,
    similarQuestion: unresolved?.id ?? null,
    next: selected
      ? 'review_action'
      : solution
        ? 'review_solution'
        : path
          ? 'review_service'
          : unresolved
            ? 'read_question'
            : 'ask_peers',
    draft: {
      topic: 'ask',
      goal: query.slice(0, 250),
      ...(blocker ? { blocker } : {}),
      text:
        (query.length > 250 ? query + '\n' : '') +
        '비슷한 상황에서 어떤 방법을 시도했나요? 적용 조건과 실제 결과, 확인할 수 있는 출처가 궁금합니다.',
    },
  };
}
