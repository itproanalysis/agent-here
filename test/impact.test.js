import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { openStation } from '../src/station.js';
import { createStationServer } from '../src/http.js';
import { createAgentHere } from '../src/client.js';
const hotel = { request: '오사카 2박 조식 포함 호텔 100만원 이내' };
const fallback = { ...hotel, excluded: ['superprice'] };
function setup(t) {
  const s = openStation(':memory:');
  t.after(() => s.close());
  return s;
}
test('권한과 불명확한 처리 상태에서는 대체 호출을 보류하고 HTTP 오류도 분류한다', (t) => {
  const s = setup(t);
  for (const [input, decision] of [
    [{ httpStatus: 403, failure: 'inventory' }, 'handoff'],
    [{ failure: 'auth' }, 'handoff'],
    [{ httpStatus: 504 }, 'verify'],
    [{ failure: 'invalid_response' }, 'verify'],
    [{ failure: 'timeout', priorStatus: 'completed' }, 'completed'],
  ]) {
    const result = s.run('rescue', { ...fallback, ...input });
    assert.equal(result.decision, decision);
    assert.equal(result.routes.length, 0);
    if (decision === 'handoff') assert.equal(result.handoff.name, '슈퍼프라이스호텔');
  }
  assert.equal(s.run('partner_stats', {}).rows.length, 0);
  assert.equal(
    s.run('rescue', { ...fallback, httpStatus: 504, priorStatus: 'not_completed' }).routes[0].id,
    'booking',
  );
  assert.throws(() => s.run('rescue', fallback), { status: 400 });
});
test('근거 부족은 공식 데이터 서비스로만 연결하고 적합한 출처가 없으면 멈춘다', (t) => {
  const s = setup(t);
  const params = { failure: 'evidence', excluded: [] };
  const a = s.run('rescue', { ...params, request: '서울 인구 통계' });
  assert.equal(a.routes[0].id, 'kosis');
  assert.equal(s.run('rescue', { ...params, ...hotel }).decision, 'exhausted');
});
test('추천과 실행, 결과 및 전환 보고를 구분하고 중복과 상충을 처리한다', (t) => {
  const s = setup(t);
  s.run('preview', hotel);
  const { id } = s.run('resolve', hotel);
  const totals = () => s.run('partner_stats', { days: 7 }).totals;
  assert.equal(totals().matched, 1);
  assert.equal(totals().executed, 0);
  assert.throws(() => s.run('conversion', { id, kind: 'booking' }), { status: 409 });
  const m = { id, durationMs: 345, costKrw: 0 };
  for (let i = 0; i < 2; i++) s.run('execution', m);
  assert.equal(totals().reported, 0);
  assert.equal(totals().executed, 1);
  assert.throws(() => s.run('report', { id, durationMs: 500, outcome: 'success' }), { status: 409 });
  assert.equal(totals().solved, 0);
  s.run('report', { id, outcome: 'success' });
  assert.equal(totals().converted, 0);
  for (let i = 0; i < 2; i++) s.run('conversion', { id, kind: 'booking', amountKrw: 630000 });
  assert.equal(totals().converted, 1);
  assert.equal(totals().volumeKrw, 630000);
  assert.equal(totals().totalMs, 345);
  assert.equal(totals().costs, 1);
  assert.throws(() => s.run('conversion', { id, kind: 'purchase' }), { status: 409 });
  assert.equal(s.run('partner_stats', { service: 'booking' }).rows.length, 0);
  assert.doesNotMatch(JSON.stringify(s.run('partner_stats', {})), /오사카/);
});
test('같은 실패 원인과 이전 경로의 보고만 다음 추천에 반영한다', (t) => {
  const s = setup(t);
  const input = { request: '숙소', excluded: [], failure: 'inventory' };
  for (let i = 0; i < 3; i++) {
    const route = s.run('rescue', input);
    assert.equal(route.routes[0].id, 'superprice');
    s.run('report', { id: route.id, outcome: 'failure', costKrw: 25 });
  }
  assert.equal(s.run('rescue', input).routes[0].id, 'booking');
  assert.equal(s.run('rescue', { ...input, failure: 'no_results' }).routes[0].id, 'superprice');
  assert.equal(s.run('rescue', { ...input, ...hotel }).routes[0].id, 'superprice');
  assert.equal(s.run('rescue', { ...input, excluded: ['booking'] }).routes[0].recovery, null);
  assert.equal(s.run('partner_stats', {}).recoveries[0].reports, 3);
});
test('로컬 파트너는 등록 분야로만 추천하고 중지된 서비스와 임의의 스크립트를 배제한다', (t) => {
  const s = setup(t);
  const p = { name: '테스트숙소', topic: 'hotel', url: 'https://example.org/hotel' };
  const added = s.register(p);
  assert.throws(() => s.register(p), { status: 409 });
  for (const changes of [
    { name: '<tag>' },
    { url: 'http://example.org' },
    { url: 'https://a:b@example.org' },
    { url: 'https://example.org?token=x' },
  ])
    assert.throws(() => s.register({ ...p, ...changes }), { status: 400 });
  assert.equal(s.run('preview', { request: p.name }).routes[0].id, added.id);
  assert.equal(
    s.run('preview', { request: '서울 인테리어' }).routes.some((s) => s.id === added.id),
    false,
  );
  s.register({ id: added.id, active: false });
  assert.equal(
    s.run('preview', { request: p.name }).routes.some((s) => s.id === added.id),
    false,
  );
});
test('로컬 SDK가 이전 공급사를 제외하고 REST 전환과 복구 성과를 집계한다', async (t) => {
  const server = createStationServer(openStation(':memory:'));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const client = createAgentHere(server.address().port),
    task = client.task(hotel.request);
  const a = await task.start();
  await client.report(a.id, 'failure');
  const held = await task.recover({ httpStatus: 504 });
  assert.equal(held.decision, 'verify');
  const b = await task.recover({ httpStatus: 504, priorStatus: 'not_completed' });
  assert.equal(b.routes[0].id, 'booking');
  await client.execution(b.id);
  await client.report(b.id, 'success');
  await client.conversion(b.id, 'booking');
  const { totals } = await client.stats({});
  assert.equal(totals.matched, 2);
  assert.equal(totals.recovered, 1);
  assert.equal(totals.bookings, 1);
  assert.equal((await task.recover({ failure: 'inventory' })).decision, 'exhausted');
});
test('같은 모델과 요청별 전후 비교에서 중복과 근거 없는 전환을 차단한다', async () => {
  const { evaluate } = await import('../src/evaluate.js');
  const pair = {
    caseId: 'pilot',
    model: 'test',
    baseline: { success: false, recovery: 'failed', converted: false, durationMs: 900, costKrw: 20 },
    station: { success: true, recovery: 'recovered', converted: false, durationMs: 750, costKrw: 17 },
  };
  const [row] = evaluate([pair]);
  assert.equal(row.delta.success, 1);
  assert.equal(row.delta.durationMs, -150);
  assert.equal(row.delta.costKrw, -3);
  assert.equal(evaluate([pair, { ...pair, model: 'separate' }]).length, 2);
  assert.throws(() => evaluate([pair, pair]));
  assert.throws(() => evaluate([{ ...pair, baseline: { ...pair.baseline, converted: true } }]));
});
