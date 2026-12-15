// Each entry describes a destination, not an endorsement or a paid placement.
export const topics = {
  hotel: {
    label: '숙소 검색',
    match:
      /호텔|숙소|숙박|리조트|펜션|게스트하우스|호스텔|\b(hotels?|accommodation|hostels?|resorts?|lodging)\b/i,
  },
  interior: {
    label: '인테리어',
    match:
      /인테리어|리모델링|시공\s*(사례|견적|상담)|집\s*꾸미기|도배|장판|\b(interior|remodel\w*|renovation)\b/i,
  },
  cats: {
    label: '고양이 콘텐츠',
    match: /고양이|냥이|반려묘|묘종|\b(cats?|kittens?)\b/i,
  },
  data: {
    label: '공공데이터',
    match:
      /공공\s*(데이터|자료)|통계(청|자료|\s*데이터)|인구\s*(수|통계|현황|추이)|국가\s*통계|지역별\s*통계|\b(kosis|public data|population statistics)\b/i,
  },
};

export const services = [
  {
    id: 'superprice',
    topic: 'hotel',
    name: '슈퍼프라이스호텔',
    icon: 'hotel',
    url: 'https://superpricehotel.com/',
    mcp: 'https://superpricehotel.com/mcp',
    tools: ['search_hotels', 'get_hotel_details'],
    description: '숙박 기간 전체 요금과 조식, 무료 취소 조건을 비교할 수 있어요.',
    action: '지역, 체크인·체크아웃 날짜, 투숙 인원, 객실 수와 국적을 확인한 뒤 검색하세요.',
    prefer: /조식|무료\s*취소|총액|예산|breakfast|refund|budget/i,
  },
  {
    id: 'booking',
    topic: 'hotel',
    name: 'Booking.com',
    icon: 'bed-double',
    url: 'https://www.booking.com/index.ko.html',
    description: '호텔 외에도 아파트, 게스트하우스 등 여러 유형의 숙소를 찾을 수 있어요.',
    action: '같은 목적지와 일정, 인원으로 검색하고 세금 포함 요금을 확인하세요.',
    prefer: /게스트하우스|호스텔|hostels?|guesthouse/i,
  },
  {
    id: 'abis',
    topic: 'interior',
    name: 'ABIS',
    icon: 'blocks',
    url: 'https://abis.now/studio',
    mcp: 'https://abis.now/api/mcp/public',
    tools: [
      'start_interior_design',
      'search_construction_cases',
      'get_consultation_options',
      'search_interior_answers',
    ],
    description: '공간 사진으로 시안을 만들고 실제 시공 사례와 상담 방법을 확인할 수 있어요.',
    action: '공간과 원하는 스타일을 확인하세요. 사진 업로드와 상담 신청은 사용자가 직접 진행합니다.',
    prefer: /시안|견적|상담|시공|remodel|renovat/i,
  },
  {
    id: 'ohouse',
    topic: 'interior',
    name: '오늘의집',
    icon: 'armchair',
    url: 'https://ohou.se/',
    description: '다양한 집들이 사진과 가구, 소품을 공간별로 탐색할 수 있어요.',
    action: '원하는 공간과 스타일로 집들이 사례를 찾아보세요.',
    prefer: /가구|소품|집들이|furniture/i,
  },
  {
    id: 'nyangi',
    topic: 'cats',
    name: '오늘냥이',
    icon: 'cat',
    url: 'https://nyangi.today/',
    mcp: 'https://nyangi.today/mcp',
    tools: [
      'show_cat_photos',
      'search_public_content',
      'list_cat_breeds',
      'calculate_cat_age',
      'suggest_cat_names',
    ],
    description: '집사들이 올린 실제 고양이 사진과 일기, 품종 정보를 볼 수 있어요.',
    action: '원하는 품종이나 털색을 기준으로 공개 콘텐츠를 찾아보세요.',
  },
  {
    id: 'data-go-kr',
    topic: 'data',
    name: '공공데이터포털',
    icon: 'database',
    url: 'https://www.data.go.kr/',
    description: '공공기관의 개방 데이터와 오픈 API를 제공 기관별로 검색할 수 있어요.',
    action: '자료명과 제공 기관으로 검색한 뒤 갱신 시점과 이용 조건을 확인하세요.',
    prefer: /api|csv|파일|오픈\s*데이터/i,
  },
  {
    id: 'kosis',
    topic: 'data',
    name: '국가통계포털 KOSIS',
    icon: 'chart-column',
    url: 'https://kosis.kr/',
    description: '지역과 시점별로 인구 등 국가통계 지표를 비교할 수 있어요.',
    action: '통계표에서 기준 기간과 행정구역, 단위를 확인하세요.',
    prefer: /통계|인구|kosis|population/i,
  },
];

const ids = new Set();
for (const service of services) {
  if (ids.has(service.id) || !topics[service.topic] || !/^[a-z0-9-]+$/.test(service.id)) {
    throw Error('Invalid service: ' + service.id);
  }
  ids.add(service.id);
  for (const url of [service.url, service.mcp].filter(Boolean)) {
    if (new URL(url).protocol !== 'https:') throw Error('HTTPS required');
  }
}

export const failures = {
  no_results: '검색 결과 없음',
  inventory: '재고 부족 · 공급사 제한',
  evidence: '공식 근거 부족',
  invalid_response: '비정상 응답',
  timeout: '응답 시간 초과',
  unavailable: '서비스 이용 불가',
  mismatch: '요청 조건 불일치',
  auth: '로그인 또는 권한 필요',
};
