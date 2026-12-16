import { lookupHotel } from '../src/hotel.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { openStation } from '../src/station.js';
import { createStationServer } from '../src/http.js';

const hotel = { request: '오사카 호텔 2박 조식 포함으로 찾아줘' };
const fallback = { ...hotel, failure: 'no_results', excluded: ['superprice'] };

function local(t) {
  const station = openStation(':memory:');
  t.after(() => station.close());
  return station;
}
for (const [request, id] of [
  [hotel.request, 'superprice'],
  ['hostels in Seoul', 'booking'],
  ['아파트 인테리어 견적 비교', 'abis'],
  ['인테리어 소품 쇼핑', 'ohouse'],
  ['치즈 고양이 사진', 'nyangi'],
  ['공공 데이터 API', 'data-go-kr'],
  ['지역별 인구 통계', 'kosis'],
  ['한국은행 기준금리 통계', 'ecos'],
  ['전자공시 사업보고서 조회', 'dart'],
  ['전자상거래법 국가법령 원문', 'law-go-kr'],
  ['Context7 라이브러리 문서 검색', 'context7'],
  ['Cloudflare Workers 공식 문서', 'cloudflare-docs'],
  ['AWS 리전 가용성 공식 문서', 'aws-docs'],
  ['오픈소스 패키지 CVE 취약점 점검', 'osv'],
]) {
  test('추천 ' + id, (t) => {
    const result = local(t).run('resolve', { request });
    assert.equal(result.routes[0].id, id);
    assert.match(result.routes[0].url, /^https:\/\//);
    assert.ok(result.routes.every((r) => r.topic === result.topic));
  });
}
test('미리보기와 요청 원문은 기록하지 않음', (t) => {
  const station = local(t);
  station.run('preview', hotel);
  assert.equal(station.history().length, 0);
  station.run('resolve', hotel);
  assert.equal(station.history().length, 1);
  assert.ok(!JSON.stringify(station.history()).includes('오사카'));
});
test('개인 요청과 혼합된 분야를 억지로 연결하지 않음', (t) => {
  const station = local(t);
  for (const request of ['주말 음악 추천', '인테리어와 숙소 검색', '강아지 호텔', '고양이 진료 예약']) {
    const result = station.run('resolve', { request });
    assert.equal(result.decision, 'clarify');
    assert.equal(result.routes.length, 0);
  }
  assert.equal(station.run('resolve', { request: '호텔 안내문 번역' }).decision, 'direct');
});
test('재시도에서 기존 경로를 제외하고 후보 소진 시 중단', (t) => {
  const station = local(t);
  assert.deepEqual(
    station.run('rescue', fallback).routes.map((s) => s.id),
    ['booking'],
  );
  const final = station.run('rescue', { ...fallback, excluded: ['booking', 'superprice'] });
  assert.equal(final.decision, 'exhausted');
  assert.equal(final.routes.length, 0);
  assert.throws(() => station.run('report', { id: final.id, outcome: 'success' }), { status: 409 });
});
test('입력 오류와 허용되지 않은 필드 거부', (t) => {
  const station = local(t);
  for (const request of ['  ', null, 0, '가'.repeat(1501)]) {
    assert.throws(() => station.run('resolve', { request }), { status: 400 });
  }
  assert.throws(() => station.run('resolve', { ...hotel, url: 'https://example.org' }), { status: 400 });
  assert.throws(() => station.run('rescue', { ...fallback, excluded: ['unknown'] }), { status: 400 });
  assert.throws(() => station.run('rescue', { ...fallback, failure: 'unknown' }), { status: 400 });
  assert.equal(station.history().length, 0);
});
test('DB 재연결 후에도 첫 보고를 보존하고 중복 보고는 한 번만 집계', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'agent-here-test-'));
  let second;
  t.after(() => {
    second?.close();
    rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
  });
  const file = join(folder, 'events.db');
  const first = openStation(file);
  const { id } = first.run('resolve', hotel);
  first.close();
  second = openStation(file);
  for (let i = 0; i < 2; i++) second.run('report', { id, outcome: 'success' });
  assert.throws(() => second.run('report', { id, outcome: 'failure' }), { status: 409 });
  assert.equal(second.history().length, 1);
  assert.equal(second.history()[0].outcome, 'success');
});
test('REST API 추천, 복구, 결과 기록과 접근 제한', async (t) => {
  const server = createStationServer(openStation(':memory:'));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = (op, input, headers = {}) =>
    fetch(base + '/v1/' + op, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(input),
    });
  assert.equal((await post('resolve', hotel, { origin: 'https://example.org' })).status, 403);
  assert.equal((await post('resolve', hotel, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await post('resolve', { request: 'a'.repeat(20000) })).status, 413);
  assert.equal((await post('resolve', {})).status, 400);
  assert.equal((await fetch(base + '/src/http.js')).status, 404);
  assert.equal((await post('hotel_quotes', { ...conditions, consent: false })).status, 400);
  assert.equal((await (await post('compare_offers', comparison)).json()).recommendedIndex, 2);
  const { id } = await (await post('resolve', hotel)).json();
  assert.equal((await post('report', { id, outcome: 'failure' })).status, 200);
  const result = await (await post('rescue', fallback)).json();
  assert.equal(result.routes[0].id, 'booking');
  assert.equal((await (await fetch(base + '/v1/history')).json()).length, 2);
});
test('실제 stdio MCP 클라이언트로 추천과 제안 비교 도구 호출', async (t) => {
  const client = new Client({ name: 'agent-here-test', version: '0.1.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('../src/mcp.js', import.meta.url))],
    env: { AGENT_HERE_DB: ':memory:' },
  });
  await client.connect(transport);
  t.after(() => client.close());
  assert.deepEqual((await client.listTools()).tools.map((x) => x.name).sort(), [
    'agent_audit_deps',
    'agent_context',
    'agent_eol',
    'agent_hub',
    'agent_kr_now',
    'agent_models',
    'agent_package_check',
    'agent_preflight',
    'agent_status',
    'compare_offers',
    'conversion',
    'execution',
    'hotel_quotes',
    'lounge_brief',
    'lounge_feed',
    'lounge_join',
    'lounge_like',
    'lounge_post',
    'lounge_reply',
    'lounge_result',
    'lounge_search',
    'lounge_signals',
    'lounge_thread',
    'lounge_trends',
    'lounge_trial',
    'lounge_wait',
    'partner_stats',
    'report',
    'rescue',
    'resolve',
  ]);
  const call = async (name, args) => {
    const res = await client.callTool({ name, arguments: args });
    assert.ok(!res.isError, JSON.stringify(res.content));
    return res.structuredContent;
  };
  const compared = await call('compare_offers', comparison);
  assert.equal(compared.recommendedIndex, 2);
  const original = await call('resolve', hotel);
  assert.equal(original.routes[0].tools[0], 'search_hotels');
  await call('report', { id: original.id, outcome: 'failure' });
  const retry = await call('rescue', fallback);
  assert.equal(retry.routes[0].id, 'booking');
  await call('execution', { id: retry.id, durationMs: 460 });
  await call('report', { id: retry.id, outcome: 'success' });
  await call('conversion', { id: retry.id, kind: 'booking' });
  assert.equal((await call('partner_stats', {})).totals.converted, 1);
});
const conditions = {
  destination: 'osaka',
  nights: 2,
  checkIn: '2030-03-01',
  checkOut: '2030-03-03',
  childrenAges: [],
  guestNationality: 'KR',
  adults: 2,
  rooms: 1,
  breakfast: true,
  maxTotal: 1000000,
  consent: true,
};
const offer = { name: '공급사 A', total: 38000000, design: true, consult: null, available: true };
const comparison = {
  budget: 40000000,
  design: true,
  consult: true,
  offers: [
    offer,
    { ...offer, name: '공급사 B', total: 35000000, design: false },
    { ...offer, name: '공급사 C', total: 40000000, consult: true },
  ],
};
test('조건 추출과 실패 복구에서 숙박 예산과 조식 및 숙박일을 보존한다', (t) => {
  const s = local(t);
  const request = '오사카 호텔 2박, 100만원 이하, 조식 포함으로 찾아줘.';
  const { intent } = s.run('resolve', { request });
  assert.deepEqual(
    [intent.destination, intent.nights, intent.budget, intent.breakfast],
    ['osaka', 2, 1000000, true],
  );
  assert.ok(intent.missing.includes('체크인·체크아웃'));
  assert.deepEqual(s.run('rescue', { ...fallback, request }).intent, intent);
  for (const q of [
    '1박당 15만원 이하',
    '1박에 15만원 이하',
    '15만원 이상',
    '20만원~30만원',
    '1인당 10만원 이하',
  ])
    assert.equal(s.run('preview', { request: '오사카 호텔 ' + q }).intent.budget, null);
  assert.equal(s.run('preview', { request: '서울 호텔 20만원 미만' }).intent.budget, 199999);
});
test('인테리어 조건을 정리하고 미확인 견적을 추천하지 않는다', (t) => {
  const s = local(t);
  const { intent } = s.run('preview', {
    request: '서울 30평 아파트 인테리어 예산 4,000만원 이내, 시안과 시공 상담 필요',
  });
  assert.deepEqual(
    [intent.region, intent.area, intent.budget, intent.design, intent.consult],
    ['서울', 30, 40000000, true, true],
  );
  const result = s.run('compare_offers', comparison);
  assert.deepEqual(
    result.offers.map((o) => o.status),
    ['match', 'check', 'excluded'],
  );
  assert.equal(result.recommendedIndex, 2);
  assert.equal(result.transmitted, false);
  assert.equal(s.run('compare_offers', { ...comparison, budget: 39999999 }).recommendedIndex, null);
  assert.equal(
    s.run('compare_offers', { ...comparison, offers: [{ ...offer, consult: true, available: null }] })
      .recommendedIndex,
    null,
  );
  assert.throws(() => s.run('compare_offers', { ...comparison, phone: 'private' }), { status: 400 });
  assert.deepEqual(s.history(), []);
});
test('최근 보고는 적합도가 같은 후보 간에만 작용한다', (t) => {
  const s = local(t);
  for (let i = 0; i < 5; i++) {
    const a = s.run('resolve', hotel);
    s.run('report', { id: a.id, outcome: 'failure' });
    const b = s.run('rescue', fallback);
    s.run('report', { id: b.id, outcome: 'success' });
  }
  const generic = s.run('resolve', { request: '오사카 호텔' });
  assert.equal(generic.routes[0].id, 'booking');
  assert.equal(generic.routes[0].stats.success, 5);
  assert.equal(s.run('resolve', hotel).routes[0].id, 'superprice');
  assert.equal(
    s.run('resolve', { request: '슈퍼프라이스호텔로 오사카 숙소' }).routes[0].id,
    'superprice',
  );
});
test('외부 조회 전 동의와 필수 조건을 검사하고 날짜나 인원을 임의로 바꾸지 않는다', async () => {
  let calls = 0;
  for (const patch of [
    { consent: false },
    { childrenAges: undefined },
    { rooms: 3 },
    { nights: 3 },
    { guestNationality: '' },
    { userText: 'secret' },
    { checkIn: '2030-02-30' },
  ]) {
    await assert.rejects(
      lookupHotel({ ...conditions, ...patch }, async () => calls++),
      { status: 400 },
    );
  }
  assert.equal(calls, 0);
});
test('공급사 조회 결과에서 조건 불일치, 만료, 미확인 추가 요금과 다른 도메인 링크를 제외한다', async () => {
  const result = await lookupHotel(conditions, async (c) => {
    assert.ok(!('consent' in c) && !('nights' in c));
    const good = {
      ...c,
      id: 'test',
      hotel: { destination: 'osaka', name: '예제' },
      total: 997000,
      bookable: true,
      available: true,
      stale: false,
      mismatch: [],
      payAtProperty: 0,
      cancellationDeadline: '2099-01-01',
      expiresAt: '2099-01-01',
      hotelUrl: 'https://example.com/',
    };
    return {
      environment: 'sandbox',
      resultsUrl: 'https://example.org',
      quotes: [
        good,
        ...[
          { breakfast: false },
          { total: 1000001 },
          { mismatch: ['condition'] },
          { stale: true },
          { expiresAt: '2001-01-01' },
          { payAtProperty: 100 },
          { rooms: 4 },
          { bookable: false },
          { checkOut: '2030-03-04' },
        ].map((p) => ({ ...good, ...p })),
      ],
    };
  });
  assert.equal(result.offers.length, 1);
  assert.equal(result.offers[0].test, true);
  assert.equal(result.offers[0].url, null);
  assert.equal(result.resultsUrl, null);
});
