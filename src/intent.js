import { z } from 'zod';

export const cities = {
  osaka: '오사카',
  tokyo: '도쿄',
  fukuoka: '후쿠오카',
  kyoto: '교토',
  sapporo: '삿포로',
  okinawa: '오키나와',
  nagoya: '나고야',
  seoul: '서울',
  jeju: '제주',
  busan: '부산',
  bangkok: '방콕',
  phuket: '푸켓',
  chiangmai: '치앙마이',
  danang: '다낭',
  nhatrang: '나트랑',
  phuquoc: '푸꾸옥',
  hanoi: '하노이',
  hochiminh: '호치민',
  singapore: '싱가포르',
  kotakinabalu: '코타키나발루',
  bali: '발리',
  cebu: '세부',
  boracay: '보라카이',
  guam: '괌',
  saipan: '사이판',
  taipei: '타이베이',
  kaohsiung: '가오슝',
  hongkong: '홍콩',
  shanghai: '상하이',
  paris: '파리',
  london: '런던',
  newyork: '뉴욕',
  honolulu: '호놀룰루',
};
function ceiling(q) {
  const amounts = [
    ...q.matchAll(
      /(\d[\d,]*(?:\.\d+)?)\s*(억|천만|백만|만|천)?\s*원\s*(이내|이하|까지|미만|이상|초과|대)?/g,
    ),
  ];
  if (
    amounts.length !== 1 ||
    /1박\s*(?:당|에|기준)|박당|하루|객실당|인당|평당|1인당|[0-9]\s*억\s*\d|[~～]/.test(q)
  )
    return null;
  const [, num, unit, bound] = amounts[0];
  if (['이상', '초과', '대'].includes(bound) || (!bound && !/예산|최대|한도|상한/.test(q))) return null;
  const amount =
    Math.round(
      Number(num.replaceAll(',', '')) * ({ 억: 1e8, 천만: 1e7, 백만: 1e6, 만: 1e4, 천: 1e3 }[unit] ?? 1),
    ) - (bound === '미만' ? 1 : 0);
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
}
export function parseIntent(topic, q) {
  const missing = [],
    conditions = [];
  if (!['hotel', 'interior'].includes(topic)) return null;
  const budget = ceiling(q);
  if (budget) conditions.push('총액 ' + budget.toLocaleString('ko-KR') + '원 이하');
  if (topic === 'interior') {
    const region =
      q.match(
        /서울|경기|인천|강원|대전|대구|부산|광주|울산|세종|제주|충남|충북|전남|전북|경남|경북/,
      )?.[0] ?? null;
    const area = Number(q.match(/(\d+(?:\.\d+)?)\s*평(?!당)/)?.[1]) || null;
    const design = /시안|디자인/.test(q) && !/시안\s*(제외|불필요|없이)/.test(q);
    const consult = /상담/.test(q) && !/상담\s*(제외|불필요|없이)/.test(q);
    if (region) conditions.push(region);
    else missing.push('시공 지역');
    if (area) conditions.push(area + '평');
    else missing.push('면적');
    if (!budget) missing.push('총예산');
    if (design) conditions.push('시안');
    if (consult) conditions.push('시공 상담');
    return { budget, region, area, design, consult, conditions, missing };
  }
  const matches = Object.entries(cities).filter(
    ([key, city]) => q.includes(city) || new RegExp('\\b' + key + '\\b', 'i').test(q),
  );
  const destination = matches.length === 1 ? matches[0][0] : null;
  const stays = [...q.matchAll(/(\d+)\s*박(?!\s*(?:당|에|기준))/g)];
  const nights = stays.length === 1 ? Number(stays[0][1]) || null : null;
  const breakfast =
    /조식|breakfast/i.test(q) &&
    !/조식\s*(?:은\s*)?(?:불필요|제외|없이|상관없)|without breakfast/i.test(q);
  const dates = q.match(/(?<!\d)\d{4}-\d{2}-\d{2}(?!\d)/g) ?? [];
  const adults = Number(q.match(/성인\s*(\d+)/)?.[1]) || null;
  const rooms = Number(q.match(/(?:객실|방)\s*(\d+)|\d+(?=\s*객실)/)?.[0].replace(/\D/g, '')) || null;
  if (destination) conditions.push(cities[destination]);
  else missing.push('목적지');
  if (nights) conditions.push(nights + '박');
  if (breakfast) conditions.push('조식 포함');
  if (/무료\s*취소/.test(q)) conditions.push('무료 취소');
  if (dates.length === 2) conditions.push(dates.join(' ~ '));
  else missing.push('체크인·체크아웃');
  if (adults) conditions.push('성인 ' + adults + '명');
  else missing.push('성인 수');
  if (rooms) conditions.push('객실 ' + rooms + '개');
  else missing.push('객실 수');
  missing.push('아동 여부·나이', '투숙객 국적');
  return {
    budget,
    destination,
    nights,
    breakfast,
    adults,
    rooms,
    checkIn: dates[0] ?? null,
    checkOut: dates[1] ?? null,
    conditions,
    missing,
  };
}
const price = z.int().positive().max(1e12);
const flag = z.boolean().nullable();
export const compareSchema = z.strictObject({
  budget: price,
  design: z.boolean(),
  consult: z.boolean(),
  offers: z
    .array(
      z.strictObject({
        name: z.string().trim().min(1).max(60),
        total: price,
        design: flag,
        consult: flag,
        available: flag.describe('Supplier confirmed region, area, scope and timing. Null if unknown.'),
      }),
    )
    .min(1)
    .max(12),
});
export function compareOffers({ budget, design, consult, offers }) {
  const rows = offers.map((offer, index) => {
    const unmet = [],
      unknown = [];
    if (offer.total > budget) unmet.push('예산 초과');
    for (const [key, label, needed] of [
      ['design', '시안', design],
      ['consult', '시공 상담', consult],
      ['available', '지역·면적·일정', true],
    ]) {
      if (!needed) continue;
      if (offer[key] === null) unknown.push(label);
      if (offer[key] === false) unmet.push(label);
    }
    const status = unmet.length ? 'excluded' : unknown.length ? 'check' : 'match';
    return { ...offer, index, unmet, unknown, status, remaining: budget - offer.total };
  });
  const order = { match: 0, check: 1, excluded: 2 };
  rows.sort((a, b) => order[a.status] - order[b.status] || a.total - b.total);
  return {
    offers: rows,
    recommendedIndex: rows.find((o) => o.status === 'match')?.index ?? null,
    requiresApproval: true,
    transmitted: false,
  };
}
