import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { services, topics } from './catalog.js';
import { StationError } from './errors.js';

const provider = z.strictObject({
  name: z
    .string()
    .trim()
    .min(2)
    .max(36)
    .regex(/^[가-힣a-zA-Z0-9 ._-]+$/),
  topic: z.enum(Object.keys(topics)),
  url: z
    .url({ protocol: /^https$/ })
    .max(450)
    .refine((s) => {
      const u = new URL(s);
      return (
        !u.username &&
        !u.password &&
        !u.search &&
        !u.hash &&
        u.hostname.includes('.') &&
        !/^[0-9.]+$/.test(u.hostname)
      );
    }),
});
const toggle = z.strictObject({ id: z.uuid(), active: z.boolean() });
const fail = (status, message) => {
  throw new StationError(status, message);
};

export function impactStore(db) {
  db.exec(`
 CREATE TABLE IF NOT EXISTS station_partners(
   id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, topic TEXT NOT NULL,
   url TEXT NOT NULL UNIQUE, active INTEGER NOT NULL DEFAULT 1
 );
 CREATE TABLE IF NOT EXISTS station_actions(
   id TEXT PRIMARY KEY REFERENCES events(id),durationMs INTEGER,costKrw INTEGER,
   conversion TEXT,amountKrw INTEGER
 );
 CREATE TABLE IF NOT EXISTS station_attempts(id TEXT PRIMARY KEY REFERENCES events(id),previous TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS event_service ON events(service,created);
 `);
  const list = db.prepare('SELECT * FROM station_partners ORDER BY rowid');
  function catalog() {
    return [
      ...services,
      ...list.all().map(({ active, ...s }) => ({
        ...s,
        custom: true,
        active: !!active,
        icon: 'globe',
        description: '운영자가 등록한 웹 서비스입니다. 제공 범위와 운영 주체를 확인하세요.',
        action: '링크와 지원 조건을 확인한 뒤 필요한 정보만 전달하세요.',
      })),
    ];
  }
  function register(input) {
    const update = toggle.safeParse(input);
    if (update.success) {
      if (
        !db
          .prepare('UPDATE station_partners SET active=? WHERE id=?')
          .run(Number(update.data.active), update.data.id).changes
      )
        fail(404, '해당 서비스가 없습니다.');
      return update.data;
    }
    const parsed = provider.safeParse(input);
    if (!parsed.success) fail(400, '서비스명과 분야, 쿼리나 인증 정보가 없는 HTTPS 주소를 확인하세요.');
    const { name, topic, url } = parsed.data;
    const href = new URL(url).href;
    if (
      catalog().some((s) => s.name.toLowerCase() === name.toLowerCase() || new URL(s.url).href === href)
    )
      fail(409, '이미 등록된 이름 또는 URL입니다.');
    const id = randomUUID();
    if (
      !db
        .prepare('INSERT OR IGNORE INTO station_partners(id,name,topic,url) VALUES(?,?,?,?)')
        .run(id, name, topic, href).changes
    )
      fail(409, '이미 등록된 서비스입니다.');
    return { id, name, topic, url: href, active: true };
  }
  const event = db.prepare('SELECT service,outcome FROM events WHERE id=?');
  const add = db.prepare('INSERT OR IGNORE INTO station_actions(id,durationMs,costKrw) VALUES(?,?,?)');
  const convert = db.prepare(
    'UPDATE station_actions SET conversion=?,amountKrw=? WHERE id=? AND conversion IS NULL',
  );
  function record(op, { id, outcome, kind, amountKrw = null, durationMs = null, costKrw = null }) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const e = event.get(id);
      if (!e) fail(404, '요청 기록을 찾지 못했어요.');
      if (!e.service) fail(409, '실행할 서비스가 없는 요청입니다.');
      if (op === 'report') {
        if (e.outcome && e.outcome !== outcome) fail(409, '이미 다른 결과가 확정되었습니다.');
        if (!e.outcome) db.prepare('UPDATE events SET outcome=? WHERE id=?').run(outcome, id);
      }
      add.run(id, durationMs, costKrw);
      if (op === 'conversion') {
        if (e.outcome !== 'success') fail(409, '성공으로 보고한 요청에만 전환을 기록할 수 있습니다.');
        if (!convert.run(kind, amountKrw, id).changes) {
          const old = db.prepare('SELECT conversion,amountKrw FROM station_actions WHERE id=?').get(id);
          if (old.conversion !== kind || old.amountKrw !== amountKrw)
            fail(409, '이미 다른 전환을 기록했습니다.');
        }
      } else {
        const old = db.prepare('SELECT durationMs,costKrw FROM station_actions WHERE id=?').get(id);
        if (
          [
            ['durationMs', durationMs],
            ['costKrw', costKrw],
          ].some(([k, v]) => v !== null && old[k] !== null && old[k] !== v)
        )
          fail(409, '이미 기록한 시간 또는 비용과 다릅니다.');
        db.prepare(
          'UPDATE station_actions SET durationMs=coalesce(durationMs,?),costKrw=coalesce(costKrw,?) WHERE id=?',
        ).run(durationMs, costKrw, id);
      }
      db.exec('COMMIT');
      return op === 'conversion'
        ? { id, kind, amountKrw }
        : op === 'report'
          ? { id, outcome }
          : { id, executed: true };
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
  const memory = db.prepare(`SELECT service,count(*) AS count,sum(outcome='success') AS success,
    round(avg(durationMs)) AS durationMs,round(avg(costKrw)) AS costKrw
    FROM (SELECT e.service,e.outcome,a.durationMs,a.costKrw,row_number() OVER(PARTITION BY e.service ORDER BY e.created DESC,e.rowid DESC) AS seq
     FROM events e JOIN station_attempts t ON t.id=e.id LEFT JOIN station_actions a ON a.id=e.id
     WHERE e.outcome IS NOT NULL AND e.mode='rescue' AND e.failure=? AND t.previous=?) WHERE seq<=50 GROUP BY service`);
  const key = (ids) => [...new Set(ids)].sort().join(',');
  function recall(failure, excluded) {
    if (!failure) return {};
    return Object.fromEntries(
      memory.all(failure, key(excluded)).map(({ service, ...row }) => [service, row]),
    );
  }
  const remember = db.prepare('INSERT INTO station_attempts(id,previous) VALUES(?,?)');
  function dashboard({ days = 0, service } = {}) {
    const since = days ? Date.now() - days * 86400000 : 0;
    const rows = db
      .prepare(
        `SELECT e.service,count(*) AS matched,
   sum(a.id IS NOT NULL OR e.outcome IS NOT NULL) AS executed,
   count(e.outcome) AS reported,sum(e.outcome IS 'success') AS solved,
   sum(e.mode='rescue' AND e.outcome IS NOT NULL) AS recoveryReports,
   sum(e.mode='rescue' AND e.outcome IS 'success') AS recovered,
   count(a.conversion) AS converted,sum(a.conversion IS 'booking') AS bookings,
   sum(a.conversion IS 'purchase') AS purchases,sum(a.conversion IS 'consultation') AS consultations,
   count(a.amountKrw) AS amounts,coalesce(sum(a.amountKrw),0) AS volumeKrw,
   count(a.durationMs) AS timings,coalesce(sum(a.durationMs),0) AS totalMs,
   count(a.costKrw) AS costs,coalesce(sum(a.costKrw),0) AS costKrw
   FROM events e LEFT JOIN station_actions a ON a.id=e.id WHERE e.service IS NOT NULL AND e.created>=? AND (? IS NULL OR e.service=?)
   GROUP BY e.service ORDER BY matched DESC,e.service`,
      )
      .all(since, service ?? null, service ?? null);
    const totals = {
      matched: 0,
      executed: 0,
      reported: 0,
      solved: 0,
      recoveryReports: 0,
      recovered: 0,
      converted: 0,
      bookings: 0,
      purchases: 0,
      consultations: 0,
      amounts: 0,
      volumeKrw: 0,
      timings: 0,
      totalMs: 0,
      costs: 0,
      costKrw: 0,
    };
    for (const { service: id, ...values } of rows)
      for (const [k, n] of Object.entries(values)) totals[k] = (totals[k] ?? 0) + n;
    const recoveries = db
      .prepare(
        `SELECT t.previous,e.service,e.failure,count(*) AS reports,sum(e.outcome='success') AS recovered
    FROM station_attempts t JOIN events e ON t.id=e.id WHERE e.outcome IS NOT NULL AND e.created>=? AND (? IS NULL OR e.service=?)
    GROUP BY t.previous,e.service,e.failure ORDER BY reports DESC LIMIT 30`,
      )
      .all(since, service ?? null, service ?? null);
    return { days, rows, totals, recoveries };
  }
  return {
    record,
    register,
    catalog,
    dashboard,
    recall,
    remember: (id, excluded) => remember.run(id, key(excluded)),
  };
}
