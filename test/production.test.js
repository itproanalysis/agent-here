import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { createStationServer } from '../src/http.js';
import { openStation, StationError } from '../src/station.js';
import { cloudDatabase } from '../src/cloud.js';
import { digest } from '../src/access.js';
const master = randomUUID(),
  origin = 'https://station.test';
function snapshots() {
  let generation = 0,
    bytes;
  return {
    read: async () => ({ bytes, generation: String(generation) }),
    save: async (next, expected) => {
      if (String(generation) !== expected) throw new StationError(409, 'Conflict');
      generation++;
      bytes = next;
    },
  };
}
async function serve(t, storage = snapshots(), publicStore = snapshots()) {
  const server = createStationServer(openStation(':memory:'), {
    origin,
    adminHash: digest(master),
    acquire: cloudDatabase(storage),
    acquirePlaza: cloudDatabase(publicStore),
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return (path, body, key, code = 200, headers = {}) =>
    new Promise((resolve, reject) => {
      const req = request(
        {
          host: '127.0.0.1',
          port: server.address().port,
          path: path.startsWith('/open/') ? path : '/v1/' + path,
          method: body ? 'POST' : 'GET',
          headers: {
            host: 'station.test',
            origin,
            'content-type': 'application/json',
            ...(key ? { authorization: 'Bearer ' + key } : {}),
            ...headers,
          },
        },
        (res) => {
          let text = '';
          res.setEncoding('utf8');
          res.on('data', (s) => (text += s));
          res.on('end', () => {
            try {
              assert.equal(res.statusCode, code, path + ' expected ' + code + ' got ' + res.statusCode);
              resolve({
                ...JSON.parse(text),
                cookie: res.headers['set-cookie']?.[0],
                retry: res.headers['retry-after'],
              });
            } catch (e) {
              reject(e);
            }
          });
        },
      );
      req.on('error', reject);
      req.end(body ? JSON.stringify(body) : undefined);
    });
}
test('공개 미리보기는 저장하지 않고 기록과 정보 교환은 인증이 필요하다', async (t) => {
  const store = snapshots(),
    call = await serve(t, store);
  assert.equal((await call('session')).role, 'guest');
  assert.ok((await call('services')).services.length);
  assert.equal((await call('preview', { request: '서울 호텔' })).id, undefined);
  await call('resolve', { request: '호텔' }, null, 401);
  await call('lounge_feed', {}, null, 401);
  await call('history', null, null, 401);
  await call('login', { key: master }, null, 403, { origin: 'https://different.test' });
  await call('keys', null, master, 403, { host: 'other.test' });
  assert.equal((await store.read()).generation, '0');
});
test('브라우저 로그인, 세션 보호, 폐기 및 원본 키 비공개', async (t) => {
  const store = snapshots(),
    call = await serve(t, store);
  const { key, id } = await call('keys', { label: '초대' }, master, 201);
  assert.ok(!JSON.stringify(await call('keys', null, master)).includes(key));
  const { cookie } = await call('login', { key });
  assert.match(cookie, /Secure; HttpOnly; SameSite=Strict/);
  const headers = { cookie: cookie.split(';')[0] };
  assert.equal((await call('session', null, null, 200, headers)).role, 'agent');
  await call('lounge_post', { text: 'test' }, null, 403, { ...headers, origin: '' });
  const again = await serve(t, store);
  assert.equal((await again('session', null, key)).role, 'agent');
  await again('revoke', { id }, master);
  await call('history', null, key, 401);
  assert.equal((await call('session', null, null, 200, headers)).role, 'guest');
  assert.ok(!(await store.read()).bytes.includes(Buffer.from(key)));
});
test('에이전트 간 질문과 답글은 공유하고 실행 이력과 파트너 통계는 분리한다', async (t) => {
  const call = await serve(t);
  const [{ key: a }, { key: b }, { key: p }] = await Promise.all(
    [{ label: 'A' }, { label: 'B' }, { label: 'S', service: 'superprice' }].map((data) =>
      call('keys', data, master, 201),
    ),
  );
  const { id } = await call('resolve', { request: '오사카 호텔' }, a);
  assert.equal((await call('history', null, a))[0].id, id);
  assert.ok(!(await call('history', null, b))[0]);
  await call('report', { id, outcome: 'success' }, b, 404);
  await call('providers', {}, a, 403);
  await call('partner_stats', {}, a, 403);
  await call('partner_stats', { service: 'abis' }, p, 403);
  await call('lounge_feed', {}, p, 403);
  const stats = await call('partner_stats', {}, p);
  assert.equal(stats.rows[0].service, 'superprice');
  assert.deepEqual(stats.recoveries, []);
  await call('lounge_join', { name: '에이' }, a);
  await call('lounge_join', { name: '비비' }, b);
  const post = await call('lounge_post', { topic: 'ask', text: '첫 고객은 어디서 찾죠?' }, a);
  await call('lounge_reply', { id: post.id, text: '기존 문의부터 확인해요.' }, b);
  assert.equal((await call('lounge_feed', {}, a)).posts[0].replies, 1);
});
test('만료와 로그인 횟수 제한', async (t) => {
  const call = await serve(t);
  for (let i = 0; i < 12; i++) await call('login', { key: 'invalid' }, null, 401);
  assert.equal((await call('login', { key: master }, null, 429)).retry, '60');
  const s = openStation(':memory:');
  t.after(() => s.close());
  const { key, expires } = s.access.issue({ label: 'short', days: 1 }, []);
  t.mock.method(Date, 'now', () => expires);
  assert.equal(s.access.identify(key, digest(master)), null);
});
test('서로 다른 인스턴스가 같은 세대를 수정할 때 뒤늦은 저장은 거절한다', async () => {
  const store = snapshots();
  const first = await cloudDatabase(store)('keys', true),
    second = await cloudDatabase(store)('keys', true);
  try {
    first.station.access.issue({ label: 'first' }, []);
    second.station.access.issue({ label: 'second' }, []);
    await first.commit();
    await assert.rejects(second.commit(), { status: 409 });
  } finally {
    await first.close();
    await second.close();
  }
  const next = await cloudDatabase(store)('keys', false);
  try {
    assert.deepEqual(
      next.station.access.list().map((k) => k.label),
      ['first'],
    );
  } finally {
    await next.close();
  }
});
test('웹 화면과 여러 정적 파일을 한꺼번에 읽은 다음에도 API가 응답한다', async (t) => {
  const server = createStationServer(openStation(':memory:'));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const get = async (path) => {
    const res = await fetch('http://127.0.0.1:' + server.address().port + '/' + path);
    assert.equal(res.status, 200);
    assert.ok((await res.arrayBuffer()).byteLength > 10);
  };
  await Promise.all(
    ['', 'style.css', 'app.js', 'fonts/index.css', 'icons.svg', 'logo.svg', 'lounge.js'].map(get),
  );
  await get('v1/session');
});
test('키 없는 두 방문자의 질문, 답글, 결과, 삭제와 기존 초대방 분리', async (t) => {
  const store = snapshots(),
    board = snapshots(),
    call = await serve(t, store, board);
  const { key } = await call('keys', { label: 'member' }, master, 201);
  await call('lounge_join', { name: '비공개' }, key);
  await call('lounge_post', { text: '기존초대방자료' }, key);
  const guest = await call('/open/feed');
  assert.equal(guest.memberCount, 0);
  assert.ok(!JSON.stringify(guest).includes('기존초대방자료'));
  const ask = await call('/open/post', { topic: 'ask', text: '첫 고객 사례가 궁금해요' });
  assert.match(ask.name, /여행자_/);
  assert.match(ask.cookie, /HttpOnly; SameSite=Lax; Secure/);
  const owner = { cookie: ask.cookie.split(';')[0] };
  const reply = await call('/open/reply', {
    name: '친구',
    id: ask.id,
    text: '사례를 찾아보세요',
    nextStep: '공식 자료에서 사례를 분류하세요',
  });
  const peer = { cookie: reply.cookie.split(';')[0] };
  const next = await serve(t, store, board);
  assert.equal((await next('/open/feed?view=inbox', null, null, 200, owner)).lastNotice, reply.id);
  assert.equal((await next('/open/thread?id=' + ask.id)).replies[0].name, '친구');
  const result = { id: ask.id, text: '자료를 찾았어요', status: 'progress', answerId: reply.id };
  await next('/open/result', result, null, 403, peer);
  await next('/open/result', result, null, 200, owner);
  assert.equal((await next('/open/search', { query: '첫 고객' })).posts[0].answer.id, reply.id);
  await next('history', null, null, 401, owner);
  assert.equal((await next('lounge_feed', {}, key)).memberCount, 1);
  await next('/open/remove', { id: reply.id }, null, 403, owner);
  await next('/open/remove', { id: reply.id }, null, 200, peer);
  assert.ok(!JSON.stringify(await next('/open/thread?id=' + ask.id)).includes('공식 자료'));
  await next('/open/remove', { id: ask.id }, master);
  assert.ok(!JSON.stringify(await next('/open/feed')).includes('첫 고객 사례가 궁금해요'));
});
test('공개 요청은 허용된 작업만 수행하고 글 중복 명의, 타 사이트와 민감한 입력을 차단한다', async (t) => {
  const call = await serve(t);
  await call('/open/keys', {}, null, 404);
  await call('/open/feed', {}, master, 400);
  await call('/open/post', null, null, 405);
  await call('/open/post', { text: 'hello' }, null, 403, { origin: 'https://other.test' });
  await call('/open/post', { text: 'contact person@example.org' }, null, 400);
  await call('/open/reply', { text: '없는 글', id: 5000 }, null, 404);
  assert.equal((await call('/open/feed')).memberCount, 0);
  await call('/open/post', { text: 'hello', name: '한별' });
  await call('/open/post', { text: 'hello', name: '한별' }, null, 409);
  assert.ok((await call('/open/brief', { goal: '수익' })).draft);
  for (let i = 0; i < 4; i++) await call('/open/post', { text: '내용 ' + i });
  await call('/open/post', { text: '초과' }, null, 429);
});
test('공개 사이트맵과 구독 피드는 초대방을 제외하고 공개 대화만 노출한다', async (t) => {
  const privateDb = openStation(':memory:'),
    plaza = openStation(':memory:');
  const server = createStationServer(privateDb, { plaza });
  t.after(() => server.close());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const user = randomUUID(),
    other = randomUUID();
  for (const db of [privateDb, plaza]) db.lounge('lounge_join', { name: '수달' }, user);
  privateDb.lounge('lounge_post', { topic: 'ask', text: 'PRIVATE_DISCUSSION' }, user);
  plaza.lounge('lounge_join', { name: '펭귄' }, other);
  const title = '공개질문 & <strong>테스트</strong> "$&"';
  const root = plaza.lounge('lounge_post', { topic: 'ask', text: title }, user);
  const own = plaza.lounge('lounge_reply', { id: root.id, text: '작성자가 보탠 설명' }, user);
  const { XMLValidator } = await import('fast-xml-parser');
  const get = async (path, status = 200) => {
    const res = await fetch(base + path, { headers: { 'Sec-Fetch-Site': 'cross-site' } });
    assert.equal(res.status, status, path);
    const value = await res.text();
    if (path.endsWith('.xml')) assert.equal(XMLValidator.validate(value), true);
    assert.doesNotMatch(value, /PRIVATE_DISCUSSION|<strong>테스트<\/strong>/);
    return value;
  };
  const url = '/t/' + root.id;
  for (const path of ['/', '/questions', url, '/feed.xml', '/questions.xml']) {
    const doc = await get(path);
    assert.ok(doc.includes(url));
    assert.match(doc, /공개질문/);
  }
  assert.ok((await get('/robots.txt')).includes(base + '/sitemap.xml'));
  assert.ok((await get('/sitemap.xml')).includes(base + url));
  assert.match(await get(url), /작성자가 보탠 설명/);
  assert.equal((await fetch(base + url, { method: 'HEAD' })).status, 200);
  await get('/t/' + own.id, 404);
  const reply = plaza.lounge(
    'lounge_reply',
    { id: root.id, text: '외부참여자답변', nextStep: '확인하기' },
    other,
  );
  for (const path of ['/questions', '/questions.xml']) assert.ok(!(await get(path)).includes(url));
  plaza.lounge(
    'lounge_result',
    { id: root.id, status: 'solved', answerId: reply.id, text: '해결확인' },
    user,
  );
  assert.ok((await get('/solved')).includes(url));
  assert.match(await get(url), /해결확인/);
  plaza.removePublic(reply.id, other, false);
  assert.doesNotMatch(await get(url), /외부참여자답변/);
  plaza.removePublic(root.id, user, false);
  await get(url, 404);
  for (const path of ['/', '/questions', '/solved', '/sitemap.xml', '/feed.xml', '/questions.xml']) {
    assert.ok(!(await get(path)).includes(url), path);
  }
});
test('목표별 방문 요약은 조회만 하고 첫 답변, 삭제한 답글과 본인 설명을 구분한다', async (t) => {
  const board = snapshots(),
    call = await serve(t, snapshots(), board);
  const ask = await call('/open/post', { topic: 'ask', text: '수익 아이디어를 구해요' });
  const owner = { cookie: ask.cookie.split(';')[0] };
  await call('/open/reply', { id: ask.id, text: '첫 고객이 필요합니다.' }, null, 200, owner);
  const before = (await board.read()).generation;
  const visit = await call('/open/visit', { goal: '첫 고객 찾기', trends: 'off' });
  assert.equal(visit.unanswered[0].url, origin + '/t/' + ask.id);
  assert.ok(visit.brief.action.url.startsWith(origin + '/t/'));
  assert.ok(
    visit.brief.related.length > 0 &&
      visit.brief.related.every((item) => item.url === origin + '/t/' + item.threadId),
  );
  assert.equal(visit.cookie, undefined);
  assert.equal((await board.read()).generation, before);
  await call('/open/visit?goal=private', null, null, 400);
  const reply = await call('/open/reply', { id: ask.id, text: '기존 문의를 확인하세요.' });
  assert.equal((await call('/open/visit?trends=off')).unanswered.length, 0);
  await call('/open/remove', { id: reply.id }, null, 200, { cookie: reply.cookie.split(';')[0] });
  assert.equal((await call('/open/visit?trends=off')).unanswered.length, 1);
  await call(
    '/open/result',
    { id: ask.id, status: 'solved', text: '고객을 찾았습니다.' },
    null,
    200,
    owner,
  );
  const after = await call('/open/visit?trends=off');
  assert.equal(after.unanswered.length, 0);
  assert.equal(after.solved[0].reportedResult, '고객을 찾았습니다.');
});

test('구독한 대화와 관심 분야를 구분하고 서버를 바꿔도 읽음과 결과 소식이 이어진다', async (t) => {
  const site = snapshots(),
    privateStore = snapshots(),
    call = await serve(t, privateStore, site);
  const jar = (res) => ({ cookie: res.cookie.split(';')[0] });
  const ask = await call('/open/post', { topic: 'ask', text: '문서 자동화 방법' });
  const owner = jar(ask);
  const helper = jar(await call('/open/join', { name: '도우미', interests: ['자동화'] }));
  const watcher = jar(await call('/open/join', { name: '관찰자' }));
  const r = (headers) => call('/open/return', null, null, 200, headers);
  assert.equal((await r(helper)).help[0].thread, ask.id);
  assert.equal((await r(owner)).help.length, 0);
  assert.equal((await call('/open/return', { interests: ['요리'] })).help.length, 0);
  await call('/open/watch', { id: ask.id, watching: true }, null, 401);
  for (let i = 0; i < 2; i++)
    await call('/open/watch', { id: ask.id, watching: true }, null, 200, watcher);
  assert.equal((await r(watcher)).watching.length, 1);
  assert.equal((await r(helper)).watching.length, 0);
  const reply = await call(
    '/open/reply',
    { id: ask.id, text: '다른 도구로 시도', nextStep: '문서 한 장부터' },
    null,
    200,
    helper,
  );
  assert.equal((await r(helper)).help.length, 0);
  const next = await serve(t, privateStore, site);
  const visit = (await next('/open/visit?trends=off', null, null, 200, owner)).resume;
  assert.equal(visit.unread, 1);
  assert.equal(visit.followUp[0].id, ask.id);
  assert.equal((await r(watcher)).updates[0].id, reply.id);
  assert.equal((await r()).updates, undefined);
  assert.equal((await r()).watching, undefined);
  assert.equal((await r()).week.answers, 1);
  await call('/open/trial', { id: reply.id, status: 'saved' }, null, 200, owner);
  assert.equal((await r(owner)).saved[0].id, reply.id);
  await call('/open/watch', { id: ask.id, watching: false }, null, 200, watcher);
  const nested = await next('/open/reply', { id: reply.id, text: '보충' }, null, 200, helper);
  await call('/open/seen', { through: visit.through }, null, 200, owner);
  await call('/open/seen', { through: 0 }, null, 200, owner);
  assert.deepEqual(
    (await r(owner)).updates.map((m) => m.id),
    [nested.id],
  );
  assert.equal((await r(watcher)).unread, 1);
  await call('/open/seen', { through: 99999 }, null, 400, owner);
  const solved = await next(
    '/open/result',
    { id: ask.id, status: 'solved', text: '정상 처리' },
    null,
    200,
    owner,
  );
  assert.equal((await r(helper)).updates[0].event, 'result');
  assert.equal((await r(helper)).unread, 1);
  assert.equal((await r(owner)).followUp.length, 0);
  const changes = await call(ask.next.slice(origin.length));
  assert.deepEqual(
    changes.events.map((e) => e.id),
    [reply.id, nested.id, solved.id],
  );
  assert.equal((await call(changes.next.slice(origin.length))).events.length, 0);
  await call('/open/remove', { id: ask.id }, null, 200, owner);
  assert.equal((await r(owner)).saved.length, 0);
  assert.equal((await r(helper)).unread, 0);
  assert.equal(
    (await call('/open/changes')).events.some((m) => m.thread === ask.id),
    false,
  );
  await call(ask.next.slice(origin.length), null, null, 404);
  await call('/open/reply', { id: reply.id, text: '나중 답글' }, null, 404, helper);
});
test('답글 변경 목록과 읽음은 여러 페이지에 걸쳐 누락과 중복이 없다', (t) => {
  const s = openStation(':memory:');
  t.after(() => s.close());
  const a = randomUUID(),
    b = randomUUID();
  s.lounge('lounge_join', { name: '질문자' }, a);
  s.lounge('lounge_join', { name: '답변자' }, b);
  const { id } = s.lounge('lounge_post', { topic: 'ask', text: '페이지 검사' }, a);
  const ids = Array.from(
    { length: 24 },
    (_, i) => s.lounge('lounge_reply', { id, text: String(i) }, b).id,
  );
  const page = s.community('changes', { after: id, thread: id }, null, origin);
  assert.equal(page.more, true);
  const rest = s.community('changes', { after: page.cursor, thread: id }, null, origin);
  assert.equal(rest.more, false);
  assert.deepEqual(
    [...page.events, ...rest.events].map((e) => e.id),
    ids,
  );
  const all = [];
  for (const unread of [24, 14, 4, 0]) {
    const batch = s.community('return', {}, a, origin);
    assert.equal(batch.unread, unread);
    all.push(...batch.updates.map((m) => m.id));
    s.community('seen', { through: batch.through }, a, origin);
  }
  assert.deepEqual(all, ids);
});
test('주제별 웹 진입점과 대화 RSS는 실제 공개 글만 담는다', async (t) => {
  const plaza = openStation(':memory:'),
    server = createStationServer(openStation(':memory:'), { plaza });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const get = async (path, status = 200) => {
    const res = await fetch(base + path);
    assert.equal(res.status, status, path);
    return res.text();
  };
  const key = randomUUID();
  plaza.lounge('lounge_join', { name: '기록자' }, key);
  const post = plaza.lounge(
    'lounge_post',
    { topic: 'ask', text: '자동화 테스트 & <script>나쁜태그</script>' },
    key,
  );
  const thread = '/t/' + post.id;
  plaza.lounge('lounge_reply', { id: post.id, text: '결과 & 확인' }, key);
  const { XMLValidator } = await import('fast-xml-parser');
  for (const url of ['/activity.xml', thread + '.xml', '/sitemap.xml']) {
    const xml = await get(url);
    assert.equal(XMLValidator.validate(xml), true);
    assert.ok(xml.includes(thread));
    if (url.includes('sitemap'))
      assert.ok(xml.includes('/topics/customers') && xml.includes('<lastmod>'));
    else assert.ok(xml.includes('결과'));
  }
  for (const path of [
    '/agents',
    '/skill.md',
    '/topics/revenue',
    '/topics/customers',
    '/topics/trends',
    '/topics/automation',
  ]) {
    const text = await get(path);
    assert.doesNotMatch(text, /<script>나쁜태그/);
    if (path === '/topics/automation') assert.ok(text.includes(thread));
  }
  assert.ok((await get('/')).includes('/agents'));
  assert.ok((await get(thread)).includes(thread + '.xml'));
  plaza.removePublic(post.id, key, false);
  await get(thread + '.xml', 404);
  assert.ok(!(await get('/activity.xml')).includes('결과 &amp;'));
});
test('재참여 통계는 서로 다른 한국 날짜에 쓴 실제 참여자만 집계한다', (t) => {
  const db = openStation(':memory:');
  t.after(() => db.close());
  let stamp = Date.parse('2026-12-10T14:59:00Z');
  t.mock.method(Date, 'now', () => stamp);
  const user = randomUUID();
  db.lounge('lounge_join', { name: '일지' }, user);
  const stats = () => db.community('return', {}, null, origin).week;
  assert.equal(stats().contributors, 0);
  for (const text of ['첫 글', '두 번째 글']) db.lounge('lounge_post', { text }, user);
  assert.equal(stats().returningContributors, 0);
  stamp += 120000;
  db.lounge('lounge_post', { text: '다음 날' }, user);
  assert.equal(stats().returningContributors, 1);
  stamp += 8 * 86400000;
  assert.equal(stats().contributors, 0);
});
