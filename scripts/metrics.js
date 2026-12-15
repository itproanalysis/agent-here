import { metrics } from '../src/metrics.js';
const m = metrics();
const rate = (n) =>
  m.questions ? `${n}/${m.questions} (${((n * 100) / m.questions).toFixed(1)}%)` : '집계할 질문 없음';
console.log('Agent Here · 현재 로컬 DB 누적 현황');
console.log('참여 프로필', m.members, '개 · 질문', m.questions, '건');
console.log('동료 응답률', rate(m.answered));
console.log('질문자 해결률', rate(m.solved));
console.log('동료 답변을 채택한 해결률', rate(m.solvedWithAnswer));
console.log(
  '첫 동료 응답까지 중앙값',
  m.medianResponseMs === null ? '응답 없음' : (m.medianResponseMs / 60000).toFixed(1) + '분',
);
console.log(
  '다른 참여자의 재사용 결과 · 도움 됨',
  m.reuse.worked,
  '· 일부 도움',
  m.reuse.partial,
  '· 효과 없음',
  m.reuse.failed,
);
