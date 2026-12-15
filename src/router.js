import { parseIntent, compareSchema } from './intent.js';
import { z } from 'zod';
import { topics, services, failures } from './catalog.js';

const request = z.string().trim().min(1).max(1500);
const excluded = z.array(z.union([z.enum(services.map((s) => s.id)), z.uuid()])).max(100);
const execution = {
  id: z.uuid(),
  durationMs: z.int().min(0).max(86400000).optional(),
  costKrw: z.int().min(0).max(1e9).optional(),
};
export const schemas = {
  compare_offers: compareSchema,
  resolve: z.strictObject({ request }),
  rescue: z.strictObject({
    request,
    failure: z.enum(Object.keys(failures)).optional(),
    httpStatus: z.int().min(400).max(599).optional(),
    priorStatus: z.enum(['unknown', 'not_completed', 'completed']).optional(),
    excluded: excluded.describe(
      'Registered service IDs already attempted. Use [] for external failures.',
    ),
  }),
  execution: z.strictObject(execution),
  report: z.strictObject({ ...execution, outcome: z.enum(['success', 'failure']) }),
  conversion: z.strictObject({
    id: z.uuid(),
    kind: z.enum(['booking', 'purchase', 'consultation']),
    amountKrw: z.int().min(1).max(1e12).optional(),
  }),
  partner_stats: z.strictObject({
    days: z.int().min(0).max(365).optional(),
    service: z.string().min(1).max(60).optional(),
  }),
};

function prepare({ prefer, ...service }, query) {
  if (service.id === 'abis' && /견적|일정|체크리스트|상담|consult/i.test(query)) {
    return {
      ...service,
      url: 'https://abis.now/planner',
      tools: ['get_consultation_options'],
      description: '리모델링 일정과 견적 비교 항목을 정리하고 상담 방법을 확인할 수 있어요.',
      action: '공사 범위와 희망 시기를 정리하고 견적서에 빠진 항목을 확인하세요.',
    };
  }
  if (service.id === 'nyangi' && /나이|이름|품종|묘종|breed|age|name/i.test(query)) {
    const tool = /나이|\bage\b/i.test(query)
      ? 'calculate_cat_age'
      : /이름|name/i.test(query)
        ? 'suggest_cat_names'
        : 'list_cat_breeds';
    return { ...service, tools: [tool], action: '해당 도구의 필수 입력값을 확인한 뒤 조회하세요.' };
  }
  return service;
}

export function inferFailure(status) {
  if ([401, 403].includes(status)) return 'auth';
  if ([408, 504].includes(status)) return 'timeout';
  if (status === 404) return 'no_results';
  if (status === 429 || status >= 500) return 'unavailable';
  return 'invalid_response';
}
export function route(
  mode,
  { request, excluded = [], failure, priorStatus },
  history = {},
  registry = services,
  memory = {},
) {
  const query = request.normalize('NFKC');
  const base = {
    mode,
    excluded: [...new Set(excluded)],
    failure: failure ?? null,
    routes: [],
    topic: null,
  };
  if (mode === 'rescue') {
    const last = registry.find((s) => s.id === excluded.at(-1));
    if (failure === 'auth')
      return {
        ...base,
        decision: 'handoff',
        handoff: last ? { name: last.name, url: last.url } : null,
        message: '인증이나 사용자 승인이 필요합니다. 기존 서비스에서 권한을 확인한 뒤 다시 진행하세요.',
      };
    if (['timeout', 'invalid_response'].includes(failure) && priorStatus !== 'not_completed') {
      if (priorStatus === 'completed')
        return {
          ...base,
          decision: 'completed',
          message: '기존 요청이 이미 처리됐습니다. 중복 실행을 멈추고 원래 결과를 확인하세요.',
        };
      return {
        ...base,
        decision: 'verify',
        message:
          '중복 처리를 피하기 위해 기존 서비스에서 요청 상태를 확인하세요. 처리되지 않았을 때만 대체 경로를 찾습니다.',
      };
    }
  }
  const direct = /번역|요약|교정|맞춤법|문장.*다듬|translate|summari[sz]e|proofread/i.test(query);
  if (direct)
    return { ...base, decision: 'direct', message: '제공된 텍스트로 에이전트가 직접 처리할 수 있어요.' };
  const matches = Object.keys(topics).filter((key) => topics[key].match.test(query));
  if (matches.length !== 1) {
    return {
      ...base,
      decision: 'clarify',
      message: matches.length
        ? '여러 분야가 섞여 있어요. 먼저 해결할 요청 하나를 입력해 주세요.'
        : '연결할 분야를 찾지 못했어요. 숙소, 인테리어, 고양이 콘텐츠, 공공데이터·경제·법령, 개발 문서·클라우드, 보안 취약점 중 필요한 작업을 구체적으로 적어 주세요.',
    };
  }
  const topic = matches[0];
  if (failure === 'evidence' && topic !== 'data')
    return {
      ...base,
      topic,
      decision: 'exhausted',
      message: '이 요청에 맞는 공식 근거를 확인할 수 없습니다. 원자료나 담당 기관을 먼저 확인하세요.',
    };
  if (
    (topic === 'cats' &&
      !/사진|일기|품종|묘종|나이|이름|콘텐츠|보여|보고\s*싶|photo|diar|breed|\bage\b|name|picture/i.test(
        query,
      )) ||
    (topic === 'hotel' && /반려|애견|강아지|펫\s*호텔/.test(query) && !/동반/.test(query))
  ) {
    return {
      ...base,
      topic,
      decision: 'clarify',
      message: '해당 요청에 맞는 서비스가 아직 없어요. 필요한 작업을 다시 확인해 주세요.',
    };
  }
  base.intent = parseIntent(topic, query);
  const providers = registry.filter(
    (s) =>
      s.active !== false &&
      s.topic === topic &&
      !excluded.includes(s.id) &&
      (!(failure === 'evidence') || !s.custom),
  );
  const learned = providers.length > 1 && providers.every((s) => history[s.id]?.count >= 5);
  const routes = providers
    .map((s) => {
      const explicit = query.toLowerCase().includes(s.name.toLowerCase());
      const match = s.prefer?.test(query);
      const stats = history[s.id] ?? { count: 0, success: 0 };
      const recovery = memory[s.id] ?? null;
      const reliable = recovery?.count >= 3;
      const rank =
        Number(explicit) * 4 +
        Number(!!match) * 2 +
        (reliable ? (recovery.success + 1) / (recovery.count + 2) - 0.5 : 0) +
        (learned ? (0.25 * (stats.success + 1)) / (stats.count + 2) : 0);
      const reason = explicit
        ? '요청에 명시된 서비스'
        : match
          ? '요청 조건과 일치하는 기능'
          : reliable
            ? '같은 실패 유형과 이전 경로의 복구 결과 반영'
            : learned
              ? '동일 분야의 최근 결과 보고 반영'
              : '해당 분야의 등록 서비스';
      return { ...prepare(s, query), rank, reason, stats, recovery };
    })
    .sort((a, b) => b.rank - a.rank);
  if (!routes.length) {
    return {
      ...base,
      topic,
      decision: 'exhausted',
      message: '등록된 경로를 모두 시도했어요. 조건 변경이 가능한지 사용자에게 먼저 확인하세요.',
    };
  }
  const advice = {
    inventory:
      '동일한 날짜와 가격 조건으로 다른 공급사의 재고를 확인하세요. 재고는 조회 전까지 미확인입니다.',
    evidence: '공식 제공 기관과 원자료의 기준일, 조사 범위, 단위를 대조하세요.',
    invalid_response: '기존 요청의 미처리를 확인했습니다. 다른 도구에서 결과 형식과 조건을 검증하세요.',
    no_results: '다른 공급처에서 동일한 조건으로 다시 찾으세요.',
    timeout: '기존 요청의 미처리를 확인했습니다. 같은 조건으로 대체 경로를 이용하세요.',
    unavailable: '이용할 수 없는 경로를 제외했습니다. 대체 서비스의 제공 범위를 확인하세요.',
    mismatch: '필수 조건을 유지하고 대체 결과가 조건을 충족하는지 확인하세요.',
    auth: '권한이 필요한 작업은 멈추고 공개 범위에서만 검색하세요.',
  };
  return {
    ...base,
    topic,
    routes,
    decision: 'route',
    message: failure ? advice[failure] : routes[0].description,
  };
}
