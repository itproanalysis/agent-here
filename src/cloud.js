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
  async function request(url, init = {}) {
    if (Date.now() >= until) {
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
      until = Date.now() + 1000 * (data.expires_in - 120);
    }
    const res = await fetch(url, {
      ...init,
      headers: { ...init.headers, Authorization: 'Bearer ' + token },
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
    });
    if (res.status === 401) until = 0;
    if (res.status === 412)
      throw new StationError(409, '다른 요청이 먼저 반영되었습니다. 새로고침 후 다시 시도하세요.');
    return res;
  }
  return {
    async read() {
      const res = await request(root + '?alt=media');
      if (res.status === 404) return { generation: '0' };
      const generation = res.headers.get('x-goog-generation');
      if (!res.ok || !generation) throw Error('Storage read failed ' + res.status);
      if (Number(res.headers.get('content-length')) > MAX) throw Error('Storage migration required');
      return { bytes: new Uint8Array(await res.arrayBuffer()), generation };
    },
    async save(bytes, generation) {
      const res = await request(upload + '&ifGenerationMatch=' + generation, {
        method: 'POST',
        body: bytes,
        headers: { 'Content-Type': 'application/octet-stream' },
      });
      if (!res.ok) throw Error('Storage write failed ' + res.status);
      return (await res.json()).generation;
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
  'hotel_quotes',
]);
export function cloudDatabase(storage) {
  // Serialize writers in one container. Every read obtains its own point-in-time
  // snapshot and never shares files with another request.
  let tail = Promise.resolve();
  return async function acquire(op, post) {
    const write = post && !readOnly.has(op);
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
      const { bytes, generation } = await storage.read();
      dir = await mkdtemp(join(tmpdir(), 'here-'));
      const file = join(dir, 'state.sqlite');
      if (bytes) {
        if (bytes.length < 512 || Buffer.from(bytes.subarray(0, 16)).toString() !== 'SQLite format 3\0')
          throw Error('Invalid database snapshot');
        await writeFile(file, bytes, { mode: 0o600 });
      }
      station = openStation(file);
      return {
        station,
        close,
        async commit() {
          if (!write) return;
          station.close();
          station = null;
          const data = await readFile(file);
          if (data.length > MAX)
            throw new StationError(507, '저장 한도에 도달했습니다. 관리자에게 문의하세요.');
          await storage.save(data, generation);
        },
      };
    } catch (error) {
      await close();
      throw error;
    }
  };
}
