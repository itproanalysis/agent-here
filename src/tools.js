import { createHash } from 'node:crypto';
import { releaseSeries } from './version.js';
import { z } from 'zod';
import { StationError } from './errors.js';
import { readBoundedJson, stripUnsafeUnicode } from './security.js';

const STATUS_PROVIDERS = [
  {
    id: 'openai',
    name: 'OpenAI',
    api: 'https://status.openai.com/api/v2/status.json',
    summaryApi: 'https://status.openai.com/api/v2/summary.json',
    url: 'https://status.openai.com/',
    fallbackHint: '장애 시 Claude·Gemini 모델로 폴백하거나 지수 백오프를 적용하세요.',
  },
  {
    id: 'claude',
    name: 'Anthropic Claude',
    api: 'https://status.claude.com/api/v2/status.json',
    summaryApi: 'https://status.claude.com/api/v2/summary.json',
    url: 'https://status.claude.com/',
    fallbackHint: '장애 시 OpenAI·Gemini 모델로 폴백하거나 비동기 배치로 전환하세요.',
  },
  {
    id: 'cursor',
    name: 'Cursor',
    api: 'https://status.cursor.com/api/v2/status.json',
    summaryApi: 'https://status.cursor.com/api/v2/summary.json',
    url: 'https://status.cursor.com/',
    fallbackHint: 'AI 에디터·Tab 지연 시 로컬 CLI/직접 API 호출로 전환하세요.',
  },
  {
    id: 'github',
    name: 'GitHub',
    api: 'https://www.githubstatus.com/api/v2/status.json',
    summaryApi: 'https://www.githubstatus.com/api/v2/summary.json',
    url: 'https://www.githubstatus.com/',
    fallbackHint: 'Actions·API 장애 시 로컬 테스트 후 재시도하고 중복 배포를 보류하세요.',
  },
  {
    id: 'cloudflare',
    name: 'Cloudflare',
    api: 'https://www.cloudflarestatus.com/api/v2/status.json',
    summaryApi: 'https://www.cloudflarestatus.com/api/v2/summary.json',
    url: 'https://www.cloudflarestatus.com/',
    fallbackHint: '엣지·DNS 장애 시 원본 오리진 상태를 먼저 확인하고 캐시 초기화를 미루세요.',
  },
  {
    id: 'vercel',
    name: 'Vercel',
    api: 'https://www.vercel-status.com/api/v2/status.json',
    summaryApi: 'https://www.vercel-status.com/api/v2/summary.json',
    url: 'https://www.vercel-status.com/',
    fallbackHint: '배포 파이프라인 장애 시 프리뷰 빌드로 확인하고 프로덕션 승격을 보류하세요.',
  },
  {
    id: 'supabase',
    name: 'Supabase',
    api: 'https://status.supabase.com/api/v2/status.json',
    summaryApi: 'https://status.supabase.com/api/v2/summary.json',
    url: 'https://status.supabase.com/',
    fallbackHint: 'DB·Auth 장애 시 재시도 전 기존 요청 처리 완료 여부(verify)를 먼저 확인하세요.',
  },
  {
    id: 'docker',
    name: 'Docker',
    api: 'https://www.dockerstatus.com/api/v2/status.json',
    summaryApi: 'https://www.dockerstatus.com/api/v2/summary.json',
    url: 'https://www.dockerstatus.com/',
    fallbackHint: 'Hub 이미지 풀 실패 시 로컬 캐시나 미러 레지스트리(Artifact Registry)를 사용하세요.',
  },
  {
    id: 'npm',
    name: 'npm Registry',
    api: 'https://status.npmjs.org/api/v2/status.json',
    summaryApi: 'https://status.npmjs.org/api/v2/summary.json',
    url: 'https://status.npmjs.org/',
    fallbackHint: '레지스트리 장애 시 로컬 캐시(npm ci --offline) 또는 락파일 상태를 확인하세요.',
  },
  {
    id: 'pypi',
    name: 'Python / PyPI',
    api: 'https://status.python.org/api/v2/status.json',
    summaryApi: 'https://status.python.org/api/v2/summary.json',
    url: 'https://status.python.org/',
    fallbackHint: 'PyPI 장애 시 uv/pip 로컬 휠 캐시를 확인하고 CI 재시도를 지연하세요.',
  },
  {
    id: 'sentry',
    name: 'Sentry',
    api: 'https://status.sentry.io/api/v2/status.json',
    summaryApi: 'https://status.sentry.io/api/v2/summary.json',
    url: 'https://status.sentry.io/',
    fallbackHint: '에러 수집 지연 시 Cloud Logging 등 1차 서버 로그를 함께 확인하세요.',
  },
  {
    id: 'render',
    name: 'Render',
    api: 'https://status.render.com/api/v2/status.json',
    summaryApi: 'https://status.render.com/api/v2/summary.json',
    url: 'https://status.render.com/',
    fallbackHint: '호스팅·빌드 지연 시 헬스체크 응답과 배포 로그를 먼저 확인하세요.',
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

export const eolProducts = [
  'nodejs',
  'python',
  'go',
  'rust',
  'bun',
  'deno',
  'eclipse-temurin',
  'dotnet',
  'php',
  'ruby',
  'elixir',
  'nextjs',
  'react',
  'vue',
  'nuxt',
  'angular',
  'svelte',
  'tailwind-css',
  'django',
  'rails',
  'laravel',
  'spring-boot',
  'postgresql',
  'mysql',
  'mariadb',
  'redis',
  'mongodb',
  'sqlite',
  'ubuntu',
  'debian',
  'alpine-linux',
  'kubernetes',
  'docker-engine',
  'nginx',
  'terraform',
];

const EOL_ALIASES = {
  node: 'nodejs',
  'node.js': 'nodejs',
  py: 'python',
  python3: 'python',
  golang: 'go',
  java: 'eclipse-temurin',
  jdk: 'eclipse-temurin',
  openjdk: 'eclipse-temurin',
  temurin: 'eclipse-temurin',
  '.net': 'dotnet',
  next: 'nextjs',
  'next.js': 'nextjs',
  tailwind: 'tailwind-css',
  tailwindcss: 'tailwind-css',
  spring: 'spring-boot',
  springboot: 'spring-boot',
  postgres: 'postgresql',
  pg: 'postgresql',
  mongo: 'mongodb',
  alpine: 'alpine-linux',
  k8s: 'kubernetes',
  docker: 'docker-engine',
};

const OSV_ECOSYSTEM_MAP = {
  npm: 'npm',
  pypi: 'PyPI',
  go: 'Go',
  cargo: 'crates.io',
  'crates.io': 'crates.io',
  maven: 'Maven',
  rubygems: 'RubyGems',
  packagist: 'Packagist',
  nuget: 'NuGet',
};

export const auditEcosystems = ['npm', 'pypi', 'go', 'cargo', 'maven', 'rubygems', 'packagist', 'nuget'];

const depItemSchema = z.strictObject({
  ecosystem: z.string().trim().min(1).max(20),
  name: z.string().trim().min(1).max(140),
  version: z.string().trim().min(1).max(50),
});

export const toolSchemas = {
  agent_status: z.strictObject({
    provider: z.enum(statusProviderIds).optional(),
  }),
  agent_package_check: z.strictObject({
    ecosystem: z.enum(['npm', 'pypi', 'cargo', 'go']).default('npm'),
    name: z.string().trim().min(1).max(140),
    version: z.string().trim().min(1).max(50).optional(),
  }),
  agent_audit_deps: z.strictObject({
    dependencies: z.array(depItemSchema).min(1).max(25).optional(),
    manifest: z.string().trim().min(2).max(16384).optional(),
    manifestType: z.enum(['auto', 'package.json', 'requirements.txt', 'go.mod']).default('auto'),
    includeDev: z.boolean().default(true),
  }),
  agent_eol: z.strictObject({
    product: z.string().trim().min(1).max(40),
    cycle: z.string().trim().min(1).max(24).optional(),
  }),
  agent_models: z.strictObject({
    q: z.string().trim().min(1).max(80).optional(),
    provider: z.string().trim().min(1).max(40).optional(),
    maxInputPerM: z.number().min(0).max(500).optional(),
    minContext: z.int().min(1000).max(10000000).optional(),
    freeOnly: z.boolean().optional(),
    sort: z.enum(['newest', 'cheapest', 'context']).default('newest'),
    inputTokens: z.number().min(1).max(1e9).optional(),
    outputTokens: z.number().min(0).max(1e9).optional(),
    calls: z.int().min(1).max(1e7).default(1),
    limit: z.int().min(1).max(25).default(10),
  }),
  agent_kr_now: z.strictObject({
    amount: z.number().positive().max(1e12).optional(),
    from: z.enum(CURRENCIES).optional(),
    to: z.enum(CURRENCIES).optional(),
    addBusinessDays: z.int().min(1).max(60).optional(),
  }),
  agent_preflight: z.strictObject({
    goal: z.string().trim().min(1).max(500),
    blocker: z.string().trim().min(1).max(250).optional(),
    runtime: z.string().trim().min(1).max(40).optional(),
    runtimeCycle: z.string().trim().min(1).max(24).optional(),
    dependencies: z.array(depItemSchema).min(1).max(25).optional(),
    manifest: z.string().trim().min(2).max(16384).optional(),
    manifestType: z.enum(['auto', 'package.json', 'requirements.txt', 'go.mod']).default('auto'),
    providers: z.array(z.enum(statusProviderIds)).min(1).max(12).optional(),
    modelQuery: z.string().trim().min(1).max(80).optional(),
    signals: z.enum(['on', 'off']).default('on'),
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

function extractFixedIn(v) {
  for (const aff of v?.affected ?? []) {
    for (const range of aff.ranges ?? []) {
      for (const ev of range.events ?? []) {
        if (ev.fixed) return stripUnsafeUnicode(String(ev.fixed)).slice(0, 40);
      }
    }
  }
  return null;
}

function extractSeverity(v) {
  const dbSev = v?.database_specific?.severity;
  if (typeof dbSev === 'string' && dbSev.trim()) return stripUnsafeUnicode(dbSev.trim()).slice(0, 24);
  const sev = Array.isArray(v?.severity) ? v.severity[0] : null;
  if (sev?.score) return stripUnsafeUnicode(`${sev.type || 'CVSS'}:${sev.score}`).slice(0, 40);
  return null;
}

function parseOsvVulns(data) {
  const list = Array.isArray(data?.vulns) ? data.vulns : [];
  return list.slice(0, 8).map((v) => ({
    id: stripUnsafeUnicode(v.id ?? '').slice(0, 40),
    summary: stripUnsafeUnicode(v.summary || v.details || 'Known security advisory')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 160),
    severity: extractSeverity(v),
    fixedIn: extractFixedIn(v),
    url: v.id ? 'https://osv.dev/vulnerability/' + encodeURIComponent(String(v.id)) : 'https://osv.dev/',
  }));
}

function round(n, digits = 2) {
  const factor = 10 ** digits;
  return Math.round(n * factor) / factor;
}

function normalizeOsvEcosystem(raw) {
  const key = String(raw ?? '')
    .trim()
    .toLowerCase();
  return OSV_ECOSYSTEM_MAP[key] ?? null;
}

function isValidPkgName(ecosystem, name) {
  if (!name || name.includes('..') || /[\s\\]/.test(name)) return false;
  if (ecosystem === 'npm') return /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i.test(name);
  if (ecosystem === 'pypi' || ecosystem === 'PyPI') return /^[a-z0-9][a-z0-9._-]*$/i.test(name);
  if (ecosystem === 'cargo' || ecosystem === 'crates.io') return /^[a-z][a-z0-9_-]{0,63}$/i.test(name);
  if (ecosystem === 'go' || ecosystem === 'Go')
    return /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}(?:\/[a-z0-9._~-]+)+$/i.test(name);
  return /^[a-z0-9][a-z0-9._:/@-]{0,139}$/i.test(name);
}

function cleanSemverPin(spec) {
  const raw = String(spec ?? '').trim();
  if (!raw || /^(?:workspace:|file:|link:|portal:|git\+|https?:|npm:|\*|latest|next)/i.test(raw))
    return null;
  const cleaned = raw.replace(/^(?:>=|<=|===|==|~=|[\^~=v])+\s*/i, '').split(/\s+/)[0];
  if (!/^\d+\.\d+(?:\.\d+)?(?:[-+][a-z0-9._-]+)?$/i.test(cleaned)) return null;
  return cleaned.slice(0, 48);
}

export function parseManifestDependencies(manifest, manifestType = 'auto', includeDev = true) {
  const text = String(manifest ?? '').trim();
  if (!text) return { detected: null, dependencies: [], skipped: 0, truncated: 0 };
  let kind = manifestType;
  if (kind === 'auto') {
    if (text.startsWith('{')) kind = 'package.json';
    else if (/^\s*module\s+\S+/m.test(text) || /^\s*require\s*\(/m.test(text)) kind = 'go.mod';
    else kind = 'requirements.txt';
  }
  const deps = [];
  let skipped = 0;

  if (kind === 'package.json') {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new StationError(400, 'package.json 형식이 올바르지 않습니다.');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      throw new StationError(400, 'package.json 객체 형식이 필요합니다.');
    const sections = [parsed.dependencies, ...(includeDev ? [parsed.devDependencies] : [])].filter(
      (s) => s && typeof s === 'object' && !Array.isArray(s),
    );
    const seen = new Set();
    for (const sec of sections) {
      for (const [name, spec] of Object.entries(sec)) {
        const cleanName = String(name).trim();
        const ver = cleanSemverPin(spec);
        if (!isValidPkgName('npm', cleanName) || !ver) {
          skipped++;
          continue;
        }
        const key = 'npm:' + cleanName.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        deps.push({ ecosystem: 'npm', name: cleanName, version: ver });
      }
    }
  } else if (kind === 'go.mod') {
    let inRequireBlock = false;
    const seen = new Set();
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.replace(/\/\/.*$/, '').trim();
      if (!line) continue;
      if (/^require\s*\($/.test(line)) {
        inRequireBlock = true;
        continue;
      }
      if (inRequireBlock && line === ')') {
        inRequireBlock = false;
        continue;
      }
      const m = inRequireBlock
        ? line.match(/^([a-z0-9.-]+\.[a-z]{2,}\/[^\s]+)\s+(v[0-9]+\.[0-9]+\.[0-9]+[^\s]*)/i)
        : line.match(/^require\s+([a-z0-9.-]+\.[a-z]{2,}\/[^\s]+)\s+(v[0-9]+\.[0-9]+\.[0-9]+[^\s]*)/i);
      if (!m) continue;
      const [, modName, modVer] = m;
      const ver = modVer.replace(/^v/i, '');
      if (!isValidPkgName('Go', modName)) {
        skipped++;
        continue;
      }
      const key = 'go:' + modName.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      deps.push({ ecosystem: 'Go', name: modName, version: ver });
    }
  } else {
    const seen = new Set();
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.replace(/#.*$/, '').trim();
      if (!line || line.startsWith('-')) continue;
      const m = line.match(/^([a-z0-9][a-z0-9._-]*)(?:\[[^\]]*\])?\s*(?:===?|~=)\s*([a-z0-9.+_-]+)/i);
      if (!m) {
        skipped++;
        continue;
      }
      const [, pkg, ver] = m;
      if (!isValidPkgName('PyPI', pkg)) {
        skipped++;
        continue;
      }
      const key = 'pypi:' + pkg.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      deps.push({ ecosystem: 'PyPI', name: pkg, version: ver.slice(0, 48) });
    }
  }

  const truncated = Math.max(0, deps.length - 25);
  return { detected: kind, dependencies: deps.slice(0, 25), skipped, truncated };
}

function parseIsoDate(val) {
  if (typeof val !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(val)) return null;
  return val;
}

function daysBetweenDates(fromIso, toIso) {
  const a = Date.parse(fromIso + 'T00:00:00Z');
  const b = Date.parse(toIso + 'T00:00:00Z');
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((b - a) / 86400000);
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
  const eolCache = new Map();
  const eolInFlight = new Map();
  const vulnCache = new Map();
  const auditCache = new Map();
  const auditInFlight = new Map();

  async function fetchJson(url, init = {}, timeoutMs = 5500, maxBytes = 1024 * 1024) {
    const res = await fetcher(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        Accept: 'application/json',
        'User-Agent':
          'Agent-Here/' + releaseSeries + ' (https://agent-here-494756259429.asia-northeast3.run.app)',
        ...(init.headers ?? {}),
      },
      ...init,
    });
    if (!res.ok) throw Object.assign(Error('HTTP ' + res.status), { httpStatus: res.status });
    return readBoundedJson(res, maxBytes);
  }

  async function fetchActiveIncidents(provider) {
    if (!provider.summaryApi) return [];
    try {
      const summary = await fetchJson(provider.summaryApi, {}, 3800, 524288);
      const list = Array.isArray(summary?.incidents) ? summary.incidents : [];
      return list
        .filter((inc) => inc?.status && inc.status !== 'resolved' && inc.status !== 'postmortem')
        .slice(0, 3)
        .map((inc) => ({
          name: stripUnsafeUnicode(inc.name ?? 'Active incident').slice(0, 140),
          impact: stripUnsafeUnicode(inc.impact ?? 'minor').slice(0, 24),
          status: stripUnsafeUnicode(inc.status ?? 'investigating').slice(0, 32),
          updatedAt: inc.updated_at ?? inc.created_at ?? null,
          url: safeHttps(inc.shortlink) ?? provider.url,
        }));
    } catch {
      return [];
    }
  }

  async function fetchAllStatuses() {
    const now = clock();
    if (statusCache && now - statusCache.checked < 120000) return statusCache;
    if (!statusInFlight) {
      statusInFlight = Promise.all(
        STATUS_PROVIDERS.map(async (p) => {
          try {
            const data = await fetchJson(p.api, {}, 3800, 131072);
            const indicator = stripUnsafeUnicode(data?.status?.indicator ?? 'unknown').slice(0, 32);
            const description = stripUnsafeUnicode(data?.status?.description ?? 'Unknown').slice(0, 140);
            const operational = indicator === 'none';
            const activeIncidents = operational ? [] : await fetchActiveIncidents(p);
            return {
              id: p.id,
              name: p.name,
              indicator,
              description,
              operational,
              updatedAt: data?.page?.updated_at ?? null,
              url: p.url,
              fallbackHint: p.fallbackHint,
              activeIncidents,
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
              activeIncidents: [],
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
    }
    if (statusCache && now - statusCache.checked < 1200000) {
      statusInFlight.catch(() => {});
      return statusCache;
    }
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
        'Official vendor Statuspage v2 feeds (cached 2 min) with live active incident drill-down. Confirm incidents before retrying failing APIs.',
      checked: all.checked,
      allOperational: degraded.length === 0 && unavailable.length === 0,
      degradedCount: degraded.length,
      providers,
    };
  }

  async function fetchDepsDevPackage(system, name) {
    const encoded = encodeURIComponent(name);
    const pkg = await fetchJson(
      `https://api.deps.dev/v3/systems/${system}/packages/${encoded}`,
      {},
      5500,
      1572864,
    );
    const versions = Array.isArray(pkg?.versions) ? pkg.versions : [];
    const def = versions.find((v) => v?.isDefault) ?? versions.at(-1) ?? null;
    const latestVersion = stripUnsafeUnicode(def?.versionKey?.version ?? '').slice(0, 48) || null;
    const deprecated = def?.isDeprecated
      ? stripUnsafeUnicode(def.deprecatedReason || 'Marked deprecated in deps.dev').slice(0, 180)
      : null;
    let license = null;
    let homepage = null;
    let repository = null;
    if (latestVersion) {
      const detail = await fetchJson(
        `https://api.deps.dev/v3/systems/${system}/packages/${encoded}/versions/${encodeURIComponent(latestVersion)}`,
        {},
        4000,
        131072,
      ).catch(() => null);
      if (Array.isArray(detail?.licenses) && detail.licenses.length) {
        license = stripUnsafeUnicode(detail.licenses.join(', ')).slice(0, 40) || null;
      }
      for (const link of detail?.links ?? []) {
        if (!homepage && link?.label === 'HOMEPAGE') homepage = safeHttps(link.url);
        if (!repository && link?.label === 'SOURCE_REPO') repository = normalizeRepo(link.url);
      }
    }
    return {
      latestVersion,
      deprecated,
      license,
      homepage,
      repository,
      publishedAt: def?.publishedAt ?? null,
    };
  }

  async function checkPackage(rawInput = {}) {
    const parsed = toolSchemas.agent_package_check.safeParse(rawInput ?? {});
    if (!parsed.success)
      throw new StationError(400, 'ecosystem(npm|pypi|cargo|go)과 패키지명을 확인해 주세요.');
    const { ecosystem, name, version } = parsed.data;
    if (!isValidPkgName(ecosystem, name)) throw new StationError(400, '유효한 패키지명이 아닙니다.');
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
      let metadataSource = ecosystem;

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
          latestVersion = stripUnsafeUnicode(meta.version ?? '').slice(0, 48) || null;
          deprecated = meta.deprecated ? stripUnsafeUnicode(meta.deprecated).slice(0, 180) : null;
          license =
            typeof meta.license === 'string'
              ? stripUnsafeUnicode(meta.license).slice(0, 40)
              : stripUnsafeUnicode(meta.license?.type ?? '').slice(0, 40) || null;
          summary = stripUnsafeUnicode(meta.description ?? '').slice(0, 200);
          homepage = safeHttps(meta.homepage);
          repository = normalizeRepo(meta.repository);
          weeklyDownloads = Number.isFinite(dl?.downloads) ? dl.downloads : null;
        } else if (ecosystem === 'pypi') {
          const encoded = encodeURIComponent(name);
          registryUrl = 'https://pypi.org/project/' + encoded + '/';
          try {
            const meta = await fetchJson(
              'https://pypi.org/pypi/' + encoded + '/json',
              {},
              5500,
              3145728,
            );
            const info = meta.info ?? {};
            latestVersion = stripUnsafeUnicode(info.version ?? '').slice(0, 48) || null;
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
            homepage = safeHttps(
              info.home_page || info.project_urls?.Homepage || info.project_urls?.Home,
            );
            repository = normalizeRepo(
              info.project_urls?.Source || info.project_urls?.Repository || info.project_urls?.GitHub,
            );
          } catch (e) {
            if (e.code !== 'UPSTREAM_TOO_LARGE') throw e;
            const dd = await fetchDepsDevPackage('pypi', name);
            if (!dd.latestVersion) throw e;
            latestVersion = dd.latestVersion;
            deprecated = dd.deprecated;
            license = dd.license;
            homepage = dd.homepage;
            repository = dd.repository;
            summary = '대형 PyPI 패키지 — Google deps.dev 인덱스로 최신 버전 및 보안 조회';
            metadataSource = 'deps.dev';
          }
        } else if (ecosystem === 'cargo') {
          registryUrl = 'https://crates.io/crates/' + encodeURIComponent(name);
          const dd = await fetchDepsDevPackage('cargo', name);
          if (!dd.latestVersion) throw Object.assign(Error('Not found'), { httpStatus: 404 });
          latestVersion = dd.latestVersion;
          deprecated = dd.deprecated;
          license = dd.license;
          homepage = dd.homepage;
          repository = dd.repository;
          metadataSource = 'deps.dev';
        } else {
          registryUrl = 'https://pkg.go.dev/' + name;
          const dd = await fetchDepsDevPackage('go', name);
          if (!dd.latestVersion) throw Object.assign(Error('Not found'), { httpStatus: 404 });
          latestVersion = dd.latestVersion;
          deprecated = dd.deprecated;
          license = dd.license;
          homepage = dd.homepage;
          repository = dd.repository;
          metadataSource = 'deps.dev';
        }
      } catch (e) {
        if (e.httpStatus === 404)
          throw new StationError(404, `${ecosystem} 레지스트리에서 '${name}' 패키지를 찾지 못했습니다.`);
        if (e.code === 'UPSTREAM_TOO_LARGE')
          throw new StationError(502, `${ecosystem} 패키지 메타데이터 크기가 허용 한도를 초과했습니다.`);
        throw new StationError(502, `${ecosystem} 레지스트리 조회가 일시적으로 지연되고 있습니다.`);
      }

      const osvEco = normalizeOsvEcosystem(ecosystem);
      const checkedVersion = version || latestVersion;
      const osvVersion =
        ecosystem === 'go' && checkedVersion ? checkedVersion.replace(/^v/i, '') : checkedVersion;
      let security = { status: 'unavailable', vulnerabilityCount: null, vulnerabilities: [] };
      if (osvVersion && osvEco) {
        try {
          const osv = await fetchJson(
            'https://api.osv.dev/v1/query',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                package: { name, ecosystem: osvEco },
                version: osvVersion,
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

      const isOutdated = Boolean(version && latestVersion && version !== latestVersion);
      const advice = deprecated
        ? `주의: deprecated 표시가 있습니다 (${deprecated}). 공식 대체 패키지를 확인하세요.`
        : security.status === 'vulnerable'
          ? `경고: ${checkedVersion} 버전에서 OSV 보안 취약점 ${security.vulnerabilityCount}건이 발견되었습니다. 패치 버전 또는 최신(${latestVersion}) 업그레이드를 권장합니다.`
          : isOutdated
            ? `${checkedVersion} 기준 OSV 취약점은 없으나, 최신 버전은 ${latestVersion}입니다.`
            : `확인 완료: 최신 버전은 ${latestVersion}이며 OSV에 보고된 취약점이 없습니다.`;

      const result = {
        notice:
          'Live metadata from official package registry / deps.dev + Google OSV vulnerability DB. Verify license and transitive dependencies before installing.',
        checked: clock(),
        ecosystem,
        metadataSource,
        name,
        latestVersion,
        checkedVersion,
        isOutdated,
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

  async function fetchOsvVulnDetail(id) {
    const cleanId = stripUnsafeUnicode(id).slice(0, 48);
    const cached = vulnCache.get(cleanId);
    if (cached && clock() - cached.checked < 3600000) return cached.data;
    try {
      const v = await fetchJson(
        'https://api.osv.dev/v1/vulns/' + encodeURIComponent(cleanId),
        {},
        4000,
        131072,
      );
      const data = {
        id: cleanId,
        summary: stripUnsafeUnicode(v.summary || v.details || 'Known security advisory')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 160),
        severity: extractSeverity(v),
        fixedIn: extractFixedIn(v),
        url: 'https://osv.dev/vulnerability/' + encodeURIComponent(cleanId),
      };
      if (vulnCache.size >= 300) vulnCache.delete(vulnCache.keys().next().value);
      vulnCache.set(cleanId, { checked: clock(), data });
      return data;
    } catch {
      return {
        id: cleanId,
        summary: 'Known security advisory',
        severity: null,
        fixedIn: null,
        url: 'https://osv.dev/vulnerability/' + encodeURIComponent(cleanId),
      };
    }
  }

  async function auditDependencies(rawInput = {}) {
    const parsed = toolSchemas.agent_audit_deps.safeParse(rawInput ?? {});
    if (!parsed.success)
      throw new StationError(400, 'dependencies 배열(최대 25개) 또는 manifest 텍스트를 확인해 주세요.');
    const { dependencies, manifest, manifestType, includeDev } = parsed.data;
    if (!dependencies?.length && !manifest)
      throw new StationError(
        400,
        '감사할 dependencies 배열 또는 manifest(package.json/requirements.txt/go.mod)를 입력해 주세요.',
      );

    let detectedManifest = null;
    let skipped = 0;
    let truncated = 0;
    let items = [];

    if (dependencies?.length) {
      for (const dep of dependencies) {
        const osvEco = normalizeOsvEcosystem(dep.ecosystem);
        const ver =
          cleanSemverPin(dep.version) || (/^[a-z0-9.+~_-]+$/i.test(dep.version) ? dep.version : null);
        if (!osvEco || !isValidPkgName(osvEco, dep.name) || !ver) {
          throw new StationError(
            400,
            `지원하지 않는 생태계이거나 패키지/버전 형식이 잘못되었습니다: ${dep.name}`,
          );
        }
        items.push({
          ecosystem: osvEco,
          name: dep.name,
          version: osvEco === 'Go' ? ver.replace(/^v/i, '') : ver,
        });
      }
    } else {
      const parsedMan = parseManifestDependencies(manifest, manifestType, includeDev);
      detectedManifest = parsedMan.detected;
      items = parsedMan.dependencies;
      skipped = parsedMan.skipped;
      truncated = parsedMan.truncated;
      if (!items.length)
        throw new StationError(400, '매니페스트에서 버전이 고정된 패키지를 찾지 못했습니다.');
    }

    const auditKey = createHash('sha256')
      .update(
        JSON.stringify({
          detectedManifest,
          skipped,
          truncated,
          items: items.map((d) => `${d.ecosystem}:${d.name}:${d.version}`),
        }),
      )
      .digest('hex')
      .slice(0, 24);
    const cachedAudit = auditCache.get(auditKey);
    if (cachedAudit && clock() - cachedAudit.checked < 300000) return cachedAudit;
    const activeAudit = auditInFlight.get(auditKey);
    if (activeAudit) return activeAudit;

    const work = (async () => {
      let batch;
      try {
        batch = await fetchJson(
          'https://api.osv.dev/v1/querybatch',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              queries: items.map((d) => ({
                package: { name: d.name, ecosystem: d.ecosystem },
                version: d.version,
              })),
            }),
          },
          6000,
          1048576,
        );
      } catch (e) {
        if (e.code === 'UPSTREAM_TOO_LARGE')
          throw new StationError(502, 'OSV 일괄 조회 응답 크기가 허용 한도를 초과했습니다.');
        throw new StationError(502, 'Google OSV 보안 DB 조회가 일시적으로 지연되고 있습니다.');
      }

      const rawResults = Array.isArray(batch?.results) ? batch.results : [];
      const uniqueIds = [];
      for (const r of rawResults) {
        for (const v of r?.vulns ?? []) {
          if (v?.id && !uniqueIds.includes(v.id) && uniqueIds.length < 10) uniqueIds.push(v.id);
        }
      }
      const enrichedList = await Promise.all(uniqueIds.map((id) => fetchOsvVulnDetail(id)));
      const enrichedMap = new Map(enrichedList.map((v) => [v.id, v]));

      let vulnerablePackagesCount = 0;
      let totalVulnerabilities = 0;
      const results = items.map((dep, idx) => {
        const rawVulns = Array.isArray(rawResults[idx]?.vulns) ? rawResults[idx].vulns : [];
        const count = rawVulns.length;
        if (count > 0) {
          vulnerablePackagesCount++;
          totalVulnerabilities += count;
        }
        const vulnerabilities = rawVulns.slice(0, 5).map((v) => {
          const cleanId = stripUnsafeUnicode(v.id ?? '').slice(0, 48);
          return (
            enrichedMap.get(cleanId) ?? {
              id: cleanId,
              summary: 'Known security advisory',
              severity: null,
              fixedIn: null,
              url: 'https://osv.dev/vulnerability/' + encodeURIComponent(cleanId),
            }
          );
        });
        return {
          ecosystem: dep.ecosystem,
          name: dep.name,
          version: dep.version,
          status: count > 0 ? 'vulnerable' : 'clean',
          vulnerabilityCount: count,
          vulnerabilities,
        };
      });

      const cleanPackagesCount = items.length - vulnerablePackagesCount;
      const advice =
        vulnerablePackagesCount > 0
          ? `경고: 감사한 ${items.length}개 중 ${vulnerablePackagesCount}개 패키지에서 총 ${totalVulnerabilities}건의 OSV 취약점이 발견되었습니다. fixedIn 버전으로 우선 업그레이드하세요.`
          : `양호: 감사한 ${items.length}개 패키지에서 보고된 OSV 취약점이 없습니다.${skipped ? ` (버전 미고정/범위 항목 ${skipped}건 제외)` : ''}`;

      const report = {
        notice:
          'Batch vulnerability scan via Google OSV.dev (max 25 direct dependencies per request). Always audit transitive lockfiles in CI as well.',
        checked: clock(),
        detectedManifest,
        auditedCount: items.length,
        vulnerablePackagesCount,
        cleanPackagesCount,
        totalVulnerabilities,
        skipped,
        truncated,
        results,
        advice,
      };
      if (auditCache.size >= 150) auditCache.delete(auditCache.keys().next().value);
      auditCache.set(auditKey, report);
      return report;
    })();

    auditInFlight.set(auditKey, work);
    try {
      return await work;
    } finally {
      auditInFlight.delete(auditKey);
    }
  }

  function resolveEolProduct(raw) {
    const key = String(raw ?? '')
      .trim()
      .toLowerCase();
    const mapped = EOL_ALIASES[key] ?? key;
    return eolProducts.includes(mapped) ? mapped : null;
  }

  async function fetchEolCycles(product) {
    const now = clock();
    const cached = eolCache.get(product);
    if (cached && now - cached.checked < 21600000) return cached;
    let work = eolInFlight.get(product);
    if (!work) {
      work = fetchJson(
        `https://endoflife.date/api/${encodeURIComponent(product)}.json`,
        {},
        5000,
        262144,
      )
        .then((rows) => {
          if (!Array.isArray(rows) || !rows.length) throw Error('Invalid EOL payload');
          const cycles = rows.slice(0, 24).map((r) => ({
            cycle: stripUnsafeUnicode(String(r.cycle ?? '')).slice(0, 24),
            releaseDate: parseIsoDate(r.releaseDate),
            latest: stripUnsafeUnicode(String(r.latest ?? '')).slice(0, 32) || null,
            latestReleaseDate: parseIsoDate(r.latestReleaseDate),
            lts: typeof r.lts === 'boolean' ? r.lts : Boolean(parseIsoDate(r.lts)),
            ltsDate: parseIsoDate(r.lts),
            support: typeof r.support === 'boolean' ? r.support : parseIsoDate(r.support),
            eol: typeof r.eol === 'boolean' ? r.eol : parseIsoDate(r.eol),
          }));
          const entry = { checked: clock(), cycles };
          if (eolCache.size >= 50) eolCache.delete(eolCache.keys().next().value);
          eolCache.set(product, entry);
          return entry;
        })
        .finally(() => {
          eolInFlight.delete(product);
        });
      eolInFlight.set(product, work);
    }
    if (cached && now - cached.checked < 86400000) {
      work.catch(() => {});
      return cached;
    }
    return work;
  }

  function classifyCycle(c, todayIso) {
    let status = 'active';
    let daysUntilEol = null;
    if (c.eol === true) {
      status = 'eol';
    } else if (typeof c.eol === 'string') {
      daysUntilEol = daysBetweenDates(todayIso, c.eol);
      if (daysUntilEol !== null && daysUntilEol < 0) status = 'eol';
    }
    if (status === 'active') {
      if (c.support === false) status = 'security_only';
      else if (typeof c.support === 'string') {
        const dSup = daysBetweenDates(todayIso, c.support);
        if (dSup !== null && dSup < 0) status = 'security_only';
      }
    }
    return {
      cycle: c.cycle,
      latest: c.latest,
      lts: c.lts,
      status,
      releaseDate: c.releaseDate,
      supportUntil: typeof c.support === 'string' ? c.support : null,
      eolDate: typeof c.eol === 'string' ? c.eol : c.eol === false ? null : 'ended',
      daysUntilEol,
    };
  }

  async function checkEol(rawInput = {}) {
    const parsed = toolSchemas.agent_eol.safeParse(rawInput ?? {});
    if (!parsed.success)
      throw new StationError(400, '조회할 런타임/프레임워크 product 값을 확인해 주세요.');
    const canonical = resolveEolProduct(parsed.data.product);
    if (!canonical) {
      throw new StationError(
        400,
        `지원하는 제품이 아닙니다. 예시: nodejs, python, go, nextjs, postgresql, ubuntu 등 (${eolProducts.length}종)`,
      );
    }
    let entry;
    try {
      entry = await fetchEolCycles(canonical);
    } catch (e) {
      if (e.code === 'UPSTREAM_TOO_LARGE')
        throw new StationError(502, 'EOL 응답 크기가 허용 한도를 초과했습니다.');
      throw new StationError(502, 'endoflife.date 조회가 일시적으로 지연되고 있습니다.');
    }

    const todayIso = kstParts(clock()).date;
    const classified = entry.cycles.map((c) => classifyCycle(c, todayIso));
    const activeCycles = classified.filter((c) => c.status !== 'eol').slice(0, 6);
    const latestCycle = classified[0] ?? null;
    const latestLts = classified.find((c) => c.lts && c.status !== 'eol') ?? null;

    let queried = null;
    if (parsed.data.cycle) {
      const q = parsed.data.cycle.replace(/^v/i, '').toLowerCase();
      queried =
        classified.find((c) => c.cycle.toLowerCase() === q) ??
        classified.find((c) => q.startsWith(c.cycle.toLowerCase() + '.')) ??
        null;
      if (!queried) {
        throw new StationError(
          404,
          `${canonical}에서 '${parsed.data.cycle}' 버전 사이클을 찾지 못했습니다. 활성 버전: ${activeCycles.map((c) => c.cycle).join(', ') || '없음'}`,
        );
      }
    }

    const rec = latestLts
      ? `${latestLts.cycle} LTS (최신 ${latestLts.latest})`
      : `${latestCycle?.cycle} (최신 ${latestCycle?.latest})`;
    const advice = queried
      ? queried.status === 'eol'
        ? `경고: ${canonical} ${queried.cycle} 버전은 지원 종료(EOL: ${queried.eolDate ?? '종료'}) 상태입니다. ${rec} 이상으로 업그레이드를 권장합니다.`
        : queried.status === 'security_only'
          ? `주의: ${canonical} ${queried.cycle} 버전은 보안 패치만 제공됩니다 (EOL: ${queried.eolDate ?? '미정'}${queried.daysUntilEol != null ? `, D-${queried.daysUntilEol}` : ''}). ${rec} 전환을 준비하세요.`
          : `정상 지원: ${canonical} ${queried.cycle} 버전은 활성 지원 중입니다 (최신 패치 ${queried.latest ?? '-'}, EOL: ${queried.eolDate ?? '미정'}).`
      : `${canonical} 최신 추천 버전은 ${rec}이며, 현재 활성 지원 사이클은 ${activeCycles.map((c) => c.cycle).join(', ') || '없음'}입니다.`;

    return {
      notice:
        'Live release lifecycle data from endoflife.date (cached 6 hours). Verify vendor extended support policies for enterprise deployments.',
      checked: entry.checked,
      asOf: todayIso,
      product: canonical,
      source: `https://endoflife.date/${canonical}`,
      latestCycle,
      latestLts,
      queried,
      activeCycles,
      advice,
    };
  }

  async function fetchFxRates() {
    const now = clock();
    if (fxCache && now - fxCache.checked < 1800000) return fxCache;
    if (!fxInFlight) {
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
    }
    if (fxCache && now - fxCache.checked < 21600000) {
      fxInFlight.catch(() => {});
      return fxCache;
    }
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
    if (!modelsInFlight) {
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
    }
    if (modelsCache && now - modelsCache.checked < 21600000) {
      modelsInFlight.catch(() => {});
      return modelsCache;
    }
    return modelsInFlight;
  }

  async function getModelPricing(rawInput = {}) {
    const parsed = toolSchemas.agent_models.safeParse(rawInput ?? {});
    if (!parsed.success) throw new StationError(400, '모델 검색 조건을 확인해 주세요.');
    const {
      q,
      provider,
      maxInputPerM,
      minContext,
      freeOnly,
      sort,
      inputTokens,
      outputTokens,
      calls,
      limit,
    } = parsed.data;
    const [catalog, fx] = await Promise.all([fetchAllModels(), fetchFxRates()]);
    const usdToKrw = fx.usdRates?.KRW ?? null;
    const qLower = q?.toLowerCase();
    const provLower = provider?.toLowerCase();

    let rows = catalog.rows;
    if (provLower) rows = rows.filter((m) => m.provider.toLowerCase().includes(provLower));
    if (freeOnly) rows = rows.filter((m) => m.free);
    if (maxInputPerM !== undefined) rows = rows.filter((m) => m.inputPer1MUsd <= maxInputPerM);
    if (minContext !== undefined) rows = rows.filter((m) => (m.contextLength ?? 0) >= minContext);

    const hasEstimate = inputTokens !== undefined || outputTokens !== undefined;
    const inTok = inputTokens ?? 0;
    const outTok = outputTokens ?? 0;
    const costScore = (m) =>
      hasEstimate
        ? (inTok / 1e6) * m.inputPer1MUsd + (outTok / 1e6) * m.outputPer1MUsd
        : m.inputPer1MUsd + m.outputPer1MUsd * 3;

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
        .sort((a, b) => {
          if (sort === 'cheapest') return costScore(a.m) - costScore(b.m) || b.rank - a.rank;
          if (sort === 'context')
            return (b.m.contextLength ?? 0) - (a.m.contextLength ?? 0) || b.rank - a.rank;
          return b.rank - a.rank || b.m.created - a.m.created;
        })
        .map((x) => x.m);
    } else {
      const major = rows.filter((m) => TOP_MODEL_PREFIXES.some((p) => m.id.startsWith(p)));
      const pool = major.length ? major : rows;
      rows = pool.slice().sort((a, b) => {
        if (sort === 'cheapest') return costScore(a) - costScore(b) || b.created - a.created;
        if (sort === 'context')
          return (b.contextLength ?? 0) - (a.contextLength ?? 0) || b.created - a.created;
        return b.created - a.created;
      });
    }

    const models = rows.slice(0, limit).map((m) => {
      let estimate;
      if (hasEstimate) {
        const perCallUsd = (inTok / 1e6) * m.inputPer1MUsd + (outTok / 1e6) * m.outputPer1MUsd;
        const totalUsd = perCallUsd * calls;
        estimate = {
          inputTokens: inTok,
          outputTokens: outTok,
          calls,
          perCallUsd: round(perCallUsd, 6),
          perCallKrw: usdToKrw ? round(perCallUsd * usdToKrw, 2) : null,
          totalUsd: round(totalUsd, 4),
          totalKrw: usdToKrw ? Math.round(totalUsd * usdToKrw) : null,
        };
      }
      return {
        id: m.id,
        provider: m.provider,
        name: m.name,
        contextLength: m.contextLength,
        inputPer1MUsd: m.inputPer1MUsd,
        outputPer1MUsd: m.outputPer1MUsd,
        inputPer1MKrw: usdToKrw ? Math.round(m.inputPer1MUsd * usdToKrw) : null,
        outputPer1MKrw: usdToKrw ? Math.round(m.outputPer1MUsd * usdToKrw) : null,
        free: m.free,
        ...(estimate ? { estimate } : {}),
      };
    });

    return {
      notice:
        'Live LLM catalog & per-1M-token API pricing from OpenRouter public index + ECB FX. Verify direct vendor pricing and batch/cache discounts before billing decisions.',
      status: catalog.status,
      checked: catalog.checked,
      source: 'https://openrouter.ai/models',
      sort,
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

  return {
    getInfraStatus,
    checkPackage,
    auditDependencies,
    checkEol,
    getModelPricing,
    getKoreaMarketNow,
  };
}

const defaultTools = createLiveTools();
export const getInfraStatus = (input) => defaultTools.getInfraStatus(input);
export const checkPackage = (input) => defaultTools.checkPackage(input);
export const auditDependencies = (input) => defaultTools.auditDependencies(input);
export const checkEol = (input) => defaultTools.checkEol(input);
export const getModelPricing = (input) => defaultTools.getModelPricing(input);
export const getKoreaMarketNow = (input) => defaultTools.getKoreaMarketNow(input);
