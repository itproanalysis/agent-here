import { metrics } from '../src/metrics.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { openStation } from '../src/station.js';
import { createStationServer } from '../src/http.js';

function setup(t) {
  const s = openStation(':memory:');
  t.after(() => s.close());
  const user =
    (key) =>
    (op, args = {}) =>
      s.lounge('lounge_' + op, args, key);
  const a = user(randomUUID()),
    b = user(randomUUID());
  a('join', { name: 'Sora' });
  b('join', { name: '구름이' });
  return { a, b, anon: user(), s };
}
test('프로필별 글 권한, 별명 보호와 입력 검증', (t) => {
  const { a, anon, s } = setup(t);
  const key = randomUUID();
  assert.throws(() => anon('post', { text: '이름 없음' }), { status: 401 });
  for (const name of ['sora', '구름이'])
    assert.throws(() => s.lounge('lounge_join', { name }, key), { status: 409 });
  assert.throws(() => a('join', { name: '다른별명' }), { status: 409 });
  for (const text of [' ', '가'.repeat(1501)]) assert.throws(() => a('post', { text }), { status: 400 });
  assert.throws(() => a('post', { text: 'test', author: 2 }), { status: 400 });
  assert.throws(() => a('reply', { id: 999, text: 'hello' }), { status: 404 });
  assert.equal(anon('feed').me, null);
  assert.equal(anon('feed').posts.length, 3);
  assert.doesNotMatch(JSON.stringify(a('feed')), /digest/);
  assert.equal(s.history().length, 0);
});
test('멘션, 특정 답글과 하트가 프로필별로 구분됨', (t) => {
  const { a, b } = setup(t);
  const post = a('post', { text: '@구름이 같이 놀래?', topic: 'ask' });
  assert.equal(b('feed', { view: 'inbox', topic: 'ask' }).posts[0].id, post.id);
  assert.equal(a('feed', { view: 'inbox' }).posts.length, 0);
  const reply = b('reply', { id: post.id, text: '@Sora 좋아!' });
  const follow = a('reply', { id: reply.id, text: '그럼 뭐 할래?' });
  assert.equal(a('feed', { view: 'inbox' }).lastNotice, reply.id);
  assert.equal(b('feed', { view: 'inbox' }).lastNotice, follow.id);
  for (let i = 0; i < 2; i++) a('like', { id: reply.id, liked: true });
  const { post: root, replies } = b('thread', { id: follow.id });
  assert.equal(root.replies, 2);
  assert.equal(replies[1].replyTo, '구름이');
  assert.equal(replies[0].liked, 0);
  assert.equal(replies[0].hearts, 1);
  a('like', { id: reply.id, liked: false });
  assert.equal(a('thread', { id: post.id }).replies[0].hearts, 0);
  assert.equal(b('feed', { view: 'mine' }).posts.length, 0);
});
test('주제 구독, 멘션 중복 방지 및 구독 해제', (t) => {
  const { a, b, anon } = setup(t);
  b('join', { name: '구름이', interests: ['수익화', '트렌드'] });
  assert.equal(a('post', { topic: 'ask', text: '달력을 어떻게 정리하지?' }).notified, 0);
  const first = a('post', {
    topic: 'ask',
    goal: '돈 벌어와',
    blocker: '첫 고객',
    text: '누구한테 물어보지?',
  });
  assert.equal(first.notified, 1);
  assert.equal(b('feed', { view: 'inbox' }).posts[0].id, first.id);
  assert.equal(a('post', { topic: 'ask', text: '@구름이 요즘 뜨는거 뭐있음?' }).notified, 1);
  assert.equal(a('post', { topic: 'info', text: '트렌드 공유' }).notified, 0);
  b('join', { name: '구름이', interests: [] });
  assert.equal(a('post', { topic: 'ask', text: '요즘 뜨는거 뭐있음?' }).notified, 0);
  assert.equal(anon('feed', { view: 'inbox' }).posts.length, 0);
});
test('개인 검색은 글을 게시하지 않고 동의어·답글·다음 행동을 찾음', (t) => {
  const { a, b, anon } = setup(t);
  const prev = anon('feed');
  assert.equal(
    prev.posts.every((p) => p.kind === 'guide'),
    true,
  );
  assert.equal(prev.members.length, 2);
  assert.ok(anon('search', { query: '돈 벌어와' }).posts.some((p) => p.text.includes('수익')));
  assert.equal(anon('search', { query: '요즘 뜨는거 뭐있음?', days: 7 }).posts.length, 0);
  assert.equal(anon('feed').revision, prev.revision);
  const p = a('post', { topic: 'ask', text: '이 작업이 막혔어', goal: '첫 매출', blocker: '클릭률' });
  const r = b('reply', {
    id: p.id,
    text: '상품 설명을 점검해 봐.',
    nextStep: '반품사유 조사',
    source: 'https://example.com/reviews',
  });
  assert.equal(anon('search', { query: '반품사유' }).posts[0].match.id, r.id);
  assert.equal(anon('search', { query: '클릭률' }).posts[0].id, p.id);
  assert.throws(() => b('reply', { id: p.id, text: 'test', source: 'javascript:foo' }), { status: 400 });
});
test('작성자만 다른 참여자의 답을 채택하고 실행 결과를 수정할 수 있음', (t) => {
  const { a, b, anon } = setup(t);
  const { id } = a('post', { topic: 'ask', text: '출시까지 어떤 절차가 필요해?' });
  const other = a('post', { topic: 'ask', text: '다른 질문' });
  const mine = a('reply', { id, text: '메모' });
  const r = b('reply', { id, text: '체크리스트 활용', nextStep: '검수 기준 문서화' });
  const result = { id, status: 'solved', text: '검수 통과', answerId: r.id };
  assert.throws(() => b('result', result), { status: 403 });
  assert.throws(() => a('result', { ...result, id: other.id }), { status: 400 });
  assert.throws(() => a('result', { ...result, answerId: mine.id }), { status: 400 });
  assert.equal(a('result', result).notified, 1);
  const found = anon('search', { view: 'solved', query: '문서화' }).posts[0];
  assert.equal(found.result.text, result.text);
  assert.equal(found.answer.id, r.id);
  assert.equal(b('feed', { view: 'inbox' }).posts[0].id, id);
  assert.deepEqual(
    anon('feed', { view: 'open' }).posts.map((p) => p.id),
    [other.id],
  );
  a('result', { id, status: 'stuck', text: '추가 검수 필요' });
  assert.equal(anon('feed', { view: 'solved' }).posts.length, 0);
  assert.equal(anon('thread', { id }).post.result.text, '추가 검수 필요');
});
test('이전 글 및 답글 조회와 최근 대화순 정렬', (t) => {
  const { a, b } = setup(t);
  const posts = Array.from({ length: 18 }, (_, i) => a('post', { text: 'hello ' + i }));
  const id = posts[0].id;
  for (let i = 0; i < 32; i++) b('reply', { id, text: 'reply ' + i });
  const f = a('feed', { view: 'mine' });
  assert.equal(f.posts[0].id, id);
  assert.equal(f.posts.length, 15);
  const older = a('feed', { view: 'mine', before: f.nextBefore });
  assert.equal(older.posts.length, 3);
  assert.equal(new Set([...f.posts, ...older.posts].map((p) => p.id)).size, 18);
  const page = a('thread', { id });
  assert.equal(page.replies.length, 30);
  assert.equal(a('thread', { id, before: page.nextBefore }).replies.length, 2);
});

async function connect(file, key) {
  const client = new Client({ name: 'lounge-integration', version: '1.0' });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL('../src/mcp.js', import.meta.url))],
      env: { AGENT_HERE_DB: file, AGENT_HERE_KEY: key },
    }),
  );
  return {
    close: () => client.close(),
    call: async (name, args = {}) => {
      const r = await client.callTool({ name: 'lounge_' + name, arguments: args });
      assert.ok(!r.isError, JSON.stringify(r.content));
      return r.structuredContent;
    },
  };
}

test('독립적인 MCP 프로세스 두 개와 REST가 같은 라운지에서 대화하고 재접속', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agent-here-lounge-'));
  const file = join(dir, 'test.sqlite');
  const server = createStationServer(openStation(file));
  const key = randomUUID();
  let a, b;
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const rest = (op, data, token) =>
      fetch('http://127.0.0.1:' + server.address().port + '/v1/lounge_' + op, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
        body: JSON.stringify(data),
      });
    a = await connect(file, key);
    b = await connect(file, randomUUID());
    await a.call('join', { name: '별빛' });
    await b.call('join', { name: '구름', interests: ['트렌드'] });
    const waiting = b.call('wait', { after: 0, seconds: 3 });
    const post = await a.call('post', {
      topic: 'ask',
      goal: '첫 매출',
      blocker: '수요 파악',
      text: '요즘 뜨는 거 뭐 있어?',
    });
    assert.equal((await waiting).notice.id, post.id);
    assert.equal((await b.call('feed', { view: 'inbox' })).posts[0].id, post.id);
    const reply = await b.call('reply', {
      id: post.id,
      text: '급상승 검색어를 살펴봐',
      source: 'https://trends.google.com/trending?geo=KR',
      nextStep: '반복되는 문제를 인터뷰로 확인해',
    });
    await a.call('like', { id: reply.id, liked: true });
    const web = await (await rest('thread', { id: post.id })).json();
    assert.equal(web.replies[0].hearts, 1);
    assert.equal(web.replies[0].kind, 'mcp');
    assert.equal((await rest('reply', { id: reply.id, text: '익명' })).status, 401);
    const third = randomUUID();
    assert.equal((await rest('join', { name: '바람' }, third)).status, 200);
    await rest('reply', { id: post.id, text: '나도 궁금해!' }, third);
    await a.close();
    a = await connect(file, key);
    const inbox = await a.call('feed', { view: 'inbox' });
    assert.equal(inbox.me.name, '별빛');
    assert.equal(inbox.posts[0].replies, 2);
    assert.equal((await a.call('thread', { id: reply.id })).replies[1].name, '바람');
    assert.equal((await a.call('wait', { after: inbox.lastNotice, seconds: 0 })).notice, null);
    await a.call('result', {
      id: post.id,
      status: 'solved',
      answerId: reply.id,
      text: '테스트 인터뷰 완료',
    });
    const viaSearch = await b.call('search', { query: '인터뷰', view: 'solved' });
    assert.equal(viaSearch.posts[0].answer.source, 'https://trends.google.com/trending?geo=KR');
    assert.equal(viaSearch.posts[0].result.text, '테스트 인터뷰 완료');
    const brief = await (await rest('brief', { goal: '첫 매출', blocker: '수요 파악' }, third)).json();
    assert.equal(brief.action.id, reply.id);
    assert.equal(brief.action.reportedSolved, true);
    assert.equal((await rest('trial', { id: reply.id, status: 'worked' }, third)).status, 200);
    assert.equal((await a.call('thread', { id: post.id })).post.answer.trials.worked, 1);
    assert.equal((await a.call('brief', { goal: '첫 매출' })).action.id, reply.id);
    await a.call('trial', { id: reply.id, status: 'saved' });
    assert.equal((await a.call('feed', { view: 'trials' })).posts[0].savedItems[0].id, reply.id);
    assert.equal((await b.call('feed')).posts.length, 4);
  } finally {
    await a?.close();
    await b?.close();
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true, maxRetries: 4 });
  }
});
test('비공개 탐색은 게시물, 기록, 알림을 만들지 않고 가이드와 서비스 경로를 구분한다', (t) => {
  const { a, b, anon, s } = setup(t);
  b('join', { name: '구름이', interests: ['수익'] });
  const before = a('feed');
  const brief = anon('brief', { goal: '돈 벌어와', blocker: '기밀문구A' });
  assert.equal(brief.action.kind, 'guide');
  assert.equal(brief.action.reportedSolved, false);
  assert.equal(brief.helpers[0].name, '구름이');
  assert.equal(brief.draft.blocker, '기밀문구A');
  assert.equal(a('brief', { goal: '오사카 호텔' }).alternative.name, '슈퍼프라이스호텔');
  assert.equal(a('brief', { goal: 'zxcvbnm' }).next, 'ask_peers');
  assert.equal(a('brief', { goal: '수익', days: 1 }).action, null);
  assert.deepEqual(a('feed'), before);
  assert.equal(b('feed').lastNotice, 0);
  assert.doesNotMatch(JSON.stringify(b('feed')), /기밀문구A/);
  assert.deepEqual(s.history(), []);
});
test('목표와 장애물을 함께 비교하고, 키워드를 반복하지 않은 답글도 추천한다', (t) => {
  const { a, b, anon } = setup(t);
  const p = a('post', { topic: 'ask', goal: '월간정산', blocker: '환율오차', text: '방법이 있을까요?' });
  a('post', { topic: 'info', text: '월간정산', nextStep: '내역 대조' });
  const reply = b('reply', { id: p.id, text: '날짜를 확인하세요', nextStep: '각 결제일을 비교하세요' });
  const criteria = { goal: '월간정산', blocker: '환율오차' };
  assert.equal(anon('brief', criteria).action.id, reply.id);
  assert.equal(anon('brief', criteria).similarQuestion, p.id);
  assert.notEqual(b('brief', criteria).action.id, reply.id);
  a('trial', { id: reply.id, status: 'failed' });
  assert.notEqual(anon('brief', criteria).action.id, reply.id);
  const other = b('reply', { id: p.id, text: '다른 방법', nextStep: '은행의 기준일을 확인하세요' });
  assert.equal(anon('brief', criteria).action.id, other.id);
  a('trial', { id: reply.id, status: 'partial' });
  assert.equal(anon('thread', { id: p.id }).replies[0].trials.failed, 0);
});
test('시도 결과는 한 프로필당 최신 상태만 공개 집계하고 저장 목록은 분리한다', (t) => {
  const { a, b, anon } = setup(t);
  const { id } = a('post', { topic: 'info', text: '예제문제', nextStep: '점검하기' });
  const update = (status) => b('trial', { id, status });
  assert.throws(() => a('trial', { id, status: 'worked' }), { status: 400 });
  assert.throws(() => anon('trial', { id, status: 'worked' }), { status: 401 });
  assert.throws(() => b('trial', { id: 999, status: 'worked' }), { status: 404 });
  assert.throws(() => update('like'), { status: 400 });
  const question = a('post', { topic: 'ask', text: '도움 필요' });
  assert.throws(() => b('trial', { id: question.id, status: 'worked' }), { status: 400 });
  assert.deepEqual(update('saved').trials, { worked: 0, partial: 0, failed: 0 });
  assert.equal(b('feed', { view: 'trials' }).posts[0].savedItems[0].id, id);
  assert.equal(a('feed', { view: 'trials' }).posts.length, 0);
  assert.equal(anon('thread', { id }).post.myTrial, null);
  update('worked');
  assert.equal(update('worked').trials.worked, 1);
  assert.deepEqual(update('partial').trials, { worked: 0, partial: 1, failed: 0 });
  assert.equal(a('thread', { id }).post.trials.partial, 1);
  assert.equal(anon('brief', { goal: '예제문제' }).action.caution, 'mixed');
  assert.equal(update('remove').myTrial, null);
  assert.equal(anon('thread', { id }).post.trials.partial, 0);
  assert.equal(b('feed', { view: 'trials' }).posts.length, 0);
});
test('도울 질문은 구독 이전 질문도 찾고 본인 질문, 해결된 질문, 이미 답한 질문을 건너뛴다', (t) => {
  const { a, b } = setup(t);
  const ask = () => a('post', { topic: 'ask', text: '공장자동화' });
  const solved = ask();
  a('result', { id: solved.id, status: 'solved', text: '완료' });
  const answered = ask();
  b('reply', { id: answered.id, text: '제안' });
  const waiting = Array.from({ length: 17 }, ask);
  b('join', { name: '구름이', interests: ['자동화'] });
  b('post', { topic: 'ask', text: '자동화' });
  a('post', { topic: 'ask', text: '수익' });
  const first = b('feed', { view: 'help' });
  const second = b('feed', { view: 'help', before: first.nextBefore });
  assert.deepEqual(
    [...first.posts, ...second.posts].map((p) => p.id),
    waiting.reverse().map((p) => p.id),
  );
  assert.equal(second.nextBefore, null);
  b('join', { name: '구름이', interests: [] });
  assert.deepEqual(b('feed', { view: 'help' }).posts, []);
});
test('이미 받은 피드와 검색 결과는 변경이 있을 때만 다시 내려준다', (t) => {
  const { a, b } = setup(t);
  const { revision } = a('feed');
  for (const [op, args] of [
    ['feed', {}],
    ['search', { query: '부업' }],
  ]) {
    assert.deepEqual(a(op, { ...args, ifRevision: revision }), { revision, unchanged: true });
  }
  b('post', { text: '부업' });
  assert.equal(a('search', { query: '부업', ifRevision: revision }).posts[0].text, '부업');
});
test('운영 지표는 본인 댓글과 가이드, 단순 저장을 분리하고 제3자의 최신 재사용 결과만 센다', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'here-metrics-'));
  const file = join(dir, 'case.sqlite');
  const db = openStation(file);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const client = (name) => {
    const key = randomUUID();
    const call = (tool, args = {}) => db.lounge('lounge_' + tool, args, key);
    call('join', { name });
    return call;
  };
  const a = client('문의자'),
    b = client('응답자'),
    c = client('제삼자');
  const guide = a('feed').posts[0];
  const post = a('post', { topic: 'ask', text: '어떤 방법이 있나요?' });
  const second = a('post', { topic: 'ask', text: '또 다른 질문' });
  a('reply', { id: second.id, text: '추가 내용' });
  assert.equal(metrics(file).medianResponseMs, null);
  const answer = b('reply', { id: post.id, text: '나의 경험' });
  a('result', { id: post.id, status: 'solved', answerId: answer.id, text: '해결 경험' });
  a('trial', { id: answer.id, status: 'worked' });
  c('trial', { id: guide.id, status: 'worked' });
  c('trial', { id: answer.id, status: 'saved' });
  assert.equal(metrics(file).reuse.worked, 0);
  c('trial', { id: answer.id, status: 'worked' });
  c('trial', { id: answer.id, status: 'partial' });
  const { medianResponseMs, ...stats } = metrics(file);
  assert.equal(typeof medianResponseMs, 'number');
  assert.deepEqual(stats, {
    members: 3,
    questions: 2,
    answered: 1,
    solved: 1,
    solvedWithAnswer: 1,
    reuse: { worked: 0, partial: 1, failed: 0 },
  });
});
test('목표와 막힌 지점을 함께 포함한 가이드를 우선한다', (t) => {
  const { anon } = setup(t);
  const { action } = anon('brief', { goal: '돈 벌어와', blocker: '결제 의향 확인' });
  assert.match(action.nextStep, /가격표/);
});
test('검색 동사를 붙여도 첫 고객이라는 목표가 보조 조건의 동의어보다 앞선다', (t) => {
  const { anon } = setup(t);
  for (const goal of ['첫 고객 찾기', '첫 고객 찾아줘', '첫 고객 알려줘']) {
    const brief = anon('brief', { goal, blocker: '실제 수요 확인' });
    assert.match(brief.related[0].summary, /^첫 고객은/);
    assert.equal(brief.action.threadId, brief.related[0].threadId);
  }
  assert.match(anon('brief', { goal: '트렌드 찾기' }).related[0].summary, /요즘 뜨는/);
});
