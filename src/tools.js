import { z } from 'zod';
import { StationError } from './errors.js';
import { readBoundedJson, stripUnsafeUnicode } from './security.js';

const STATUS_PROVIDERS = [
  {
    id: 'openai',
    name: 'OpenAI',
    api: 'https://status.openai.com/api/v2/status.json',
    url: 'https://status.openai.com/',
    fallbackHint: '장애 시 Claude·Gemini 모델로 폴백하거나 지수 백오프를 적용하세요.',
  },
  {
    id: 'claude',
    name: 'Anthropic Claude',
    api: 'https://status.claude.com/api/v2/status.json',
    url: 'https://status.claude.com/',
    fallbackHint: '장애 시 OpenAI·Gemini 모델로 폴백하거나 비동기 배치로 전환하세요.',
  },
  {
    id: 'github',
    name: 'GitHub',
    api: 'https://www.githubstatus.com/api/v2/status.json',
    url: 'https://www.githubstatus.com/',
    fallbackHint: 'Actions·API 장애 시 로컬 테스트 후 재시도하고 중복 배포를 보류하세요.',
  },
  {
    id: 'cloudflare',
    name: 'Cloudflare',
    api: 'https://www.cloudflarestatus.com/api/v2/status.json',
    url: 'https://www.cloudflarestatus.com/',
    fallbackHint: '엣지·DNS 장애 시 원본 오리진 상태를 먼저 확인하고 캐시 초기화를 미루세요.',
  },
  {
    id: 'vercel',
    name: 'Vercel',
    api: 'https://www.vercel-status.com/api/v2/status.json',
    url: 'https://www.vercel-status.com/',
    fallbackHint: '배포 파이프라인 장애 시 프리뷰 빌드로 확인하고 프로덕션 승격을 보류하세요.',
  },
  {
    id: 'supabase',
    name: 'Supabase',
    api: 'https://status.supabase.com/api/v2/status.json',
    url: 'https://status.supabase.com/',
    fallbackHint: 'DB·Auth 장애 시 재시도 전 기존 요청 처리 완료 여부(verify)를 먼저 확인하세요.',
  },
  {
    id: 'npm',
    name: 'npm Registry',
    api: 'https://status.npmjs.org/api/v2/status.json',
    url: 'https://status.npmjs.org/',
    fallbackHint: '레지스트리 장애 시 로컬 캐시(npm ci --offline) 또는 락파일 상태를 확인하세요.',
  },
];

export const statusProviderIds = STATUS_PROVIDERS.map((p) => p.id);
const CURRENCIES = ['KRW', 'USD', 'JPY', 'EUR', 'CNY', 'GBP'];
const TOP_MODEL_PREFIXES = [
  'openai/',
  'anthropic/',
  'google/',
  'deepseek/',
  'meta-llama/',
  'qwen/',
  'x-ai/',
];

export const toolSchemas = {
  agent_status: z.strictObject({
    provider: z.enum(statusProviderIds).optional(),
  }),
  agent_package_check: z.strictObject({
    ecosystem: z.enum(['npm', 'pypi']).default('npm'),
    name: z.string().trim().min(1).max(120),
    version: z.string().trim().min(1).max(40).optional(),
  }),
  agent_models: z.strictObject({
    q: z.string().trim().min(1).max(80).optional(),
    provider: z.string().trim().min(1).max(40).optional(),
    maxInputPerM: z.number().min(0).max(500).optional(),
    freeOnly: z.boolean().optional(),
    limit: z.int().min(1).max(25).default(10),
  }),
  agent_kr_now: z.strictObject({
    amount: z.number().positive().max(1e12).optional(),
    from: z.enum(CURRENCIES).optional(),
    to: z.enum(CURRENCIES).optional(),
    addBusinessDays: z.int().min(1).max(60).optional(),
  }),
};

function safeHttps(raw) {
  try {
    const u = new URL(String(raw ?? '').trim());
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    return u.href;
  } catch {
    return null;
  }
}

function normalizeRepo(raw) {
  const value = typeof raw === 'string' ? raw : raw?.url;
  if (!value) return null;
  const cleaned = String(value)
    .replace(/^git\+/, '')
    .replace(/^git:\/\//, 'https://')
    .replace(/^ssh:\/\/git@github\.com\//, 'https://github.com/')
    .replace(/\.git$/, '');
  return safeHttps(cleaned);
}

function kstParts(ms) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const map = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  const date = `${map.year}-${map.month}-${map.day}`;
  const time = `${map.hour}:${map.minute}:${map.second}`;
  const weekdayIndex = new Date(`${date}T12:00:00+09:00`).getUTCDay();
  const weekdayKo = ['일', '월', '화', '수', '목', '금', '토'][weekdayIndex];
  return {
    year: Number(map.year),
    date,
    time,
    iso: `${date}T${time}+09:00`,
    weekdayIndex,
    weekdayKo,
  };
}

function addCalendarDays(dateStr, delta) {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return {
    date: d.toISOString().slice(0, 10),
    weekdayIndex: d.getUTCDay(),
  };
}

function parseOsvVulns(data) {
  const list = Array.isArray(data?.vulns) ? data.vulns : [];
  return list.slice(0, 8).map((v) => {
    let fixedIn = null;
    for (const aff of v.affected ?? []) {
      for (const range of aff.ranges ?? []) {
        for (const ev of range.events ?? []) {
          if (ev.fixed) {
            fixedIn = String(ev.fixed).slice(0, 40);
            break;
          }
        }
        if (fixedIn) break;
      }
      if (fixedIn) break;
    }
    return {
      id: stripUnsafeUnicode(v.id ?? '').slice(0, 40),
      summary: stripUnsafeUnicode(v.summary || v.details || 'Known security advisory')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 160),
      fixedIn: fixedIn ? stripUnsafeUnicode(fixedIn).slice(0, 40) : null,
      url: v.id
        ? 'https://osv.dev/vulnerability/' + encodeURIComponent(String(v.id))
        : 'https://osv.dev/',
    };
  });
}

function round(n, digits = 2) {
  const factor = 10 ** digits;
  return Math.round(n * factor) / factor;
}

export function createLiveTools(fetcher = fetch, clock = Date.now) {
  let statusCache = null;
  let statusInFlight = null;
  let fxCache = null;
  let fxInFlight = null;
  let modelsCache = null;
  let modelsInFlight = null;
  const holidayCache = new Map();
  const pkgCache = new Map();
  const pkgInFlight = new Map();

  async function fetchJson(url, init = {}, timeoutMs = 5500, maxBytes = 1024 * 1024) {
    const res = await fetcher(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Agent-Here/1.4 (https://agent-here-494756259429.asia-northeast3.run.app)',
        ...(init.headers ?? {}),
      },
      ...init,
    });
    if (!res.ok) throw Object.assign(Error('HTTP ' + res.status), { httpStatus: res.status });
    return readBoundedJson(res, maxBytes);
  }

  async function fetchAllStatuses() {
    const now = clock();
    if (statusCache && now - statusCache.checked < 120000) return statusCache;
    if (statusInFlight) return statusInFlight;
    statusInFlight = Promise.all(
      STATUS_PROVIDERS.map(async (p) => {
        try {
          const data = await fetchJson(p.api, {}, 4500, 131072);
          const indicator = stripUnsafeUnicode(data?.status?.indicator ?? 'unknown').slice(0, 32);
          const description = stripUnsafeUnicode(data?.status?.description ?? 'Unknown').slice(0, 140);
          const operational = indicator === 'none';
          return {
            id: p.id,
            name: p.name,
            indicator,
            description,
            operational,
            updatedAt: data?.page?.updated_at ?? null,
            url: p.url,
            fallbackHint: p.fallbackHint,
            checked: clock(),
            fetchStatus: 'ok',
          };
        } catch {
          const prev = statusCache?.providers?.find((x) => x.id === p.id);
          if (prev && clock() - prev.checked < 1800000) {
            return { ...prev, fetchStatus: 'cached' };
          }
          return {
            id: p.id,
            name: p.name,
            indicator: 'unknown',
            description: '상태 피드 일시 지연',
            operational: null,
            updatedAt: null,
            url: p.url,
            fallbackHint: p.fallbackHint,
            checked: clock(),
            fetchStatus: 'unavailable',
          };
        }
      }),
    )
      .then((providers) => {
        statusCache = { checked: clock(), providers };
        return statusCache;
      })
      .finally(() => {
        statusInFlight = null;
      });
    return statusInFlight;
  }

  async function getInfraStatus(rawInput = {}) {
    const parsed = toolSchemas.agent_status.safeParse(rawInput ?? {});
    if (!parsed.success) throw new StationError(400, '조회할 provider 값을 확인해 주세요.');
    const { provider } = parsed.data;
    const all = await fetchAllStatuses();
    const providers = provider ? all.providers.filter((p) => p.id === provider) : all.providers;
    const degraded = providers.filter((p) => p.operational === false);
    const unavailable = providers.filter((p) => p.operational === null);
    return {
      notice:
        'Official vendor Statuspage v2 feeds (cached 2 min). Confirm active incidents before retrying failing APIs.',
      checked: all.checked,
      allOperational: degraded.length === 0 && unavailable.length === 0,
      degradedCount: degraded.length,
      providers,
    };
  }

  async function checkPackage(rawInput = {}) {
    const parsed = toolSchemas.agent_package_check.safeParse(rawInput ?? {});
    if (!parsed.success) throw new StationError(400, 'ecosystem(npm|pypi)과 패키지명을 확인해 주세요.');
    const { ecosystem, name, version } = parsed.data;
    const npmOk = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i.test(name);
    const pypiOk = /^[a-z0-9][a-z0-9._-]*$/i.test(name);
    if (name.includes('..') || (ecosystem === 'npm' ? !npmOk : !pypiOk))
      throw new StationError(400, '유효한 패키지명이 아닙니다.');
    if (version && !/^[a-z0-9.+~_-]+$/i.test(version))
      throw new StationError(400, '유효한 버전 형식이 아닙니다.');

    const cacheKey = `${ecosystem}:${name.toLowerCase()}:${version ?? ''}`;
    const cached = pkgCache.get(cacheKey);
    if (cached && clock() - cached.checked < 600000) return cached;
    const active = pkgInFlight.get(cacheKey);
    if (active) return active;

    const work = (async () => {
      let latestVersion = null;
      let deprecated = null;
      let license = null;
      let summary = '';
      let homepage = null;
      let repository = null;
      let weeklyDownloads = null;
      let registryUrl = '';

      try {
        if (ecosystem === 'npm') {
          const encoded = name.split('/').map(encodeURIComponent).join('/');
          registryUrl = 'https://www.npmjs.com/package/' + name;
          const [meta, dl] = await Promise.all([
            fetchJson('https://registry.npmjs.org/' + encoded + '/latest', {}, 5500, 524288),
            fetchJson(
              'https://api.npmjs.org/downloads/point/last-week/' + encoded,
              {},
              4000,
              65536,
            ).catch(() => null),
          ]);
          latestVersion = stripUnsafeUnicode(meta.version ?? '').slice(0, 40) || null;
          deprecated = meta.deprecated ? stripUnsafeUnicode(meta.deprecated).slice(0, 180) : null;
          license =
            typeof meta.license === 'string'
              ? stripUnsafeUnicode(meta.license).slice(0, 40)
              : stripUnsafeUnicode(meta.license?.type ?? '').slice(0, 40) || null;
          summary = stripUnsafeUnicode(meta.description ?? '').slice(0, 200);
          homepage = safeHttps(meta.homepage);
          repository = normalizeRepo(meta.repository);
          weeklyDownloads = Number.isFinite(dl?.downloads) ? dl.downloads : null;
        } else {
          const encoded = encodeURIComponent(name);
          registryUrl = 'https://pypi.org/project/' + encoded + '/';
          const meta = await fetchJson('https://pypi.org/pypi/' + encoded + '/json', {}, 5500, 3145728);
          const info = meta.info ?? {};
          latestVersion = stripUnsafeUnicode(info.version ?? '').slice(0, 40) || null;
          const classifiers = Array.isArray(info.classifiers) ? info.classifiers : [];
          deprecated = classifiers.some((c) => /inactive|deprecated/i.test(c))
            ? 'Marked inactive/deprecated in PyPI classifiers'
            : null;
          license =
            stripUnsafeUnicode(info.license_expression || info.license || '')
              .split('\n')[0]
              .trim()
              .slice(0, 40) || null;
          summary = stripUnsafeUnicode(info.summary ?? '').slice(0, 200);
          homepage = safeHttps(info.home_page || info.project_urls?.Homepage || info.project_urls?.Home);
          repository = normalizeRepo(
            info.project_urls?.Source || info.project_urls?.Repository || info.project_urls?.GitHub,
          );
        }
      } catch (e) {
        if (e.httpStatus === 404)
          throw new StationError(404, `${ecosystem} 레지스트리에서 '${name}' 패키지를 찾지 못했습니다.`);
        if (e.code === 'UPSTREAM_TOO_LARGE')
          throw new StationError(502, `${ecosystem} 패키지 메타데이터 크기가 허용 한도를 초과했습니다.`);
        throw new StationError(502, `${ecosystem} 레지스트리 조회가 일시적으로 지연되고 있습니다.`);
      }

      const checkedVersion = version || latestVersion;
      let security = { status: 'unavailable', vulnerabilityCount: null, vulnerabilities: [] };
      if (checkedVersion) {
        try {
          const osv = await fetchJson(
            'https://api.osv.dev/v1/query',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                package: { name, ecosystem: ecosystem === 'npm' ? 'npm' : 'PyPI' },
                version: checkedVersion,
              }),
            },
            5500,
            1048576,
          );
          const vulnerabilities = parseOsvVulns(osv);
          security = {
            status: vulnerabilities.length ? 'vulnerable' : 'clean',
            vulnerabilityCount: Array.isArray(osv?.vulns) ? osv.vulns.length : 0,
            vulnerabilities,
          };
        } catch {
          // Keep unavailable fallback
        }
      }

      const advice = deprecated
        ? `주의: deprecated 표시가 있습니다 (${deprecated}). 공식 대체 패키지를 확인하세요.`
        : security.status === 'vulnerable'
          ? `경고: ${checkedVersion} 버전에서 OSV 보안 취약점 ${security.vulnerabilityCount}건이 발견되었습니다. 패치 버전 또는 최신(${latestVersion}) 업그레이드를 권장합니다.`
          : version && latestVersion && version !== latestVersion
            ? `${checkedVersion} 기준 OSV 취약점은 없으나, 최신 버전은 ${latestVersion}입니다.`
            : `확인 완료: 최신 버전은 ${latestVersion}이며 OSV에 보고된 취약점이 없습니다.`;

      const result = {
        notice:
          'Live metadata from official package registry + Google OSV vulnerability DB. Verify license and transitive dependencies before installing.',
        checked: clock(),
        ecosystem,
        name,
        latestVersion,
        checkedVersion,
        deprecated,
        license,
        summary,
        weeklyDownloads,
        registryUrl,
        homepage,
        repository,
        security,
        advice,
      };

      if (pkgCache.size >= 200) pkgCache.delete(pkgCache.keys().next().value);
      pkgCache.set(cacheKey, result);
      return result;
    })();

    pkgInFlight.set(cacheKey, work);
    try {
      return await work;
    } finally {
      pkgInFlight.delete(cacheKey);
    }
  }

  async function fetchFxRates() {
    const now = clock();
    if (fxCache && now - fxCache.checked < 1800000) return fxCache;
    if (fxInFlight) return fxInFlight;
    fxInFlight = fetchJson(
      'https://api.frankfurter.dev/v1/latest?base=USD&symbols=KRW,JPY,EUR,CNY,GBP',
      {},
      5500,
      65536,
    )
      .then((data) => {
        if (!data?.rates?.KRW) throw Error('Invalid FX payload');
        fxCache = {
          checked: clock(),
          status: 'ok',
          date: String(data.date ?? ''),
          source: 'https://www.frankfurter.app/',
          usdRates: { USD: 1, ...data.rates },
        };
        return fxCache;
      })
      .catch(() => {
        if (fxCache && clock() - fxCache.checked < 86400000) return { ...fxCache, status: 'cached' };
        return {
          checked: clock(),
          status: 'unavailable',
          date: null,
          source: 'https://www.frankfurter.app/',
          usdRates: null,
        };
      })
      .finally(() => {
        fxInFlight = null;
      });
    return fxInFlight;
  }

  async function fetchHolidays(year) {
    const cached = holidayCache.get(year);
    if (cached && clock() - cached.checked < 86400000) return cached.items;
    try {
      const list = await fetchJson(
        `https://date.nager.at/api/v3/PublicHolidays/${year}/KR`,
        {},
        5000,
        131072,
      );
      const items = (Array.isArray(list) ? list : [])
        .filter((h) => typeof h?.date === 'string')
        .map((h) => ({
          date: stripUnsafeUnicode(h.date).slice(0, 16),
          name: stripUnsafeUnicode(h.localName || h.name || '').slice(0, 60),
          englishName: stripUnsafeUnicode(h.name || '').slice(0, 60),
        }));
      if (holidayCache.size >= 10) holidayCache.delete(holidayCache.keys().next().value);
      holidayCache.set(year, { checked: clock(), items });
      return items;
    } catch {
      return cached?.items ?? [];
    }
  }

  async function fetchAllModels() {
    const now = clock();
    if (modelsCache && now - modelsCache.checked < 1800000) return modelsCache;
    if (modelsInFlight) return modelsInFlight;
    modelsInFlight = fetchJson('https://openrouter.ai/api/v1/models', {}, 6500, 3145728)
      .then((payload) => {
        const rows = (Array.isArray(payload?.data) ? payload.data : [])
          .map((m) => {
            const prompt = Number(m?.pricing?.prompt);
            const completion = Number(m?.pricing?.completion);
            if (
              !m?.id ||
              !Number.isFinite(prompt) ||
              !Number.isFinite(completion) ||
              prompt < 0 ||
              completion < 0
            )
              return null;
            const id = stripUnsafeUnicode(m.id).slice(0, 120);
            return {
              id,
              provider: id.split('/')[0] || '',
              name: stripUnsafeUnicode(m.name || id).slice(0, 90),
              contextLength: Number(m.context_length) || null,
              inputPer1MUsd: round(prompt * 1e6, 4),
              outputPer1MUsd: round(completion * 1e6, 4),
              free: prompt === 0 && completion === 0,
              created: Number(m.created) || 0,
            };
          })
          .filter(Boolean);
        modelsCache = { checked: clock(), status: 'ok', rows };
        return modelsCache;
      })
      .catch(() => {
        if (modelsCache && clock() - modelsCache.checked < 86400000)
          return { ...modelsCache, status: 'cached' };
        return { checked: clock(), status: 'unavailable', rows: [] };
      })
      .finally(() => {
        modelsInFlight = null;
      });
    return modelsInFlight;
  }

  async function getModelPricing(rawInput = {}) {
    const parsed = toolSchemas.agent_models.safeParse(rawInput ?? {});
    if (!parsed.success) throw new StationError(400, '모델 검색 조건을 확인해 주세요.');
    const { q, provider, maxInputPerM, freeOnly, limit } = parsed.data;
    const [catalog, fx] = await Promise.all([fetchAllModels(), fetchFxRates()]);
    const usdToKrw = fx.usdRates?.KRW ?? null;
    const qLower = q?.toLowerCase();
    const provLower = provider?.toLowerCase();

    let rows = catalog.rows;
    if (provLower) rows = rows.filter((m) => m.provider.toLowerCase().includes(provLower));
    if (freeOnly) rows = rows.filter((m) => m.free);
    if (maxInputPerM !== undefined) rows = rows.filter((m) => m.inputPer1MUsd <= maxInputPerM);
    if (qLower) {
      rows = rows
        .map((m) => {
          const hay = (m.id + ' ' + m.name).toLowerCase();
          if (!hay.includes(qLower)) return null;
          const exact = m.id.toLowerCase().includes(qLower) ? 2 : 1;
          const major = TOP_MODEL_PREFIXES.some((p) => m.id.startsWith(p)) ? 1 : 0;
          return { m, rank: exact * 10 + major };
        })
        .filter(Boolean)
        .sort((a, b) => b.rank - a.rank || b.m.created - a.m.created)
        .map((x) => x.m);
    } else {
      const major = rows.filter((m) => TOP_MODEL_PREFIXES.some((p) => m.id.startsWith(p)));
      rows = (major.length ? major : rows).slice().sort((a, b) => b.created - a.created);
    }

    const models = rows.slice(0, limit).map((m) => ({
      id: m.id,
      provider: m.provider,
      name: m.name,
      contextLength: m.contextLength,
      inputPer1MUsd: m.inputPer1MUsd,
      outputPer1MUsd: m.outputPer1MUsd,
      inputPer1MKrw: usdToKrw ? Math.round(m.inputPer1MUsd * usdToKrw) : null,
      outputPer1MKrw: usdToKrw ? Math.round(m.outputPer1MUsd * usdToKrw) : null,
      free: m.free,
    }));

    return {
      notice:
        'Live LLM catalog & per-1M-token API pricing from OpenRouter public index + ECB FX. Verify direct vendor pricing and batch/cache discounts before billing decisions.',
      status: catalog.status,
      checked: catalog.checked,
      source: 'https://openrouter.ai/models',
      fxDate: fx.date,
      usdToKrw: usdToKrw ? round(usdToKrw, 2) : null,
      totalCatalogModels: catalog.rows.length,
      matchedCount: rows.length,
      models,
    };
  }

  async function getKoreaMarketNow(rawInput = {}) {
    const parsed = toolSchemas.agent_kr_now.safeParse(rawInput ?? {});
    if (!parsed.success) throw new StationError(400, '환율 또는 영업일 계산 인자를 확인해 주세요.');
    const { amount, from, to, addBusinessDays } = parsed.data;
    const now = clock();
    const kst = kstParts(now);

    const [fx, thisYearHols, nextYearHols] = await Promise.all([
      fetchFxRates(),
      fetchHolidays(kst.year),
      fetchHolidays(kst.year + 1),
    ]);
    const allHolidays = [...thisYearHols, ...nextYearHols];
    const holidayMap = new Map(allHolidays.map((h) => [h.date, h.name]));
    const isBiz = (dateStr, weekdayIdx) =>
      weekdayIdx !== 0 && weekdayIdx !== 6 && !holidayMap.has(dateStr);

    const todayHoliday = holidayMap.get(kst.date) ?? null;
    const isBusinessDay = isBiz(kst.date, kst.weekdayIndex);

    let nextBusinessDay = kst.date;
    for (let i = 1; i <= 15; i++) {
      const next = addCalendarDays(kst.date, i);
      if (isBiz(next.date, next.weekdayIndex)) {
        nextBusinessDay = next.date;
        break;
      }
    }

    let afterBusinessDays = null;
    if (addBusinessDays) {
      let remaining = addBusinessDays;
      let offset = 0;
      while (remaining > 0 && offset < 120) {
        offset++;
        const next = addCalendarDays(kst.date, offset);
        if (isBiz(next.date, next.weekdayIndex)) remaining--;
        if (remaining === 0) afterBusinessDays = next.date;
      }
    }

    const upcomingHolidays = allHolidays.filter((h) => h.date >= kst.date).slice(0, 5);

    let krwRates = null;
    let conversion = null;
    if (fx.usdRates) {
      const krw = fx.usdRates.KRW;
      krwRates = {
        USD: round(krw, 2),
        JPY100: round((krw / fx.usdRates.JPY) * 100, 2),
        EUR: round(krw / fx.usdRates.EUR, 2),
        CNY: round(krw / fx.usdRates.CNY, 2),
        GBP: round(krw / fx.usdRates.GBP, 2),
      };
      if (amount !== undefined && from && to) {
        const inUsd = amount / fx.usdRates[from];
        const converted = inUsd * fx.usdRates[to];
        conversion = {
          amount,
          from,
          to,
          result: round(converted, to === 'KRW' || to === 'JPY' ? 0 : 2),
          rate: round(fx.usdRates[to] / fx.usdRates[from], 6),
        };
      }
    }

    return {
      notice:
        'Live ECB reference FX rates (Frankfurter) and South Korea statutory holiday calendar. Bank/card spreads and temporary holidays may differ.',
      checked: now,
      kst: {
        iso: kst.iso,
        date: kst.date,
        time: kst.time,
        weekday: kst.weekdayKo + '요일',
        isBusinessDay,
        todayHoliday,
        nextBusinessDay,
        ...(afterBusinessDays ? { [`plus${addBusinessDays}BusinessDays`]: afterBusinessDays } : {}),
        upcomingHolidays,
      },
      fx: {
        status: fx.status,
        date: fx.date,
        source: fx.source,
        krwRates,
        ...(conversion ? { conversion } : {}),
      },
    };
  }

  return { getInfraStatus, checkPackage, getModelPricing, getKoreaMarketNow };
}

const defaultTools = createLiveTools();
export const getInfraStatus = (input) => defaultTools.getInfraStatus(input);
export const checkPackage = (input) => defaultTools.checkPackage(input);
export const getModelPricing = (input) => defaultTools.getModelPricing(input);
export const getKoreaMarketNow = (input) => defaultTools.getKoreaMarketNow(input);
