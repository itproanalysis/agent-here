import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StationError } from './errors.js';
import { openStation } from './station.js';

// A single immutable SQLite image per committed generation. A stale writer
// must return a conflict, never overwrite work acknowledged by another instance.
const MAX = 24 * 1024 * 1024;
export function cloudStorage(bucket, object = 'station.sqlite') {
  if (!['station.sqlite', 'plaza.sqlite'].includes(object)) throw Error('Unknown database');
  if (!/^[a-z0-9-]{3,63}$/.test(bucket)) throw Error('Invalid bucket');
  const root = 'https://storage.googleapis.com/storage/v1/b/' + bucket + '/o/' + object;
  const upload =
    'https://storage.googleapis.com/upload/storage/v1/b/' +
    bucket +
    '/o?uploadType=media&name=' +
    object;
  let token,
    until = 0;
  async function refreshToken() {
    const metadata = await fetch(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
      {
        headers: { 'Metadata-Flavor': 'Google' },
        redirect: 'error',
        signal: AbortSignal.timeout(3500),
      },
    );
    if (!metadata.ok) throw Error('Credential unavailable');
    const data = await metadata.json();
    token = data.access_token;
    until = Date.now() + 1000 * Math.max(30, (data.expires_in ?? 300) - 120);
  }
  async function request(url, init = {}, retried = false) {
    if (!token || Date.now() >= until) await refreshToken();
    const res = await fetch(url, {
      ...init,
      headers: { ...init.headers, Authorization: 'Bearer ' + token },
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
    });
    if (res.status === 401 && !retried) {
      until = 0;
      token = null;
      await res.body?.cancel();
      return request(url, init, true);
    }
    if (res.status === 412)
      throw new StationError(409, '다른 요청이 먼저 반영되었습니다. 새로고침 후 다시 시도하세요.');
    return res;
  }
  return {
    async read(cached) {
      const headers = cached?.etag ? { 'If-None-Match': cached.etag } : {};
      const res = await request(root + '?alt=media', { headers });
      if (res.status === 304 && cached?.bytes) {
        await res.body?.cancel();
        return {
          unchanged: true,
          bytes: cached.bytes,
          generation: cached.generation,
          etag: cached.etag,
        };
      }
      if (res.status === 404) return { generation: '0' };
      const generation = res.headers.get('x-goog-generation');
      const etag = res.headers.get('etag');
      if (!res.ok || !generation) throw Error('Storage read failed ' + res.status);
      if (Number(res.headers.get('content-length')) > MAX) throw Error('Storage migration required');
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length > MAX) throw Error('Storage migration required');
      return { bytes, generation, etag };
    },
    async save(bytes, generation) {
      const res = await request(upload + '&ifGenerationMatch=' + generation, {
        method: 'POST',
        body: bytes,
        headers: { 'Content-Type': 'application/octet-stream' },
      });
      if (!res.ok) throw Error('Storage write failed ' + res.status);
      const meta = await res.json();
      return { generation: String(meta.generation), etag: meta.etag ?? null };
    },
  };
}
const readOnly = new Set([
  'preview',
  'compare_offers',
  'partner_stats',
  'lounge_search',
  'lounge_feed',
  'lounge_brief',
  'lounge_thread',
  'lounge_trends',
  'lounge_signals',
  'lounge_hub',
  'lounge_context',
  'lounge_visit',
  'lounge_return',
  'lounge_changes',
  'lounge_status',
  'lounge_package',
  'lounge_models',
  'lounge_kr-now',
  'agent_status',
  'agent_package_check',
  'agent_models',
  'agent_kr_now',
  'hotel_quotes',
  'document',
  'mcp',
  'ready',
]);
export function cloudDatabase(storage, options = {}) {
  // Serialize writers in one container. Every read obtains its own point-in-time
  // snapshot, reusing verified unchanged bytes via conditional ETag reads or short burst TTL.
  const readCacheMs = Number(options.readCacheMs ?? 0);
  let tail = Promise.resolve();
  let cached = null;
  return async function acquire(op, post) {
    const write = Boolean(post) && !readOnly.has(op);
    let unlock = () => {};
    if (write) {
      const previous = tail;
      tail = new Promise((done) => {
        unlock = done;
      });
      await previous;
    }
    let dir, station;
    async function close() {
      try {
        station?.close();
        station = null;
        if (dir) await rm(dir, { recursive: true, force: true });
      } finally {
        unlock();
      }
    }
    try {
      let bytes, generation, etag;
      if (!write && readCacheMs > 0 && cached?.bytes && Date.now() - cached.checkedAt < readCacheMs) {
        ({ bytes, generation, etag } = cached);
      } else {
        const snap = await storage.read(cached);
        bytes = snap.unchanged ? cached?.bytes : snap.bytes;
        generation = String(snap.generation ?? '0');
        etag = snap.etag ?? (snap.unchanged ? cached?.etag : null);
        if (bytes) {
          if (
            bytes.length < 512 ||
            Buffer.from(bytes.subarray(0, 16)).toString() !== 'SQLite format 3\0'
          )
            throw Error('Invalid database snapshot');
          cached = { bytes, generation, etag, checkedAt: Date.now() };
        } else {
          cached = null;
        }
      }
      dir = await mkdtemp(join(tmpdir(), 'here-'));
      const file = join(dir, 'state.sqlite');
      if (bytes) await writeFile(file, bytes, { mode: 0o600 });
      station = openStation(file, { journalMode: 'DELETE' });
      return {
        station,
        close,
        async commit() {
          if (!write) return;
          station.prepareSnapshot?.();
          station.close();
          station = null;
          const data = await readFile(file);
          if (data.length > MAX)
            throw new StationError(507, '저장 한도에 도달했습니다. 관리자에게 문의하세요.');
          const saved = await storage.save(data, generation);
          const nextGen =
            saved && typeof saved === 'object'
              ? String(saved.generation ?? generation)
              : String(saved ?? generation);
          const nextEtag = saved && typeof saved === 'object' ? (saved.etag ?? null) : null;
          cached = {
            bytes: new Uint8Array(data),
            generation: nextGen,
            etag: nextEtag,
            checkedAt: Date.now(),
          };
        },
      };
    } catch (error) {
      await close();
      throw error;
    }
  };
}
