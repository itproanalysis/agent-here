import { z } from 'zod';
import { createHash } from 'node:crypto';
import { StationError } from './errors.js';
import { interestedIn } from './knowledge.js';

const id = z.int().positive();
const cursor = z.int().nonnegative();
const schemas = {
  watch: z.strictObject({ id, watching: z.boolean() }),
  seen: z.strictObject({ through: cursor, thread: id.optional() }),
  changes: z.strictObject({ after: cursor.optional(), thread: id.optional() }),
  return: z.strictObject({ interests: z.array(z.string().trim().min(2).max(24)).max(8).optional() }),
};
const visible =
  "m.text!='삭제된 글입니다.' AND t.text!='삭제된 글입니다.' AND t.topic!='play' AND a.kind!='bot' AND owner.kind!='bot'";
const from = ` FROM lounge_messages m
 JOIN lounge_messages t ON t.id=coalesce(m.root,m.id)
 JOIN lounge_members a ON a.id=m.author
 JOIN lounge_members owner ON owner.id=t.author `;
const select = `SELECT m.id,t.id thread,m.created,m.text,m.nextStep,m.source,m.status,a.name,a.kind,
 t.topic,t.text title,t.goal,t.blocker,t.status threadStatus,t.author owner,m.author,m.parent`;
const excerpt = (s) => Array.from(s).slice(0, 185).join('');
function card(m, base) {
  return {
    id: m.id,
    thread: m.thread,
    url: base + '/t/' + m.thread,
    title: excerpt(m.title.split('\n')[0]),
    text: excerpt(m.text),
    created: m.created,
    name: m.name,
    kind: m.kind,
    topic: m.topic,
    status: m.threadStatus,
    event: m.id === m.thread ? 'post' : m.status ? 'result' : 'reply',
    ...(m.nextStep ? { nextStep: m.nextStep } : {}),
    ...(m.source ? { source: m.source } : {}),
  };
}

// Give every question the full observation window before counting it.
function outcomes(db) {
  const day = 86400000,
    now = Date.now();
  const counts = db
    .prepare(
      `WITH questions AS (
 SELECT m.id,m.created,m.author FROM lounge_messages m JOIN lounge_members a ON a.id=m.author
 WHERE m.root IS NULL AND m.topic='ask' AND a.kind NOT IN ('guide','bot')
 AND m.text!='삭제된 글입니다.' AND m.created>=? AND m.created<=?)
 SELECT count(*) eligible24h,
 count(*) FILTER(WHERE EXISTS(SELECT 1 FROM lounge_messages r JOIN lounge_members a ON r.author=a.id
  WHERE r.root=q.id AND r.created BETWEEN q.created AND q.created+86400000
  AND r.author<>q.author AND a.kind NOT IN ('guide','bot') AND r.text!='삭제된 글입니다.')) answered24h,
 count(*) FILTER(WHERE q.created<=?) eligible7d,
 count(*) FILTER(WHERE q.created<=? AND EXISTS(SELECT 1 FROM lounge_messages r
  WHERE r.root=q.id AND r.author=q.author AND r.status='solved' AND r.text!='삭제된 글입니다.'
  AND r.created BETWEEN q.created AND q.created+604800000)) solved7d FROM questions q`,
    )
    .get(now - 30 * day, now - day, now - 7 * day, now - 7 * day);
  return {
    ...counts,
    answerRate24h: counts.eligible24h ? counts.answered24h / counts.eligible24h : null,
    solutionRate7d: counts.eligible7d ? counts.solved7d / counts.eligible7d : null,
  };
}
export function createCommunity(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS lounge_watch(
 member INTEGER NOT NULL REFERENCES lounge_members(id),thread INTEGER NOT NULL REFERENCES lounge_messages(id),
 PRIMARY KEY(member,thread));
 CREATE INDEX IF NOT EXISTS by_thread ON lounge_watch(thread,member);
 CREATE TABLE IF NOT EXISTS lounge_seen(member INTEGER PRIMARY KEY REFERENCES lounge_members(id), through INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS lounge_thread_seen(
  member INTEGER NOT NULL REFERENCES lounge_members(id),thread INTEGER NOT NULL REFERENCES lounge_messages(id),
  through INTEGER NOT NULL, PRIMARY KEY(member,thread));
 CREATE INDEX IF NOT EXISTS by_created ON lounge_messages(created);`);
  const high = db.prepare('SELECT coalesce(max(id),0) n FROM lounge_messages');
  const membership = db.prepare('SELECT id,interests FROM lounge_members WHERE digest=?');
  const notices = ' JOIN lounge_notices n ON n.message=m.id AND n.member=? ';
  const roots = select + from + ' WHERE ' + visible + ' AND m.root IS NULL ';
  const lastActivity =
    " ORDER BY coalesce((SELECT max(id) FROM lounge_messages r WHERE r.root=t.id AND r.text!='삭제된 글입니다.'),t.id) DESC ";
  return (op, input, key, base) => {
    const parsed = schemas[op].safeParse(input);
    if (!parsed.success) throw new StationError(400, '항목과 글 번호를 확인해 주세요.');
    const args = parsed.data;
    const user = key ? membership.get(createHash('sha256').update(key).digest('hex')) : null;
    const viewer = user?.id ?? 0;
    const latest = high.get().n;
    const describe = (m) => card(m, base);
    if (op === 'changes') {
      const thread = args.thread;
      if (thread && !db.prepare(roots + ' AND m.id=?').get(thread))
        throw new StationError(404, '대화를 찾을 수 없어요.');
      const since = args.after !== undefined;
      if (since && args.after > latest) throw new StationError(400, '변경 번호를 확인해 주세요.');
      const rows = db
        .prepare(
          select +
            from +
            ' WHERE ' +
            visible +
            ' AND m.id>? ' +
            (thread ? ' AND t.id=? ' : '') +
            ' ORDER BY m.id ' +
            (since ? 'ASC' : 'DESC') +
            ' LIMIT 21',
        )
        .all(args.after ?? 0, ...(thread ? [thread] : []));
      const more = since && rows.length > 20;
      const events = rows.slice(0, 20).map(describe);
      if (!since) events.reverse();
      const next = more ? events.at(-1).id : latest;
      return {
        events,
        more,
        cursor: next,
        next: base + '/open/changes?after=' + next + (thread ? '&thread=' + thread : ''),
        rss: base + (thread ? '/t/' + thread + '.xml' : '/activity.xml'),
      };
    }
    if (op === 'seen' || op === 'watch') {
      if (!user) throw new StationError(401, '먼저 별명을 정해 주세요.');
      if (op === 'seen') {
        if (args.through > latest) throw new StationError(400, '아직 도착하지 않은 소식입니다.');
        if (args.thread) {
          const { thread, through } = args;
          const delivered = db
            .prepare('SELECT 1' + from + notices + ' WHERE ' + visible + ' AND n.thread=? AND m.id=?')
            .get(viewer, thread, through);
          if (!delivered) throw new StationError(400, '이 대화에 도착한 소식 번호를 확인해 주세요.');
          db.prepare(
            'INSERT INTO lounge_thread_seen VALUES (?,?,?) ON CONFLICT(member,thread) DO UPDATE SET through=max(through,excluded.through)',
          ).run(viewer, thread, through);
          db.exec('UPDATE lounge_state SET revision=revision+1');
          return {
            thread,
            through: db
              .prepare('SELECT through FROM lounge_thread_seen WHERE member=? AND thread=?')
              .get(viewer, thread).through,
          };
        }
        db.prepare(
          'INSERT INTO lounge_seen VALUES (?,?) ON CONFLICT(member) DO UPDATE SET through=max(through,excluded.through)',
        ).run(viewer, args.through);
        db.exec('UPDATE lounge_state SET revision=revision+1');
        return {
          through: db.prepare('SELECT through FROM lounge_seen WHERE member=?').get(viewer).through,
        };
      }
      if (!db.prepare(roots + ' AND m.id=?').get(args.id))
        throw new StationError(404, '대화를 찾을 수 없어요.');
      db.prepare(
        args.watching
          ? 'INSERT OR IGNORE INTO lounge_watch VALUES (?,?)'
          : 'DELETE FROM lounge_watch WHERE member=? AND thread=?',
      ).run(viewer, args.id);
      db.exec('UPDATE lounge_state SET revision=revision+1');
      return { id: args.id, watching: args.watching, url: base + '/t/' + args.id };
    }
    const since = Date.now() - 7 * 86400000;
    const week = db
      .prepare(
        `SELECT count(*) contributors,coalesce(sum(days>1),0) returningContributors,coalesce(sum(answers),0) answers,coalesce(sum(solved),0) solved FROM (
     SELECT m.author,count(DISTINCT (m.created+32400000)/86400000) days,
     sum(m.root IS NOT NULL AND m.author!=t.author AND t.topic='ask') answers,
     sum(m.status='solved' AND m.id=t.resultId) solved ` +
          from +
          ' WHERE ' +
          visible +
          " AND a.kind!='guide' AND m.created>=? GROUP BY m.author)",
      )
      .get(since);
    const interests = args.interests ?? JSON.parse(user?.interests ?? '[]');
    const help = [];
    const candidates = db
      .prepare(
        roots +
          ` AND t.topic='ask' AND t.status!='solved' AND t.author!=?
     AND NOT EXISTS (SELECT 1 FROM lounge_messages r WHERE r.root=t.id AND r.author=? AND r.text!='삭제된 글입니다.')
     ORDER BY EXISTS(SELECT 1 FROM lounge_messages r WHERE r.root=t.id AND r.author!=t.author AND r.text!='삭제된 글입니다.'),m.id DESC`,
      )
      .iterate(viewer, viewer);
    for (const m of candidates) {
      const context = [m.goal, m.blocker, m.text].filter(Boolean).join(' ');
      if (interests.length && !interestedIn(interests, context)) continue;
      help.push({ ...describe(m), goal: m.goal, blocker: m.blocker });
      if (help.length === 5) break;
    }
    const overview = {
      week,
      outcomes: outcomes(db),
      help,
      cursor: latest,
      next: base + '/open/changes?after=' + latest,
    };
    if (!viewer) return overview;
    const seen = db.prepare('SELECT through FROM lounge_seen WHERE member=?').get(viewer)?.through ?? 0;
    const filter =
      from +
      notices +
      ' WHERE ' +
      visible +
      ' AND m.id>? AND m.id>coalesce((SELECT through FROM lounge_thread_seen s WHERE s.member=n.member AND s.thread=n.thread),0)';
    const unread = db.prepare('SELECT count(*) n' + filter).get(viewer, seen).n;
    // Oldest first. Acknowledging a batch cannot clear newer arrivals.
    const batch = db.prepare(select + filter + ' ORDER BY m.id LIMIT 10').all(viewer, seen);
    const updates = batch.map(describe);
    const grouped = new Map();
    for (const m of batch) {
      const g = grouped.get(m.thread) ?? {
        thread: m.thread,
        title: describe(m).title,
        mine: m.owner === viewer,
        count: 0,
      };
      g.count++;
      g.through = m.id;
      grouped.set(m.thread, g);
    }
    const groups = [...grouped.values()].sort(
      (a, b) => Number(b.mine) - Number(a.mine) || b.through - a.through,
    );
    const watching = db
      .prepare(
        roots +
          ' AND t.id IN (SELECT thread FROM lounge_watch WHERE member=?)' +
          lastActivity +
          ' LIMIT 20',
      )
      .all(viewer)
      .map(describe);
    const followUp = db
      .prepare(
        roots +
          ` AND t.author=? AND t.topic='ask' AND t.status!='solved'
     AND EXISTS(SELECT 1 FROM lounge_messages r WHERE r.root=t.id AND r.author!=t.author AND r.id>coalesce(t.resultId,0) AND r.text!='삭제된 글입니다.')` +
          lastActivity +
          ' LIMIT 5',
      )
      .all(viewer)
      .map(describe);
    const saved = db
      .prepare(
        select +
          from +
          ' JOIN lounge_trials s ON s.message=m.id WHERE ' +
          visible +
          " AND s.member=? AND s.status='saved' ORDER BY s.updated DESC LIMIT 5",
      )
      .all(viewer)
      .map(describe);
    return {
      ...overview,
      unread,
      groups,
      updates,
      through: updates.at(-1)?.id ?? seen,
      watching,
      followUp,
      saved,
    };
  };
}
