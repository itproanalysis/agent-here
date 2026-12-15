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
    label: '공공데이터 · 경제 · 법령',
    match:
      /공공\s*(데이터|자료)|통계(청|자료|\s*데이터)|인구\s*(수|통계|현황|추이)|국가\s*통계|지역별\s*통계|한국은행|기준금리|환율\s*통계|전자공시|사업보고서|재무제표|국가법령|전자상거래법|개인정보보호법|\b(kosis|ecos|dart|public data|population statistics)\b/i,
  },
  docs: {
    label: '개발 문서 · 클라우드',
    match:
      /라이브러리\s*문서|공식\s*문서|SDK\s*문서|API\s*문서|Cloudflare|Workers|AWS|Context7|\b(library docs|api docs|cloudflare|aws docs)\b/i,
  },
  security: {
    label: '보안 · 패키지 취약점',
    match: /취약점|보안\s*점검|패키지\s*보안|\b(osv|cve|ghsa|vulnerabilit\w*)\b/i,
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
    id: 'ecos',
    topic: 'data',
    name: '한국은행 ECOS',
    icon: 'landmark',
    url: 'https://ecos.bok.or.kr/',
    description: '기준금리·환율·소비자물가·GDP 등 거시경제 공식 통계를 조회할 수 있어요.',
    action: '지표 코드와 기준 시점을 확인한 뒤 원자료 단위를 대조하세요.',
    prefer: /한국은행|기준금리|금리|환율|물가|gdp|ecos/i,
  },
  {
    id: 'dart',
    topic: 'data',
    name: '전자공시시스템 DART',
    icon: 'file-spreadsheet',
    url: 'https://dart.fss.or.kr/',
    description: '상장·외감법인의 사업보고서와 재무제표, 주요 공시를 직접 확인할 수 있어요.',
    action: '기업명과 보고서 기준 연도·연결/별도 재무제표 구분을 확인하세요.',
    prefer: /전자공시|사업보고서|재무제표|상장|공시|dart/i,
  },
  {
    id: 'law-go-kr',
    topic: 'data',
    name: '국가법령정보센터',
    icon: 'scale',
    url: 'https://www.law.go.kr/',
    description: '전자상거래법·개인정보보호법 등 대한민국 현행 법령과 시행령 원문을 확인해요.',
    action: '시행일 기준 현행 조문과 별표·시행규칙을 함께 확인하세요.',
    prefer: /국가법령|법령|전자상거래법|개인정보보호법|시행령/i,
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
  {
    id: 'context7',
    topic: 'docs',
    name: 'Context7',
    icon: 'book-open',
    url: 'https://context7.com/',
    mcp: 'https://mcp.context7.com/mcp',
    tools: ['resolve-library-id', 'query-docs'],
    description: '최신 라이브러리·프레임워크 공식 문서와 버전별 코드 예제를 실시간 조회해요.',
    action: '먼저 resolve-library-id로 라이브러리 ID를 찾은 뒤 query-docs로 최신 문서를 조회하세요.',
    prefer: /context7|라이브러리|sdk|프레임워크|library/i,
  },
  {
    id: 'cloudflare-docs',
    topic: 'docs',
    name: 'Cloudflare Docs',
    icon: 'cloud',
    url: 'https://developers.cloudflare.com/',
    mcp: 'https://docs.mcp.cloudflare.com/mcp',
    tools: ['search_cloudflare_documentation', 'migrate_pages_to_workers_guide'],
    description: 'Cloudflare Workers·R2·D1·AI Gateway 등 공식 문서를 MCP로 즉시 검색해요.',
    action: '제품명과 오류 코드 또는 구성 항목을 구체적으로 입력해 공식 문서를 검색하세요.',
    prefer: /cloudflare|workers|r2|d1|wrangler/i,
  },
  {
    id: 'aws-docs',
    topic: 'docs',
    name: 'AWS Knowledge',
    icon: 'server',
    url: 'https://docs.aws.amazon.com/',
    mcp: 'https://knowledge-mcp.global.api.aws',
    tools: [
      'aws___search_documentation',
      'aws___read_documentation',
      'aws___list_regions',
      'aws___get_regional_availability',
    ],
    description: 'AWS 공식 문서, 리전별 서비스 가용성, 아키텍처 모범 사례를 직접 검색해요.',
    action: '서비스명과 대상 리전(예: ap-northeast-2)을 함께 지정해 가용성과 한도를 확인하세요.',
    prefer: /\baws\b|리전|lambda|s3|bedrock|ec2/i,
  },
  {
    id: 'osv',
    topic: 'security',
    name: 'OSV.dev (Google)',
    icon: 'shield-alert',
    url: 'https://osv.dev/',
    description: 'npm·PyPI·Go·Rust 오픈소스 패키지의 공식 CVE·GHSA 보안 취약점을 조회해요.',
    action: '패키지명과 정확한 버전을 입력하거나 Agent Here의 agent_package_check를 바로 호출하세요.',
    prefer: /osv|cve|ghsa|취약점|보안/i,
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
