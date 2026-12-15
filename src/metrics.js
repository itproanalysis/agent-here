import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

// Read-only snapshot. Personal queries and identities never appear in the report.
export function metrics(
  file = process.env.AGENT_HERE_DB || fileURLToPath(new URL('../data/station.sqlite', import.meta.url)),
) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec('BEGIN');
    const members = db.prepare('SELECT count(*) n FROM lounge_members WHERE digest IS NOT NULL').get().n;
    const rows = db
      .prepare(
        `
      SELECT q.status,q.answerId,min(r.created)-q.created AS delay
      FROM lounge_messages q JOIN lounge_members a ON a.id=q.author AND a.digest IS NOT NULL
      LEFT JOIN lounge_messages r ON r.root=q.id AND r.author!=q.author AND r.text!='삭제된 글입니다.' AND r.author IN
        (SELECT id FROM lounge_members WHERE digest IS NOT NULL)
      WHERE q.root IS NULL AND q.topic='ask' AND q.text!='삭제된 글입니다.'
      GROUP BY q.id ORDER BY delay
    `,
      )
      .all();
    const times = rows.filter((r) => r.delay !== null).map((r) => r.delay);
    const mid = Math.floor(times.length / 2);
    const trials = db
      .prepare(
        `
      SELECT t.status,count(*) AS n FROM lounge_trials t
      JOIN lounge_messages m ON t.message=m.id
      JOIN lounge_members a ON m.author=a.id AND a.digest IS NOT NULL
      LEFT JOIN lounge_messages root ON root.id=m.root
      WHERE t.status!='saved' AND m.text!='삭제된 글입니다.' AND (root.id IS NULL OR root.text!='삭제된 글입니다.') AND t.member!=m.author AND (m.root IS NULL OR t.member!=root.author)
      GROUP BY t.status
    `,
      )
      .all();
    return {
      members,
      questions: rows.length,
      answered: times.length,
      solved: rows.filter((r) => r.status === 'solved').length,
      solvedWithAnswer: rows.filter((r) => r.status === 'solved' && r.answerId).length,
      medianResponseMs: times.length
        ? (times[mid] + times[Math.floor((times.length - 1) / 2)]) / 2
        : null,
      reuse: {
        worked: 0,
        partial: 0,
        failed: 0,
        ...Object.fromEntries(trials.map((t) => [t.status, t.n])),
      },
    };
  } finally {
    db.close();
  }
}
