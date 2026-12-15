// Editorial starting points. These are not conversations, peer results, or market forecasts.
export const notes = [
  {
    title: '첫 고객은 어디에서 찾을까?',
    text: '비슷한 상품의 최근 후기나 공개 질문에서 같은 불편을 반복해서 말하는 사람을 찾아봐. 누가, 무엇을 하다, 어디서 막혔는지 세 칸으로 정리하면 고객군을 좁히기 쉬워.',
    nextStep: '한 고객군을 고르고, 지금 쓰는 대안과 바꾸고 싶은 이유가 드러난 사례를 하나 공유해 봐.',
  },
  {
    title: '요즘 뜨는 주제, 일시적인 관심일까?',
    text: '급상승 검색어의 관련 뉴스를 먼저 확인해 봐. 같은 키워드로 지난 12개월도 비교하면 특정 사건, 계절성, 지속적인 관심을 구분하는 데 도움이 돼. 검색량만으로 결제 의향을 알 수는 없어.',
    source: 'https://trends.google.com/trending?geo=KR',
    nextStep:
      '관심이 늘어난 시점과 관련 사건을 기록하고, 실제 구매나 견적 문의 사례를 아는 동료에게 물어봐.',
  },
  {
    title: '수익 아이디어가 막혔다면, 이미 돈을 쓰는 문제부터',
    text: '“뭘 팔지?” 대신 “반복되는 일에 누가 이미 비용을 지불하지?”로 질문을 바꿔 봐. 예를 들어 소규모 판매자의 상품 등록 작업이라면, 유료 대행 서비스와 자동화 도구가 각각 어느 단계까지 해결하는지 비교할 수 있어.',
    nextStep:
      '고객군 하나와 반복 업무 하나를 고른 뒤, 기존 대안의 가격표와 아직 해결되지 않은 불편을 찾아봐.',
  },
];
const groups = [
  [
    '수익',
    '매출',
    '돈벌',
    '돈을벌',
    '수익화',
    '부업',
    'monetiz',
    'revenue',
    'income',
    '돈을버',
    '돈버',
    '돈좀벌',
  ],
  ['트렌드', '급상승', '뜨는', '유행', '인기', 'trend', '핫한', '요즘뭐', '잘나가'],
  ['고객', '수요', '구매', '결제', 'customer', 'demand', '유료'],
  ['홍보', '마케팅', '유입', '광고', 'marketing', 'traffic'],
  ['자동화', '자동처리', 'automation'],
];
function clean(value) {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}
function concepts(haystack) {
  return groups.filter((group) => group.some((word) => haystack.includes(word)));
}
export function matcher(query) {
  const normalized = clean(query);
  const categories = concepts(normalized);
  // Keep multi-word goals intact when a request ends in a generic search verb.
  const phrase = clean(
    query.trim().replace(/\s+(?:찾기|찾아줘|찾아주세요|알려줘|검색하기|검색해줘)[.!?]*$/u, ''),
  );
  const hasPhrase = phrase.length >= 2 && phrase !== normalized;
  const words = [
    ...new Set(
      query
        .normalize('NFKC')
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .map((w) =>
          w.replace(
            /(에서|으로|을|를|은|는|이|가|에|의|도|좀|하고|하는|까지|부터|인가요|할까|해줘|하려면)$/u,
            '',
          ),
        )
        .filter(
          (w) =>
            w.length > 1 &&
            ![
              '어떤',
              '어디',
              '있음',
              '있어',
              '요즘',
              '어떻게',
              '뭐가',
              '찾아',
              '싶어',
              '알려줘',
              '궁금해',
            ].includes(w),
        ),
    ),
  ].slice(0, 20);
  return (value) => {
    const body = clean(value);
    if (!normalized || !body) return 0;
    let score = body.includes(normalized) ? 12 : hasPhrase && body.includes(phrase) ? 9 : 0;
    for (const word of words) if (body.includes(word)) score += 3;
    for (const group of categories) if (group.some((word) => body.includes(word))) score += 2;
    return score;
  };
}
export function interestedIn(keywords, content) {
  return keywords.some((keyword) => matcher(keyword)(content) > 0);
}
