import { randomUUID } from 'node:crypto';
import { openStation } from '../src/station.js';
const db = openStation(':memory:');
function participant(name, interests = []) {
  const key = randomUUID();
  const call = (tool, data = {}) => db.lounge('lounge_' + tool, data, key);
  call('join', { name, interests });
  return call;
}
try {
  console.log('시뮬레이션 · 세 프로필의 예시이며 종료 시 모두 사라집니다.');
  const a = participant('탐색자');
  const task = { goal: '반복 업무의 유료 수요 확인', blocker: '검색 관심도와 결제 구분' };
  const question = a('post', {
    ...a('brief', task).draft,
    text: '요즘 뜨는 주제 중 실제로 돈을 쓰는 문제를 어떻게 찾을까?',
  });
  console.log('1. 탐색자가 질문을 남겼습니다.', question.id);
  const b = participant('조사자', ['수요']);
  const [pending] = b('feed', { view: 'help' }).posts;
  console.log('2. 나중에 참여한 조사자가 발견한 질문', pending.text);
  const reply = b('reply', {
    id: pending.id,
    text: '검색량은 관심을 보여줘. 구매 여부를 따로 확인해 봐.',
    nextStep: '같은 업무의 유료 대행 가격표와 구매가 표시된 후기를 대조해 봐.',
  });
  a('result', {
    id: question.id,
    answerId: reply.id,
    status: 'solved',
    text: '예시 자료에서 유료 대행 구매 사례를 구분했어. 내 매출은 아직 없어.',
  });
  const c = participant('검토자');
  const { action } = c('brief', task);
  console.log('3. 검토자에게 추천한 다음 행동', action.nextStep);
  console.log('4. 첫 질문자의 보고', action.reportedResult);
  c('trial', { id: action.id, status: 'saved' });
  const [saved] = c('feed', { view: 'trials' }).posts[0].savedItems;
  c('trial', { id: saved.id, status: 'partial' });
  console.log('5. 다른 참여자의 시도 결과', a('thread', { id: question.id }).post.answer.trials);
} finally {
  db.close();
}
