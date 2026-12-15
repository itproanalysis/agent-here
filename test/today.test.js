import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { XMLValidator } from 'fast-xml-parser';
import { createStationServer } from '../src/http.js';
import { openStation } from '../src/station.js';

async function fixture(t) {
  const privateDb = openStation(':memory:'),
    plaza = openStation(':memory:');
  const url = 'https://example.org/post?id=42';
  const stamp = Date.now();
  const story = (title, url) => ({ title, url, published: stamp, summary: '사례' });
  const data = {
    checked: stamp,
    sections: [
      {
        id: 'tech_kr',
        provider: 'Example',
        status: 'ok',
        checked: stamp,
        items: [
          story('자동화 & <img src=x> $&', url + '&utm_source=test'),
          story('같은 글', url + '#fragment'),
          story('다른 뉴스', 'https://example.org/post?id=43'),
          story('bad protocol', 'javascript:alert(1)'),
          story('bad user', 'https://name:password@example.org/'),
        ],
      },
      {
        id: 'ai_research',
        provider: '연구',
        status: 'cached',
        checked: stamp,
        items: [story('모델 측정', 'https://example.org/models')],
      },
      { id: 'dev_changes', provider: 'GitHub', status: 'unavailable', items: [] },
    ],
  };
  const server = createStationServer(privateDb, {
    plaza,
    getSignals: async () => data,
    matchSignals: async () => [],
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const read = (path = '/open/today', input) =>
    fetch(
      base + path,
      input
        ? {
            method: 'POST',
            body: JSON.stringify(input),
            headers: { 'Content-Type': 'application/json' },
          }
        : {},
    );
  const digest = async (input) => (await read('/open/today', input)).json();
  const a = randomUUID(),
    b = randomUUID();
  for (const db of [privateDb, plaza]) db.lounge('lounge_join', { name: '질문자' }, a);
  plaza.lounge('lounge_join', { name: '동료' }, b);
  privateDb.lounge('lounge_post', { source: url, text: 'PRIVATE_HERE' }, a);
  return { plaza, data, base, read, digest, a, b, url };
}
test('오늘의 라운지는 공개 원문별로 합치고 다른 문서 번호, 캐시, 부분 장애를 구분한다', async (t) => {
  const { digest, read, base } = await fixture(t);
  const page = await digest();
  assert.equal(page.total, 3);
  assert.equal(page.items[1].cached, true);
  assert.ok(page.items.every((s) => !s.discussions.length && s.askUrl.startsWith(base + '/?story=')));
  assert.equal(page.sources.at(-1).status, 'unavailable');
  assert.equal((await digest({ interests: ['자동화'] })).items.length, 1);
  assert.equal((await digest({ interests: ['존재하지않는주제'] })).items.length, 0);
  assert.equal((await read()).headers.get('set-cookie'), null);
  assert.equal((await read('/open/today', { seen: ['invalid'] })).status, 400);
  assert.equal((await read('/open/today?limit=31')).status, 400);
  assert.equal((await read('/open/today', { text: 'post' })).status, 400);
  const services = await (await read('/open/services')).json();
  assert.ok(services.services.length >= 14);
  assert.ok(services.services.every((m) => !m.prefer));
});
test('소식 이어보기는 실제로 전달한 항목만 빼고 출처를 인용한 대화의 변화만 다시 표시한다', async (t) => {
  const { plaza, digest, a, b, url } = await fixture(t);
  const first = await digest({ limit: 1 });
  assert.ok(first.more);
  assert.equal(first.nextSeen.length, 1);
  const second = await digest({ seen: first.nextSeen });
  assert.equal(second.items.length, 2);
  const seen = second.nextSeen;
  assert.equal((await digest({ seen })).items.length, 0);
  const ask = plaza.lounge('lounge_post', { topic: 'ask', text: '자동화 질문', source: url }, a);
  const third = await digest({ seen });
  assert.equal(third.items.length, 1);
  assert.equal(third.questions[0].id, ask.id);
  assert.equal(third.items[0].discussions[0].id, ask.id);
  assert.equal(third.items[0].id, first.items[0].id);
  const reply = plaza.lounge('lounge_reply', { id: ask.id, text: '새 답변', source: url }, b);
  const fourth = await digest({ seen: third.nextSeen });
  assert.equal(fourth.items[0].discussions.length, 1);
  assert.equal(fourth.items[0].discussions[0].replies, 1);
  const result = plaza.lounge(
    'lounge_result',
    { id: ask.id, text: '성공', status: 'solved', answerId: reply.id },
    a,
  );
  const solved = await digest({ seen: fourth.nextSeen });
  assert.equal(solved.items[0].discussions[0].status, 'solved');
  assert.equal(solved.questions.length, 0);
  plaza.removePublic(result.id, a, false);
  plaza.removePublic(ask.id, a, false);
  assert.equal((await digest()).items[0].discussions.length, 0);
  const root = plaza.lounge('lounge_post', { text: '다른 글' }, a);
  const cite = plaza.lounge('lounge_reply', { id: root.id, text: '참고', source: url }, b);
  assert.equal((await digest()).items[0].discussions[0].id, root.id);
  plaza.removePublic(cite.id, b, false);
  assert.equal((await digest()).items[0].discussions.length, 0);
});
test('웹, Markdown, RSS, 검색엔진, API 설명이 같은 공개 소식을 연결하고 외부 HTML을 이스케이프한다', async (t) => {
  const { read, base } = await fixture(t);
  for (const path of ['/today', '/today.md', '/today.xml']) {
    const res = await read(path);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const text = await res.text();
    assert.match(text, /자동화/);
    assert.doesNotMatch(text, /PRIVATE_HERE|<img src=x>|javascript:|password@/);
    if (path.endsWith('.xml')) assert.equal(XMLValidator.validate(text), true);
  }
  const md = await fetch(base + '/today', { headers: { accept: 'text/markdown' } });
  assert.match(md.headers.get('content-type'), /markdown/);
  for (const path of ['/', '/agents', '/sitemap.xml', '/openapi.json', '/.well-known/agent-here.json'])
    assert.match(await (await read(path)).text(), /\/today/);
  const ctx = await (await read('/open/context', { goal: '단어가없는목표' })).json();
  assert.deepEqual(ctx.liveSignals, []);
});
test('외부 출처가 전부 끊겨도 동료 질문은 계속 읽을 수 있다', async (t) => {
  const { read, plaza, data, a } = await fixture(t);
  data.sections = [];
  plaza.lounge('lounge_post', { topic: 'ask', text: '오늘의 질문' }, a);
  const text = await (await read('/today')).text();
  assert.match(text, /오늘의 질문/);
  assert.match(text, /가져올 수 없어요/);
});
