import { sourceThreads } from './today.js';
import { createCommunity } from './community.js';
import { accessStore } from './access.js';
import { impactStore } from './impact.js';
import { compareOffers } from './intent.js';
import { createHash, randomUUID } from 'node:crypto';
import { schemas, route, inferFailure } from './router.js';
import { openLounge, noticeReader } from './lounge.js';
import { StationError } from './errors.js';
import { sameDigest } from './security.js';
export { StationError };

export function createStation(db, options = {}) {
  const journal = options.journalMode === 'DELETE' ? 'DELETE' : 'WAL';
  db.exec(`
    PRAGMA busy_timeout = 3000;
    PRAGMA journal_mode = ${journal};
    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY, created INTEGER NOT NULL, mode TEXT NOT NULL,
      topic TEXT, decision TEXT NOT NULL, service TEXT, failure TEXT, outcome TEXT
    );
    CREATE INDEX IF NOT EXISTS events_created ON events(created);
  `);
  const stats = db.prepare(`SELECT service,count(*) AS count,sum(outcome='success') AS success
    FROM (SELECT service,outcome,row_number() OVER(PARTITION BY service ORDER BY created DESC,rowid DESC) AS seq FROM events WHERE outcome IS NOT NULL AND service IS NOT NULL) WHERE seq<=50 GROUP BY service`);
  const insert = db.prepare('INSERT INTO events VALUES (?, ?, ?, ?, ?, ?, ?, NULL)');
  const impact = impactStore(db);
  const access = accessStore(db);
  const serviceHistory = () =>
    Object.fromEntries(stats.all().map(({ service, ...report }) => [service, report]));
  const lounge = openLounge(db, { catalog: impact.catalog, history: serviceHistory });
  const community = createCommunity(db);
  return {
    access,
    ready: () => db.prepare('SELECT count(*) as n FROM lounge_state').get().n === 1,
    catalog: impact.catalog,
    register: impact.register,
    lounge,
    community,
    sourceThreads: (ids, base) => sourceThreads(db, ids, base),
    nextNotice: noticeReader(db),
    prepareSnapshot() {
      try {
        db.exec('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE;');
      } catch {
        // Already in DELETE/MEMORY mode or read-only.
      }
    },
    threadIndex() {
      return db
        .prepare(
          "SELECT m.id,coalesce((SELECT max(r.created) FROM lounge_messages r WHERE r.root=m.id AND r.text!='삭제된 글입니다.'),m.created) updated FROM lounge_messages m JOIN lounge_members a ON a.id=m.author WHERE m.root IS NULL AND a.kind!='bot' AND m.topic!='play' AND m.text!='삭제된 글입니다.' ORDER BY m.id DESC LIMIT 49000",
        )
        .all();
    },
    removePublic(id, token, moderator) {
      const hash = createHash('sha256')
        .update(token ?? '')
        .digest('hex');
      db.exec('BEGIN IMMEDIATE');
      try {
        const row = db
          .prepare(
            'SELECT m.id, a.digest FROM lounge_messages m JOIN lounge_members a ON m.author=a.id WHERE m.id=?',
          )
          .get(id);
        if (!row) throw new StationError(404, '글을 찾을 수 없습니다.');
        if (!moderator && !sameDigest(row.digest, hash))
          throw new StationError(403, '작성한 글만 지울 수 있습니다.');
        db.prepare(
          "UPDATE lounge_messages SET text='삭제된 글입니다.',source=NULL,nextStep=NULL,goal=NULL,blocker=NULL,answerId=NULL,resultId=NULL,status=NULL WHERE id=?",
        ).run(id);
        db.prepare('UPDATE lounge_messages SET answerId=NULL WHERE answerId=?').run(id);
        db.prepare(
          "UPDATE lounge_messages SET resultId=NULL,answerId=NULL,status='open' WHERE resultId=?",
        ).run(id);
        db.prepare('DELETE FROM lounge_trials WHERE message=?').run(id);
        db.exec('UPDATE lounge_state SET revision=revision+1; COMMIT');
        return { removed: id };
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    run(op, input, user = null) {
      const schema = op === 'preview' ? schemas.resolve : schemas[op];
      if (!(op === 'preview' || Object.hasOwn(schemas, op)))
        throw new StationError(404, 'Unknown operation');
      const parsed = schema.safeParse(input);
      if (!parsed.success) {
        const fields = parsed.error.issues.map((i) => i.path.join('.') || 'body');
        throw new StationError(400, '입력값을 확인하세요 (' + fields.join(', ') + ')');
      }
      if (['execution', 'report', 'conversion'].includes(op)) {
        if (user) access.check(parsed.data.id, user);
        return impact.record(op, parsed.data);
      }
      if (op === 'partner_stats') {
        if (user?.role === 'agent') throw new StationError(403, '파트너 또는 관리자 권한이 필요합니다.');
        if (user?.role === 'partner') {
          if (parsed.data.service && parsed.data.service !== user.service)
            throw new StationError(403, '다른 서비스의 통계는 조회할 수 없습니다.');
          parsed.data.service = user.service;
        }
        const result = impact.dashboard(parsed.data);
        if (user?.role === 'partner') result.recoveries = [];
        return result;
      }
      const registry = impact.catalog();
      if (op === 'rescue') {
        const args = parsed.data;
        if (args.excluded.some((id) => !registry.some((s) => s.id === id)))
          throw new StationError(400, '등록되지 않은 서비스입니다.');
        if (!args.failure && !args.httpStatus)
          throw new StationError(400, '실패 원인이나 HTTP 상태가 필요합니다.');
        if (args.httpStatus) {
          const inferred = inferFailure(args.httpStatus);
          if (!args.failure || ['auth', 'timeout'].includes(inferred)) args.failure = inferred;
        }
      }
      if (op === 'compare_offers') return compareOffers(parsed.data);
      const history = serviceHistory();
      const result = route(
        op === 'preview' ? 'resolve' : op,
        parsed.data,
        history,
        registry,
        impact.recall(parsed.data.failure, parsed.data.excluded),
      );
      if (op === 'preview') return result;
      const id = randomUUID();
      db.exec('BEGIN IMMEDIATE');
      try {
        insert.run(
          id,
          Date.now(),
          op,
          result.topic,
          result.decision,
          result.routes[0]?.id ?? null,
          result.failure,
        );
        if (op === 'rescue' && result.routes.length) impact.remember(id, result.excluded);
        if (user) access.bind(id, user);
        db.exec('COMMIT');
        return { id, ...result };
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    history(user = null) {
      return db
        .prepare(
          'SELECT e.*,a.conversion,a.durationMs,a.costKrw,a.id IS NOT NULL OR e.outcome IS NOT NULL AS executed FROM events e LEFT JOIN station_actions a ON a.id=e.id WHERE (? IS NULL OR e.id IN (SELECT event FROM event_owner WHERE principal=?)) ORDER BY e.created DESC,e.rowid DESC LIMIT 30',
        )
        .all(user?.id ?? null, user?.id ?? null);
    },
    close() {
      db.close();
    },
  };
}
