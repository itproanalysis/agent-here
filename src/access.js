import { randomBytes, createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { StationError } from './errors.js';

export const digest = (value) => createHash('sha256').update(value).digest('hex');
const token = () => randomBytes(32).toString('base64url');
const fail = (status, msg) => {
  throw new StationError(status, msg);
};
const grant = z.strictObject({
  label: z.string().trim().min(1).max(60),
  days: z.int().min(1).max(365).default(30),
  service: z.string().min(1).max(60).optional(),
});
const admin = { id: 'station-admin', role: 'admin', service: null };
export function accessStore(db) {
  db.exec(`
 CREATE TABLE IF NOT EXISTS access_keys(
 id TEXT PRIMARY KEY, label TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, service TEXT,
 created INTEGER NOT NULL, expires INTEGER NOT NULL, revoked INTEGER);
 CREATE TABLE IF NOT EXISTS access_sessions(
 hash TEXT PRIMARY KEY, principal TEXT NOT NULL, expires INTEGER NOT NULL, adminVersion TEXT);
 CREATE INDEX IF NOT EXISTS session_expiry ON access_sessions(expires);
 CREATE TABLE IF NOT EXISTS event_owner(event TEXT PRIMARY KEY REFERENCES events(id),principal TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS owner_events ON event_owner(principal);
 `);
  const session = db.prepare(
    'SELECT principal,adminVersion FROM access_sessions WHERE hash=? AND expires>?',
  );
  const lookup = db.prepare(
    'SELECT id,service FROM access_keys WHERE (id=? OR hash=?) AND expires>? AND revoked IS NULL',
  );
  const principal = (id, hash) => {
    const key = lookup.get(id, hash, Date.now());
    return key ? { ...key, role: key.service ? 'partner' : 'agent' } : null;
  };
  return {
    identify(secret, adminHash) {
      if (!secret || !/^[a-zA-Z0-9_-]{32,128}$/.test(secret)) return null;
      const hash = digest(secret);
      if (
        typeof adminHash === 'string' &&
        /^[a-f0-9]{64}$/.test(adminHash) &&
        timingSafeEqual(Buffer.from(hash), Buffer.from(adminHash))
      )
        return admin;
      return principal(null, hash);
    },
    issue(input, registry) {
      const parsed = grant.safeParse(input);
      if (!parsed.success) fail(400, '이름과 유효 기간을 확인하세요.');
      const { label, days, service } = parsed.data;
      if (service && !registry.some((s) => s.id === service && s.active !== false))
        fail(400, '활성 서비스를 선택하세요.');
      const id = randomUUID(),
        key = token(),
        created = Date.now(),
        expires = created + days * 86400000;
      db.prepare('INSERT INTO access_keys VALUES(?,?,?,?,?,?,NULL)').run(
        id,
        label,
        digest(key),
        service ?? null,
        created,
        expires,
      );
      return { id, key, expires };
    },
    list: () =>
      db
        .prepare(
          'SELECT id,label,created,expires,revoked,service FROM access_keys ORDER BY created DESC',
        )
        .all(),
    revoke(input) {
      const parsed = z.strictObject({ id: z.uuid() }).safeParse(input);
      if (!parsed.success) fail(400, '키 ID를 확인하세요.');
      const { id } = parsed.data;
      if (
        !db.prepare('UPDATE access_keys SET revoked=coalesce(revoked,?) WHERE id=?').run(Date.now(), id)
          .changes
      )
        fail(404, '키를 찾지 못했습니다.');
      db.prepare('DELETE FROM access_sessions WHERE principal=?').run(id);
      return { id, revoked: true };
    },
    login(user, adminHash) {
      if (!user) fail(401, '키가 유효하지 않거나 만료됐습니다.');
      const secret = token(),
        now = Date.now();
      db.prepare('DELETE FROM access_sessions WHERE expires<=?').run(now);
      db.prepare('INSERT INTO access_sessions VALUES(?,?,?,?)').run(
        digest(secret),
        user.id,
        now + 8 * 3600000,
        user.role === 'admin' ? digest(adminHash) : null,
      );
      return secret;
    },
    session(secret, adminHash) {
      if (!secret) return null;
      const row = session.get(digest(secret), Date.now());
      if (!row) return null;
      if (row.principal === admin.id) return row.adminVersion === digest(adminHash) ? admin : null;
      return principal(row.principal, null);
    },
    logout(secret) {
      if (secret) db.prepare('DELETE FROM access_sessions WHERE hash=?').run(digest(secret));
    },
    bind(event, user) {
      db.prepare('INSERT INTO event_owner VALUES(?,?)').run(event, user.id);
    },
    check(event, user) {
      if (!db.prepare('SELECT 1 FROM event_owner WHERE event=? AND principal=?').get(event, user.id))
        fail(404, '요청 기록을 찾지 못했습니다.');
    },
  };
}

// Namespace-isolated rate limiter so public traffic cannot starve authenticated APIs or health checks.
export function createLimit(perNamespaceCap = 2500) {
  const namespaces = new Map();
  return (id, max) => {
    const sep = id.indexOf(':');
    const ns = sep === -1 ? 'global' : id.slice(0, sep);
    let buckets = namespaces.get(ns);
    if (!buckets) {
      buckets = new Map();
      namespaces.set(ns, buckets);
    }
    const now = Date.now();
    let entry = buckets.get(id);
    if (!entry || entry.until <= now) {
      if (buckets.size >= perNamespaceCap) {
        for (const [k, v] of buckets) if (v.until <= now) buckets.delete(k);
        while (buckets.size >= perNamespaceCap) {
          const oldest = buckets.keys().next().value;
          if (oldest === undefined) break;
          buckets.delete(oldest);
        }
      }
      entry = { until: now + 60000, count: 0 };
      buckets.set(id, entry);
    }
    if (++entry.count > max) fail(429, '분당 요청 한도를 초과했습니다. 잠시 후 다시 시도하세요.');
  };
}
