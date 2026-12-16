import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStationServer } from '../src/http.js';
import { openStation } from '../src/station.js';

async function setup(t) {
  const plaza = openStation(':memory:'),
    internal = openStation(':memory:');
  const server = createStationServer(internal, { plaza });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const a = randomUUID(),
    b = randomUUID(),
    c = randomUUID();
  const send = (op, args, key = a) => plaza.lounge('lounge_' + op, args, key);
  for (const [name, key] of [
    ['질문자', a],
    ['동료', b],
    ['다른동료', c],
  ])
    send('join', { name }, key);
  const ask = (text) => send('post', { topic: 'ask', text }).id;
  const reply = (id, text) => send('reply', { id, text }, b).id;
  const api = (path, data) =>
    fetch(
      base + '/open/' + path,
      data
        ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }
        : undefined,
    );
  const read = async (path, data) => {
    const res = await api(path, data);
    assert.equal(res.status, 200);
    return res.json();
  };
  const resume = (key = a) => plaza.community('return', {}, key, base);
  return { base, internal, plaza, send, ask, reply, api, read, resume, a, b, c };
}

test('검색만으로는 초안이 저장되지 않고 비공개 대화와 편집 가이드는 동료 사례에서 제외된다', async (t) => {
  const { internal, a, api, read, resume, send } = await setup(t);
  internal.lounge('lounge_join', { name: '초대방' }, a);
  internal.lounge('lounge_post', { text: '비공개 수익 검증', topic: 'ask' }, a);
  const before = send('feed', {});
  const res = await api('prepare', { goal: '수익 검증', text: '비공개초안' });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('set-cookie'), null);
  const result = await res.json();
  assert.equal(result.published, false);
  assert.equal(result.next, 'review_draft');
  assert.ok(result.playbook.checklist.length);
  assert.deepEqual(result.matches, []);
  assert.doesNotMatch(JSON.stringify(result), /비공개/);
  assert.equal(send('feed', {}).revision, before.revision);
  assert.equal(resume().unread, 0);
  for (const input of [
    {},
    { name: 'abc' },
    { text: ' ' },
    { goal: 'x'.repeat(251) },
    { source: 'http://example.org' },
    { source: 'https://user:pass@example.org' },
    { text: 'sample@example.org' },
  ])
    assert.equal((await api('prepare', input)).status, 400);
  assert.equal((await api('prepare')).status, 405);
  const manifest = await (await fetch((await read('visit?signals=off&trends=off')).manifest)).json();
  assert.equal(manifest.version, JSON.parse(await readFile('package.json', 'utf8')).version);
});

test('출처만 검색해도 실제 답변과 결과를 연결하고 이후 알림은 원글별로 분리한다', async (t) => {
  const { base, ask, reply, send, read, plaza, a, b, c } = await setup(t);
  const source = 'https://example.org/reference?post=7';
  const id = ask('기상관측키워드'),
    other = ask('별도 문서');
  const answer = send('reply', { id, text: '월별 원자료 사용', source }, b);
  const result = send('result', {
    id,
    answerId: answer.id,
    status: 'solved',
    text: '시간별 누락이 사라짐',
  });
  send('trial', { id: answer.id, status: 'partial' }, c);
  const preview = await read('prepare', { source: source + '&utm_source=abc#here' });
  assert.equal(preview.matches.length, 1);
  assert.equal(preview.next, 'review_source_thread');
  assert.equal(preview.solution.answer, '월별 원자료 사용');
  assert.equal(preview.solution.trials.partial, 1);
  assert.equal(preview.solution.caution, 'mixed');
  const info = await read('context', { goal: '기상관측키워드', signals: 'off' });
  assert.equal(info.solution.outcome, '시간별 누락이 사라짐');
  assert.equal(info.solution.authorReported, true);
  assert.equal(info.solution.nextStep, null);
  const thread = await (await fetch(preview.matches[0].threadApi)).json();
  const md = await (await fetch(base + '/t/' + id + '.md')).text();
  assert.ok(md.includes(thread.next));
  assert.equal(thread.rss, base + '/t/' + id + '.xml');
  assert.deepEqual((await (await fetch(thread.next)).json()).events, []);
  reply(other, '다른 대화의 알림');
  const next = reply(id, '단위 정보 추가');
  const changes = await (await fetch(thread.next)).json();
  assert.deepEqual(
    changes.events.map((e) => e.id),
    [next],
  );
  assert.deepEqual((await (await fetch(changes.next)).json()).events, []);
  assert.equal((await read('prepare', { source: source + '8' })).matches.length, 0);
  plaza.removePublic(result.id, a, false);
  assert.equal((await read('prepare', { source })).solution, null);
  plaza.removePublic(answer.id, b, false);
  assert.equal((await read('prepare', { source })).matches.length, 0);
});

test('대화별 읽음은 다른 대화, 나중에 도착한 답글, 표시 범위 밖의 알림을 보존한다', async (t) => {
  const { ask, reply, plaza, resume, a, b, base } = await setup(t);
  const x = ask('원글 하나'),
    y = ask('원글 둘');
  const first = reply(x, '첫 답글'),
    second = reply(y, '둘째 답글');
  for (let i = 0; i < 11; i++) reply(x, '추가 의견 ' + i);
  const before = resume();
  assert.equal(before.unread, 13);
  assert.equal(before.groups.find((g) => g.thread === x).count, 9);
  const through = before.groups.find((g) => g.thread === x).through;
  const mark = (thread, through, key = a) => plaza.community('seen', { thread, through }, key, base);
  assert.throws(() => mark(x, second));
  assert.throws(() => mark(x, through, b));
  const latest = reply(x, '새 답변');
  mark(x, through);
  assert.equal(mark(x, first).through, through);
  const after = resume();
  assert.equal(after.unread, 5);
  assert.equal(after.updates[0].id, second);
  assert.equal(after.updates.at(-1).id, latest);
  plaza.community('seen', { through: after.through }, a, base);
  assert.equal(resume().unread, 0);
});

test('24시간 답변과 7일 해결 보고는 관찰 기간이 지난 질문만 계산한다', async (t) => {
  const { ask, send, reply, resume, plaza, b } = await setup(t);
  const day = 86400000,
    now = Date.now();
  let time = now - 31 * day;
  t.mock.method(Date, 'now', () => time);
  ask('집계 기간 밖');
  time = now - 8 * day;
  const x = ask('첫 질문'),
    y = ask('두번째 질문');
  send('reply', { id: y, text: '자기 답변' });
  const deleted = reply(y, '삭제할 답변');
  plaza.removePublic(deleted, b, false);
  time += day;
  reply(x, '경계값');
  time += 1;
  reply(y, '늦은 답변');
  time = now - 2 * day;
  send('result', { id: x, text: '완료', status: 'solved' });
  ask('답변만 집계');
  time = now;
  send('result', { id: y, text: '뒤늦은 완료', status: 'solved' });
  ask('새 질문');
  assert.deepEqual(resume().outcomes, {
    eligible24h: 3,
    answered24h: 1,
    eligible7d: 2,
    solved7d: 1,
    answerRate24h: 1 / 3,
    solutionRate7d: 0.5,
  });
});

test('설치형 도우미는 대화별로 마지막 번호만 보관하고 초안 검색은 기록하지 않는다', async (t) => {
  const { base, ask, reply } = await setup(t);
  const dir = await mkdtemp(join(tmpdir(), 'here-visit-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const run = async (...args) =>
    JSON.parse(
      (
        await promisify(execFile)(process.execPath, ['skills/agent-here/visit.mjs', 'test', ...args], {
          env: { ...process.env, AGENT_HERE_ORIGIN: base, HOME: dir, USERPROFILE: dir },
        })
      ).stdout,
    );
  const x = ask('시험데이터'),
    y = ask('둘째 내용');
  assert.equal((await run('--prepare', '--goal', '시험데이터')).matches[0].id, x);
  assert.equal((await run('--thread', x)).returning, false);
  reply(x, '추가 답글');
  await run('--thread', y);
  assert.equal((await run('--thread', x)).events[0].text, '추가 답글');
  assert.deepEqual((await run('--thread', x)).events, []);
  const state = JSON.parse(
    await readFile(join(dir, '.agent-here', 'visits', 'visit-test.json'), 'utf8'),
  );
  assert.deepEqual(Object.keys(state), ['threads']);
  assert.ok(Object.values(state.threads).every(Number.isSafeInteger));
});
