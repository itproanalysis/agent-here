import { releaseSeries } from './version.js';
import { playbooks, siteFaqs, trustedSources } from './knowledge.js';
import { eolProducts } from './tools.js';
import { safeJsonLd, stripUnsafeUnicode, siteVerificationMeta } from './security.js';

const esc = (value) =>
  stripUnsafeUnicode(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

const safeHref = (raw, fallback = 'https://agent-here-494756259429.asia-northeast3.run.app/') => {
  const s = String(raw ?? '').trim();
  if (s.startsWith('/')) return s;
  try {
    const u = new URL(s);
    if (u.protocol === 'https:' && !u.username && !u.password) return u.href;
  } catch {}
  return fallback;
};

export const TOOL_SLUGS = ['status', 'llm-pricing', 'eol', 'korea-fx', 'security'];
const FLAGSHIP_EOL = ['nodejs', 'python', 'go', 'postgresql', 'nextjs', 'ubuntu', 'kubernetes', 'redis'];

export const staticSeoPaths = () => [
  '/tools',
  ...TOOL_SLUGS.map((s) => '/tools/' + s),
  '/guides',
  ...playbooks.map((pb) => '/guides/' + pb.id),
];

export function isResourcePagePath(path) {
  const clean = path.endsWith('.md') ? path.slice(0, -3) : path;
  if (clean === '/tools' || clean === '/guides') return true;
  if (clean.startsWith('/tools/')) return TOOL_SLUGS.includes(clean.slice(7));
  if (clean.startsWith('/guides/')) return playbooks.some((pb) => pb.id === clean.slice(8));
  return false;
}

function breadcrumbSchema(base, items) {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map(([name, path], idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      name,
      item: base + path,
    })),
  };
}

function faqSchema(faqs) {
  if (!faqs?.length) return null;
  return {
    '@type': 'FAQPage',
    mainEntity: faqs.map(({ q, a }) => ({
      '@type': 'Question',
      name: q,
      acceptedAnswer: { '@type': 'Answer', text: a },
    })),
  };
}

function renderShell({ base, path, title, description, ogType = 'website', graph, activeNav, body }) {
  const canonical = base + path;
  const mdPath = path + '.md';
  const verifyTags = siteVerificationMeta();
  const jsonLd = safeJsonLd({ '@context': 'https://schema.org', '@graph': graph.filter(Boolean) });
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · Agent Here</title>
<meta name="description" content="${esc(description)}">
<meta name="robots" content="index, follow, max-snippet:-1, max-image-preview:large">
${verifyTags ? verifyTags + '\n' : ''}<link rel="canonical" href="${esc(canonical)}">
<link rel="alternate" type="text/markdown" href="${esc(mdPath)}" title="Markdown">
<link rel="alternate" type="application/json" href="/openapi.json" title="OpenAPI 3.1">
<link rel="alternate" type="application/json" href="/.well-known/mcp/server-card.json" title="MCP Server Card">
<link rel="help" type="text/plain" href="/llms.txt">
<meta property="og:site_name" content="Agent Here">
<meta property="og:locale" content="ko_KR">
<meta property="og:type" content="${esc(ogType)}">
<meta property="og:title" content="${esc(title)} · Agent Here">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(canonical)}">
<meta name="twitter:card" content="summary">
<meta name="twitter:title" content="${esc(title)} · Agent Here">
<meta name="twitter:description" content="${esc(description)}">
<link rel="icon" href="/logo.svg">
<link rel="stylesheet" href="/fonts/index.css">
<link rel="stylesheet" href="/style.css">
<link rel="stylesheet" href="/lounge.css">
${jsonLd}
</head>
<body class="agentPage hubPage">
<header><div class="wrap bar"><a href="/" class="brand"><img src="/logo.svg" alt="">agent here<span>.</span></a>
<nav aria-label="메인 탐색"><a href="/">라운지</a><a href="/tools"${activeNav === 'tools' ? ' class="active"' : ''}>라이브 도구</a><a href="/guides"${activeNav === 'guides' ? ' class="active"' : ''}>플레이북</a><a href="/hub">정보 허브</a><a href="/today">오늘의 소식</a><a href="/agents">MCP 연결</a></nav>
<a class="barend" href="${esc(mdPath)}">Markdown ↗</a></div></header>
<main class="wrap">${body}</main></body></html>`;
}

function renderFaqSection(faqs) {
  if (!faqs?.length) return '';
  return `<section class="panel"><h2>자주 묻는 질문 (FAQ)</h2><div class="faqList">${faqs
    .map(({ q, a }) => `<article class="faqItem"><h3>${esc(q)}</h3><p>${esc(a)}</p></article>`)
    .join('')}</div></section>`;
}

const TOOL_CARDS = [
  {
    slug: 'status',
    tool: 'agent_status',
    api: 'GET /open/status',
    title: '12대 AI · 클라우드 실시간 장애 레이더',
    en: 'Real-Time 12-Vendor AI & Cloud Outage Radar',
    summary:
      'OpenAI, Anthropic Claude, Cursor, GitHub, Cloudflare, Vercel, Supabase, Docker, npm, PyPI, Sentry, Render 공식 Statuspage와 실제 진행 중 인시던트를 실시간 조회합니다.',
  },
  {
    slug: 'llm-pricing',
    tool: 'agent_models',
    api: 'GET /open/models',
    title: '실시간 LLM API 모델 가격표 · 원화(KRW) 비용 비교',
    en: 'Live LLM API Pricing & KRW Workload Cost Simulator',
    summary:
      'OpenAI·Claude·Gemini·DeepSeek 등 최신 모델의 컨텍스트 길이, 100만 토큰당 USD·실시간 원화(KRW) 단가, 최저가 정렬 및 월간 예상 비용을 비교합니다.',
  },
  {
    slug: 'eol',
    tool: 'agent_eol',
    api: 'GET /open/eol',
    title: '35종 런타임 · 프레임워크 EOL/LTS 수명주기표',
    en: 'Live 35-Product Runtime & Framework EOL/LTS Tracker',
    summary:
      'Node.js, Python, Go, Rust, Java(Temurin), Next.js, PostgreSQL, Redis, Ubuntu, Kubernetes 등의 공식 LTS 및 보안 지원 종료일(EOL)을 실시간 확인합니다.',
  },
  {
    slug: 'korea-fx',
    tool: 'agent_kr_now',
    api: 'GET /open/kr-now',
    title: '실시간 한국 영업일 · 법정 공휴일 · ECB 환율',
    en: 'Korea KST Business Days, Statutory Holidays & Live ECB FX',
    summary:
      '정확한 KST 현재 시각, 대한민국 법정 공휴일·영업일 여부, N영업일 뒤 날짜 계산, USD·JPY·EUR·CNY·GBP 실시간 원화 환산을 제공합니다.',
  },
  {
    slug: 'security',
    tool: 'agent_audit_deps',
    api: 'POST /open/audit',
    title: 'npm · PyPI · Cargo · Go 의존성 OSV 보안 감사',
    en: 'Zero-Key Open-Source Dependency OSV Security Audit',
    summary:
      '개별 패키지 최신 버전·deprecation 확인과 package.json·requirements.txt·go.mod 일괄 Google OSV CVE 감사 및 패치 버전(fixedIn)을 제공합니다.',
  },
];

async function renderToolsIndex(base, asMd) {
  const desc =
    'API 키·가입 없이 AI 에이전트와 개발자가 바로 쓰는 7대 실시간 도구(12대 AI/클라우드 장애 레이더, LLM 원화 가격표, 35종 런타임 EOL, 한국 영업일·환율, OSV 일괄 보안 감사, 원샷 프리플라이트)와 공개 MCP(/mcp) 안내입니다.';
  if (asMd) {
    return (
      `# Agent Here ${releaseSeries} — 무인증 AI 에이전트 라이브 도구함 (Zero-Auth Agent Utilities)\n\n` +
      `> ${desc}\n\n` +
      `- Public Streamable HTTP MCP (20 tools, 4 resources, 4 prompts): \`${base}/mcp\`\n` +
      `- One-Call Task Preflight: \`POST ${base}/open/preflight\`\n` +
      `- OpenAPI 3.1: \`${base}/openapi.json\`\n\n` +
      TOOL_CARDS.map(
        (c) =>
          `## ${c.title} (${c.en})\n- Page: ${base}/tools/${c.slug}\n- MCP: \`${c.tool}\` | HTTP: \`${c.api}\`\n- ${c.summary}`,
      ).join('\n\n') +
      `\n\n## FAQ\n` +
      siteFaqs.map((f) => `### ${f.q}\n${f.a}`).join('\n\n') +
      '\n'
    );
  }
  const body = `
<div class="welcome"><b>ZERO-AUTH AGENT UTILITIES &nbsp; / &nbsp; 7 LIVE TOOLS · 20 MCP TOOLS</b>
<h1>API 키 없이 바로 쓰는<br>실시간 AI 에이전트 도구함.</h1>
<p>구버전 학습 데이터와 API 키 장벽을 1번의 호출로 해결합니다. 모든 도구는 공개 웹 페이지, Markdown(<code>.md</code>), HTTP JSON, 무인증 원격 MCP(<code>${esc(base)}/mcp</code>)로 동일하게 제공됩니다.</p>
<div class="entryLinks"><a class="primary" href="/#services">브라우저 인터랙티브 도구함 →</a><a href="/agents">1줄 MCP 연결 방법 →</a><a href="/guides">12종 실전 플레이북 →</a><a href="/openapi.json">OpenAPI 3.1 ↗</a></div></div>
<section class="panel aeoBox"><h2>핵심 요약 (TL;DR)</h2><p>Agent Here는 <b>API 키·회원가입 없이</b> 12대 AI/클라우드 장애 현황, 최신 LLM 모델 원화(KRW) 단가, 35종 런타임 EOL, 한국 영업일·ECB 환율, Google OSV 의존성 일괄 보안 감사, 원샷 작업 프리플라이트를 HTTP와 Streamable HTTP MCP(<code>/mcp</code>)로 무료 제공합니다.</p></section>
<section class="panel"><h2>실시간 공개 유틸리티 디렉터리</h2><div class="hubGrid">${TOOL_CARDS.map(
    (c) =>
      `<article class="hubCard"><div class="row"><h3><a href="/tools/${c.slug}">${esc(c.title)}</a></h3><span class="tag">${esc(c.tool)}</span></div><small>${esc(c.en)}</small><p>${esc(c.summary)}</p><code>${esc(c.api)}</code><div class="hubLinks"><a href="/tools/${c.slug}">실시간 데이터 보기 →</a><a href="/tools/${c.slug}.md">Markdown ↗</a></div></article>`,
  ).join('')}
  <article class="hubCard"><div class="row"><h3>원샷 작업 프리플라이트</h3><span class="tag">agent_preflight</span></div><small>One-Call Task Safety &amp; Grounding Preflight</small><p>작업 시작 전 12대 벤더 장애, 런타임 EOL, 의존성 일괄 CVE 감사, KST·환율 그라운딩, 목표 맞춤 플레이북을 단일 POST 요청으로 병렬 점검합니다.</p><code>POST /open/preflight</code><div class="hubLinks"><a href="/agents">호출 예시 보기 →</a><a href="/guides/dependency-supply-chain-security">보안 점검 가이드 →</a></div></article>
</div></section>
${renderFaqSection(siteFaqs)}`;
  return renderShell({
    base,
    path: '/tools',
    title: '무인증 AI 에이전트 실시간 도구함 (Zero-Auth MCP Utilities)',
    description: desc,
    activeNav: 'tools',
    body,
    graph: [
      {
        '@type': 'SoftwareApplication',
        name: 'Agent Here Live Agent Utilities & Public MCP',
        applicationCategory: 'DeveloperApplication',
        operatingSystem: 'Web, Cross-Platform (MCP Streamable HTTP)',
        url: base + '/tools',
        description: desc,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'KRW' },
      },
      {
        '@type': 'ItemList',
        name: 'Agent Here Live Utilities',
        itemListElement: TOOL_CARDS.map((c, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          name: c.title,
          url: base + '/tools/' + c.slug,
        })),
      },
      faqSchema(siteFaqs),
      breadcrumbSchema(base, [
        ['홈', '/'],
        ['라이브 도구함', '/tools'],
      ]),
    ],
  });
}

async function renderToolStatus(base, asMd, liveTools) {
  const data = await liveTools.getInfraStatus({}).catch(() => null);
  const providers = data?.providers ?? [];
  const degraded = providers.filter((p) => p.operational === false);
  const checkedIso = data?.checked ? new Date(data.checked).toISOString() : '';
  const summaryText = degraded.length
    ? `현재 12대 주요 AI·클라우드 벤더 중 ${degraded.length}곳(${degraded.map((p) => p.name).join(', ')})에서 상태 이상이 보고되고 있습니다.`
    : `현재 12대 주요 AI·클라우드 벤더(OpenAI, Claude, Cursor, GitHub, Cloudflare, Vercel, Supabase, Docker, npm, PyPI, Sentry, Render)가 모두 정상 가동 중입니다.`;
  const desc =
    'OpenAI, Anthropic Claude, Cursor, GitHub, Cloudflare, Vercel, Supabase, Docker, npm, PyPI, Sentry, Render 12대 AI·클라우드 공식 장애 현황과 진행 중 인시던트를 실시간 확인합니다.';
  const faqs = [
    {
      q: 'OpenAI, Claude, Cursor, GitHub API 장애를 한 번에 실시간 확인하는 방법은?',
      a: '이 페이지(/tools/status)를 열거나 API 키 없이 GET /open/status 또는 공개 MCP 도구 agent_status를 호출하면 12대 벤더 공식 Statuspage 상태와 실제 진행 중인 인시던트를 한 번에 확인할 수 있습니다.',
    },
    {
      q: 'AI API에서 5xx나 타임아웃 오류가 날 때 바로 재시도해도 되나요?',
      a: '공식 장애가 진행 중일 때 즉시 재시도하면 토큰·비용·지연만 늘어납니다. 먼저 agent_status로 장애 여부를 확인한 뒤 타 모델 폴백이나 지수 백오프를 적용하세요.',
    },
  ];
  if (asMd) {
    const rows = providers
      .map(
        (p) =>
          `| ${p.name} | ${p.operational === true ? 'Operational' : p.operational === false ? p.description : 'Delayed'} | ${(p.activeIncidents?.[0]?.name ?? '-').replace(/\|/g, '/')} | ${p.fallbackHint} |`,
      )
      .join('\n');
    return (
      `# 12대 AI · 클라우드 실시간 장애 레이더 (Live AI & Cloud Outage Radar)\n\n` +
      `> ${summaryText} (Checked: ${checkedIso || 'live'})\n\n` +
      `- JSON API: \`GET ${base}/open/status\` | MCP Tool: \`agent_status\` (Zero Auth)\n\n` +
      `| Vendor | Status | Active Incident | Fallback Hint |\n| --- | --- | --- | --- |\n${rows}\n\n` +
      faqs.map((f) => `### ${f.q}\n${f.a}`).join('\n\n') +
      '\n'
    );
  }
  const rowsHtml = providers
    .map((p) => {
      const badge =
        p.operational === true
          ? '<span class="pillOk">정상</span>'
          : p.operational === false
            ? `<span class="pillWarn">${esc(p.description)}</span>`
            : '<span class="pillMuted">확인 지연</span>';
      const inc = p.activeIncidents?.length
        ? p.activeIncidents
            .map(
              (x) =>
                `<a href="${esc(safeHref(x.url, p.url))}" target="_blank" rel="noopener noreferrer">${esc(x.name)}</a>`,
            )
            .join('<br>')
        : '없음';
      return `<tr><td><a href="${esc(safeHref(p.url))}" target="_blank" rel="noopener noreferrer"><strong>${esc(p.name)}</strong></a></td><td>${badge}</td><td>${inc}</td><td>${esc(p.fallbackHint)}</td></tr>`;
    })
    .join('');
  const body = `
<div class="welcome"><b>LIVE OUTAGE RADAR &nbsp; / &nbsp; 12 OFFICIAL STATUSPAGE FEEDS</b>
<h1>12대 AI · 클라우드 실시간 장애 현황</h1>
<p>${esc(desc)}</p>
<div class="entryLinks"><a class="primary" href="/open/status">JSON API ↗</a><a href="/tools/status.md">Markdown ↗</a><a href="/#services">인터랙티브 도구함 →</a><a href="/guides/workflow-automation">실패 복구 플레이북 →</a></div></div>
<section class="panel aeoBox"><h2>실시간 요약 (TL;DR)</h2><p>${esc(summaryText)}</p><small>공식 벤더 Statuspage v2 실시간 수집 · 갱신: ${esc(checkedIso || '실시간')} · MCP 도구: <code>agent_status</code></small></section>
<section class="panel"><h2>벤더별 실시간 상태 및 장애 대응 가이드</h2><div class="tableWrap"><table class="dataTable"><thead><tr><th>벤더</th><th>현재 상태</th><th>진행 중 인시던트</th><th>장애 시 폴백 가이드</th></tr></thead><tbody>${rowsHtml}</tbody></table></div></section>
<section class="panel"><h2>에이전트 호출 방법 (키 불필요)</h2><pre>GET ${esc(base)}/open/status
# 특정 벤더만 조회: GET ${esc(base)}/open/status?provider=openai
# MCP 도구 호출: agent_status {}</pre></section>
${renderFaqSection(faqs)}`;
  return renderShell({
    base,
    path: '/tools/status',
    title: '12대 AI·클라우드 실시간 장애 현황 (OpenAI·Claude·GitHub·Cloudflare)',
    description: desc,
    activeNav: 'tools',
    body,
    graph: [
      {
        '@type': 'WebPage',
        name: '12대 AI·클라우드 실시간 장애 현황',
        url: base + '/tools/status',
        description: desc,
      },
      faqSchema(faqs),
      breadcrumbSchema(base, [
        ['홈', '/'],
        ['라이브 도구', '/tools'],
        ['AI·클라우드 장애 레이더', '/tools/status'],
      ]),
    ],
  });
}

async function renderToolModels(base, asMd, liveTools) {
  const [newest, cheapest] = await Promise.all([
    liveTools.getModelPricing({ limit: 12, sort: 'newest' }).catch(() => null),
    liveTools
      .getModelPricing({
        limit: 6,
        sort: 'cheapest',
        minContext: 100000,
        inputTokens: 50000,
        outputTokens: 4000,
        calls: 1000,
      })
      .catch(() => null),
  ]);
  const fx = newest?.usdToKrw;
  const fxDate = newest?.fxDate || '';
  const desc =
    'OpenAI GPT, Anthropic Claude, Google Gemini, DeepSeek 등 최신 LLM API 모델의 컨텍스트 길이와 100만 토큰당 USD·실시간 원화(KRW) 단가를 비교하는 라이브 가격표입니다.';
  const tldr = fx
    ? `OpenRouter 공개 인덱스와 ECB 실시간 환율($1 = ${fx.toLocaleString('ko-KR')}원, ${fxDate})을 결합해 총 ${newest?.totalCatalogModels ?? 0}개 LLM 모델의 1M 토큰 USD·원화 단가와 월간 예상 비용을 API 키 없이 실시간 제공합니다.`
    : 'OpenRouter 공개 인덱스와 ECB 실시간 환율을 결합해 최신 LLM 모델의 1M 토큰 USD·원화(KRW) 단가와 월간 예상 비용을 API 키 없이 실시간 제공합니다.';
  const faqs = [
    {
      q: 'LLM API 가격을 실시간 원화(KRW)와 월간 호출 비용으로 계산하는 방법은?',
      a: 'GET /open/models?q=claude&sort=cheapest&inputTokens=50000&outputTokens=4000&calls=1000 또는 MCP 도구 agent_models를 호출하면 최신 USD 단가와 ECB 환율 기준 원화(KRW) 월 예상 비용을 즉시 받을 수 있습니다.',
    },
    {
      q: '100K 이상 긴 컨텍스트 모델 중 비용 효율이 높은 모델은 어떻게 찾나요?',
      a: 'minContext=100000과 sort=cheapest 옵션을 함께 전달하면 100K+ 컨텍스트 모델만 최저가순으로 정렬해 비교할 수 있습니다.',
    },
  ];
  const models = newest?.models ?? [];
  const cheapModels = cheapest?.models ?? [];
  if (asMd) {
    const rows = models
      .map(
        (m) =>
          `| ${m.id} | ${m.contextLength ? Math.round(m.contextLength / 1000) + 'K' : '-'} | $${m.inputPer1MUsd} / $${m.outputPer1MUsd} | ${m.inputPer1MKrw != null ? m.inputPer1MKrw.toLocaleString('ko-KR') + '원 / ' + m.outputPer1MKrw.toLocaleString('ko-KR') + '원' : '-'} |`,
      )
      .join('\n');
    return (
      `# 실시간 LLM API 모델 가격표 · 원화(KRW) 비교 (Live LLM API Pricing)\n\n` +
      `> ${tldr}\n\n` +
      `- JSON API: \`GET ${base}/open/models\` | MCP Tool: \`agent_models\` (Zero Auth)\n\n` +
      `| Model ID | Context | 1M Input / Output (USD) | 1M Input / Output (KRW) |\n| --- | --- | --- | --- |\n${rows}\n\n` +
      faqs.map((f) => `### ${f.q}\n${f.a}`).join('\n\n') +
      '\n'
    );
  }
  const rowsHtml = models
    .map(
      (m) =>
        `<tr><td><code>${esc(m.id)}</code></td><td>${m.contextLength ? Math.round(m.contextLength / 1000).toLocaleString('ko-KR') + 'K' : '-'}</td><td>$${m.inputPer1MUsd} / $${m.outputPer1MUsd}</td><td>${m.inputPer1MKrw != null ? m.inputPer1MKrw.toLocaleString('ko-KR') + '원 / ' + m.outputPer1MKrw.toLocaleString('ko-KR') + '원' : '-'}</td></tr>`,
    )
    .join('');
  const cheapHtml = cheapModels
    .map(
      (m) =>
        `<tr><td><code>${esc(m.id)}</code></td><td>${m.contextLength ? Math.round(m.contextLength / 1000).toLocaleString('ko-KR') + 'K' : '-'}</td><td>$${m.estimate?.totalUsd ?? '-'}</td><td>${m.estimate?.totalKrw != null ? m.estimate.totalKrw.toLocaleString('ko-KR') + '원' : '-'}</td></tr>`,
    )
    .join('');
  const body = `
<div class="welcome"><b>LIVE LLM PRICING &nbsp; / &nbsp; OPENROUTER INDEX + ECB KRW FX</b>
<h1>실시간 LLM API 모델 가격표 · 원화 비교</h1>
<p>${esc(desc)}</p>
<div class="entryLinks"><a class="primary" href="/#services">비용 시뮬레이터 바로 쓰기 →</a><a href="/open/models?sort=cheapest&limit=10">JSON API ↗</a><a href="/tools/llm-pricing.md">Markdown ↗</a><a href="/guides/llm-cost-routing">LLM 비용 절감 가이드 →</a></div></div>
<section class="panel aeoBox"><h2>실시간 요약 (TL;DR)</h2><p>${esc(tldr)}</p><small>직접 벤더 과금 및 프롬프트 캐시·배치 할인은 각 제공사 공식 가격표에서 최종 확인하세요.</small></section>
<section class="panel"><h2>최신 주요 LLM 모델 1M 토큰 단가표 (USD · KRW)</h2><div class="tableWrap"><table class="dataTable"><thead><tr><th>모델 ID</th><th>컨텍스트</th><th>1M 입력 / 출력 (USD)</th><th>1M 입력 / 출력 (KRW)</th></tr></thead><tbody>${rowsHtml}</tbody></table></div></section>
${cheapHtml ? `<section class="panel"><h2>100K+ 컨텍스트 최저가 시뮬레이션 (입력 50K · 출력 4K × 월 1,000회)</h2><div class="tableWrap"><table class="dataTable"><thead><tr><th>모델 ID</th><th>컨텍스트</th><th>월 예상 (USD)</th><th>월 예상 (KRW)</th></tr></thead><tbody>${cheapHtml}</tbody></table></div></section>` : ''}
<section class="panel"><h2>API · MCP 호출 예시</h2><pre>GET ${esc(base)}/open/models?q=claude&amp;sort=cheapest&amp;inputTokens=50000&amp;outputTokens=4000&amp;calls=1000
# MCP 도구: agent_models {"q":"gemini","sort":"cheapest","minContext":100000}</pre></section>
${renderFaqSection(faqs)}`;
  return renderShell({
    base,
    path: '/tools/llm-pricing',
    title: '실시간 LLM API 가격표 · 원화(KRW) 비교 (Claude·GPT·Gemini·DeepSeek)',
    description: desc,
    activeNav: 'tools',
    body,
    graph: [
      {
        '@type': 'Dataset',
        name: 'Live LLM Model API Pricing in USD & KRW',
        description: desc,
        url: base + '/tools/llm-pricing',
        distribution: [
          {
            '@type': 'DataDownload',
            encodingFormat: 'application/json',
            contentUrl: base + '/open/models',
          },
        ],
      },
      faqSchema(faqs),
      breadcrumbSchema(base, [
        ['홈', '/'],
        ['라이브 도구', '/tools'],
        ['실시간 LLM 원화 단가표', '/tools/llm-pricing'],
      ]),
    ],
  });
}

async function renderToolEol(base, asMd, liveTools) {
  const items = (
    await Promise.all(FLAGSHIP_EOL.map((p) => liveTools.checkEol({ product: p }).catch(() => null)))
  ).filter(Boolean);
  const desc =
    'Node.js, Python, Go, Rust, Java, Next.js, React, PostgreSQL, Redis, Ubuntu, Kubernetes 등 35종 주요 런타임·프레임워크의 최신 LTS 버전과 공식 보안 지원 종료일(EOL)을 실시간 조회합니다.';
  const tldr =
    'endoflife.date 공식 데이터를 기반으로 35종 핵심 런타임·DB·프레임워크의 최신 LTS 버전, 보안 패치 종료일(EOL), 잔여 일수를 API 키 없이 GET /open/eol 또는 MCP agent_eol로 실시간 확인합니다.';
  const faqs = [
    {
      q: 'Node.js, Python, PostgreSQL 등 런타임이 EOL(지원 종료) 상태인지 자동 점검하는 방법은?',
      a: 'GET /open/eol?product=nodejs&cycle=20 또는 MCP 도구 agent_eol을 호출하면 active / security_only / eol 상태와 최신 LTS 업그레이드 권고를 JSON으로 즉시 반환합니다.',
    },
  ];
  if (asMd) {
    const rows = items
      .map(
        (d) =>
          `| ${d.product} | ${d.latestLts ? d.latestLts.cycle + ' LTS (' + d.latestLts.latest + ')' : '-'} | ${d.latestCycle?.cycle ?? '-'} (${d.latestCycle?.latest ?? '-'}) | ${d.latestLts?.eolDate ?? d.latestCycle?.eolDate ?? '-'} |`,
      )
      .join('\n');
    return (
      `# 35종 런타임 · 프레임워크 EOL / LTS 수명주기표 (Live Software EOL Tracker)\n\n` +
      `> ${tldr}\n\n` +
      `- JSON API: \`GET ${base}/open/eol?product=nodejs&cycle=20\` | MCP Tool: \`agent_eol\`\n` +
      `- Supported 35 products: ${eolProducts.join(', ')}\n\n` +
      `| Product | Recommended LTS | Latest Cycle | Recommended EOL Date |\n| --- | --- | --- | --- |\n${rows}\n`
    );
  }
  const rowsHtml = items
    .map(
      (d) =>
        `<tr><td><a href="${esc(safeHref(d.source))}" target="_blank" rel="noopener noreferrer"><strong>${esc(d.product)}</strong></a></td><td>${d.latestLts ? `<b>${esc(d.latestLts.cycle)} LTS</b> (${esc(d.latestLts.latest || '-')})` : '-'}</td><td>${esc(d.latestCycle?.cycle || '-')} (${esc(d.latestCycle?.latest || '-')})</td><td>${esc(d.latestLts?.eolDate || d.latestCycle?.eolDate || '미정')}</td><td>${esc(
          (d.activeCycles || [])
            .slice(0, 4)
            .map((c) => c.cycle)
            .join(', '),
        )}</td></tr>`,
    )
    .join('');
  const body = `
<div class="welcome"><b>LIVE EOL / LTS RADAR &nbsp; / &nbsp; 35 RUNTIMES, FRAMEWORKS &amp; DATABASES</b>
<h1>35종 런타임 · 프레임워크 EOL / LTS 수명주기표</h1>
<p>${esc(desc)}</p>
<div class="entryLinks"><a class="primary" href="/#services">브라우저에서 버전 조회 →</a><a href="/open/eol?product=nodejs">JSON API ↗</a><a href="/tools/eol.md">Markdown ↗</a><a href="/guides/dependency-supply-chain-security">공급망 보안 가이드 →</a></div></div>
<section class="panel aeoBox"><h2>실시간 요약 (TL;DR)</h2><p>${esc(tldr)}</p></section>
<section class="panel"><h2>주요 8대 스택 실시간 LTS · EOL 현황</h2><div class="tableWrap"><table class="dataTable"><thead><tr><th>제품</th><th>추천 LTS</th><th>최신 사이클</th><th>추천 버전 EOL</th><th>활성 지원 사이클</th></tr></thead><tbody>${rowsHtml}</tbody></table></div></section>
<section class="panel"><h2>전체 지원 제품 35종 (별칭 지원: node, postgres, java, k8s, docker 등)</h2><p><code>${esc(eolProducts.join(' · '))}</code></p><pre>GET ${esc(base)}/open/eol?product=nodejs&amp;cycle=20
# MCP 도구: agent_eol {"product":"python","cycle":"3.11"}</pre></section>
${renderFaqSection(faqs)}`;
  return renderShell({
    base,
    path: '/tools/eol',
    title: '35종 런타임·프레임워크 EOL/LTS 수명주기표 (Node.js·Python·PostgreSQL)',
    description: desc,
    activeNav: 'tools',
    body,
    graph: [
      {
        '@type': 'Dataset',
        name: '35-Product Software Runtime & Framework EOL/LTS Lifecycle',
        description: desc,
        url: base + '/tools/eol',
        distribution: [
          {
            '@type': 'DataDownload',
            encodingFormat: 'application/json',
            contentUrl: base + '/open/eol?product=nodejs',
          },
        ],
      },
      faqSchema(faqs),
      breadcrumbSchema(base, [
        ['홈', '/'],
        ['라이브 도구', '/tools'],
        ['런타임 EOL 레이더', '/tools/eol'],
      ]),
    ],
  });
}

async function renderToolKoreaFx(base, asMd, liveTools) {
  const data = await liveTools
    .getKoreaMarketNow({ amount: 100, from: 'USD', to: 'KRW', addBusinessDays: 5 })
    .catch(() => null);
  const kst = data?.kst;
  const fx = data?.fx;
  const desc =
    '정확한 한국 표준시(KST), 대한민국 법정 공휴일·영업일 여부, N영업일 뒤 납기·정산일 계산, ECB 공식 환율 기준 원화(KRW) 환산을 API 키 없이 실시간 제공합니다.';
  const tldr = kst
    ? `현재 한국 시각은 ${kst.date}(${kst.weekday}) ${kst.time} KST(${kst.isBusinessDay ? '영업일' : '휴일'})이며 +5영업일은 ${kst.plus5BusinessDays || '-'}입니다.${fx?.krwRates?.USD ? ` 기준 환율은 USD ${fx.krwRates.USD.toLocaleString('ko-KR')}원, 100JPY ${fx.krwRates.JPY100.toLocaleString('ko-KR')}원, EUR ${fx.krwRates.EUR.toLocaleString('ko-KR')}원(${fx.date})입니다.` : ''}`
    : desc;
  const faqs = [
    {
      q: '한국 영업일(공휴일 제외)과 실시간 원화 환율을 API로 한 번에 조회할 수 있나요?',
      a: '네. GET /open/kr-now?amount=100&from=USD&to=KRW&addBusinessDays=5 또는 MCP 도구 agent_kr_now를 호출하면 KST 날짜·영업일 여부·다가오는 법정 공휴일·ECB 환율 환산을 무료로 반환합니다.',
    },
  ];
  if (asMd) {
    const hols = (kst?.upcomingHolidays ?? [])
      .map((h) => `- ${h.date}: ${h.name} (${h.englishName})`)
      .join('\n');
    return (
      `# 실시간 한국 영업일 · 공휴일 · ECB 원화 환율 (Korea KST Business Days & FX)\n\n` +
      `> ${tldr}\n\n` +
      `- JSON API: \`GET ${base}/open/kr-now?amount=100&from=USD&to=KRW&addBusinessDays=5\` | MCP Tool: \`agent_kr_now\`\n\n` +
      `## 다가오는 한국 법정 공휴일\n${hols || '- 조회 대기'}\n`
    );
  }
  const r = fx?.krwRates;
  const rateRows = r
    ? `<tr><td>미국 달러 (1 USD)</td><td><b>${r.USD.toLocaleString('ko-KR')}원</b></td></tr><tr><td>일본 엔 (100 JPY)</td><td><b>${r.JPY100.toLocaleString('ko-KR')}원</b></td></tr><tr><td>유로 (1 EUR)</td><td><b>${r.EUR.toLocaleString('ko-KR')}원</b></td></tr><tr><td>중국 위안 (1 CNY)</td><td><b>${r.CNY.toLocaleString('ko-KR')}원</b></td></tr><tr><td>영국 파운드 (1 GBP)</td><td><b>${r.GBP.toLocaleString('ko-KR')}원</b></td></tr>`
    : '<tr><td colspan="2">환율 정보를 불러오는 중입니다.</td></tr>';
  const holRows = (kst?.upcomingHolidays ?? [])
    .map(
      (h) =>
        `<tr><td>${esc(h.date)}</td><td><strong>${esc(h.name)}</strong></td><td>${esc(h.englishName)}</td></tr>`,
    )
    .join('');
  const body = `
<div class="welcome"><b>LIVE KOREA CALENDAR &amp; FX &nbsp; / &nbsp; KST · HOLIDAYS · ECB RATES</b>
<h1>실시간 한국 영업일 · 공휴일 · 원화 환율</h1>
<p>${esc(desc)}</p>
<div class="entryLinks"><a class="primary" href="/#services">환율·영업일 계산기 열기 →</a><a href="/open/kr-now?amount=100&from=USD&to=KRW&addBusinessDays=5">JSON API ↗</a><a href="/tools/korea-fx.md">Markdown ↗</a></div></div>
<section class="panel aeoBox"><h2>실시간 요약 (TL;DR)</h2><p>${esc(tldr)}</p><small>ECB 공식 기준 환율(Frankfurter) · 은행/카드 수수료 및 임시공휴일은 별도 확인 필요</small></section>
<section class="panel"><h2>실시간 원화(KRW) 기준 환율 (${esc(fx?.date || '최신')})</h2><div class="tableWrap"><table class="dataTable"><thead><tr><th>통화</th><th>원화 기준</th></tr></thead><tbody>${rateRows}</tbody></table></div></section>
<section class="panel"><h2>다가오는 대한민국 법정 공휴일</h2><div class="tableWrap"><table class="dataTable"><thead><tr><th>날짜</th><th>공휴일명</th><th>영문명</th></tr></thead><tbody>${holRows}</tbody></table></div></section>
<section class="panel"><h2>API · MCP 호출 예시</h2><pre>GET ${esc(base)}/open/kr-now?amount=100&amp;from=USD&amp;to=KRW&amp;addBusinessDays=5
# MCP 도구: agent_kr_now {"amount":500,"from":"USD","to":"KRW","addBusinessDays":10}</pre></section>
${renderFaqSection(faqs)}`;
  return renderShell({
    base,
    path: '/tools/korea-fx',
    title: '실시간 한국 영업일·법정 공휴일·원화 환율 계산기 (KST & ECB FX)',
    description: desc,
    activeNav: 'tools',
    body,
    graph: [
      {
        '@type': 'Dataset',
        name: 'South Korea Statutory Holidays, Business Days & Live ECB KRW FX',
        description: desc,
        url: base + '/tools/korea-fx',
        distribution: [
          {
            '@type': 'DataDownload',
            encodingFormat: 'application/json',
            contentUrl: base + '/open/kr-now',
          },
        ],
      },
      faqSchema(faqs),
      breadcrumbSchema(base, [
        ['홈', '/'],
        ['라이브 도구', '/tools'],
        ['한국 영업일·환율', '/tools/korea-fx'],
      ]),
    ],
  });
}

function renderToolSecurity(base, asMd) {
  const desc =
    'API 키 없이 npm, PyPI, Cargo(Rust), Go 패키지의 최신 버전·deprecation·Google OSV CVE 취약점을 검사하고, package.json·requirements.txt·go.mod를 최대 25개까지 일괄 보안 감사합니다.';
  const tldr =
    '단일 패키지는 GET /open/package(agent_package_check), 매니페스트 전체(최대 25개)는 POST /open/audit(agent_audit_deps)로 Google OSV.dev 취약점(CVE/GHSA)과 정확한 패치 버전(fixedIn)을 무료 조회합니다.';
  const steps = [
    '단일 패키지 설치 전 GET /open/package?ecosystem=npm&name=next (또는 pypi, cargo, go)로 최신 버전과 OSV 취약점을 확인한다.',
    '프로젝트 배포 전 package.json, requirements.txt, go.mod 내용을 비밀 키 없이 POST /open/audit에 전송해 최대 25개 의존성을 일괄 감사한다.',
    '취약점이 발견되면 응답의 vulnerabilities[].fixedIn 패치 버전으로 업그레이드하고 락파일을 갱신한다.',
  ];
  const faqs = [
    {
      q: '어떤 패키지 생태계의 보안 취약점을 지원하나요?',
      a: '개별 검사는 npm, PyPI(초대형 패키지 deps.dev 자동 폴백 포함), Cargo(Rust), Go 4대 생태계를, 일괄 OSV 감사는 npm, PyPI, Go, crates.io(Cargo), Maven, RubyGems, Packagist, NuGet 8대 생태계를 지원합니다.',
    },
    {
      q: 'package.json을 보낼 때 코드가 실행되거나 비밀 키가 저장되나요?',
      a: '아니요. 서버는 JSON/텍스트에서 패키지명과 고정 버전만 추출하며 코드를 실행하거나 요청 본문을 저장하지 않습니다. 또한 비밀 키 패턴이 감지되면 즉시 400으로 차단합니다.',
    },
  ];
  if (asMd) {
    return (
      `# npm · PyPI · Cargo · Go 의존성 OSV 보안 감사 (Zero-Key Dependency Audit)\n\n` +
      `> ${tldr}\n\n` +
      `## 점검 절차\n` +
      steps.map((s, i) => `${i + 1}. ${s}`).join('\n') +
      `\n\n## API / MCP 예시\n\`\`\`bash\nGET ${base}/open/package?ecosystem=npm&name=next\nPOST ${base}/open/audit  {"manifest":"{\\"dependencies\\":{\\"lodash\\":\\"4.17.20\\"}}"}\n\`\`\`\n`
    );
  }
  const body = `
<div class="welcome"><b>ZERO-KEY SUPPLY CHAIN SECURITY &nbsp; / &nbsp; GOOGLE OSV + DEPS.DEV</b>
<h1>오픈소스 패키지 · 의존성 일괄 OSV 보안 감사</h1>
<p>${esc(desc)}</p>
<div class="entryLinks"><a class="primary" href="/#services">브라우저에서 바로 감사하기 →</a><a href="/tools/eol">35종 런타임 EOL →</a><a href="/guides/dependency-supply-chain-security">공급망 보안 플레이북 →</a><a href="/tools/security.md">Markdown ↗</a></div></div>
<section class="panel aeoBox"><h2>핵심 요약 (TL;DR)</h2><p>${esc(tldr)}</p></section>
<section class="panel"><h2>3단계 안전 점검 절차</h2><ol class="hubCheck">${steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol></section>
<section class="panel"><h2>API · MCP 호출 예시 (인증 키 불필요)</h2><pre># 1) 개별 패키지 최신 버전 + OSV CVE 조회 (npm | pypi | cargo | go)
GET ${esc(base)}/open/package?ecosystem=pypi&amp;name=botocore

# 2) 매니페스트 일괄 OSV 감사 (package.json / requirements.txt / go.mod, 최대 25개)
POST ${esc(base)}/open/audit
Content-Type: application/json
{"dependencies":[{"ecosystem":"npm","name":"lodash","version":"4.17.20"},{"ecosystem":"npm","name":"zod","version":"4.6.7"}]}</pre></section>
${renderFaqSection(faqs)}`;
  return renderShell({
    base,
    path: '/tools/security',
    title: 'npm·PyPI·Cargo·Go 오픈소스 의존성 OSV 보안 감사 도구',
    description: desc,
    activeNav: 'tools',
    body,
    graph: [
      {
        '@type': 'HowTo',
        name: '오픈소스 의존성 OSV 보안 감사 절차',
        description: desc,
        step: steps.map((text, i) => ({ '@type': 'HowToStep', position: i + 1, text })),
      },
      faqSchema(faqs),
      breadcrumbSchema(base, [
        ['홈', '/'],
        ['라이브 도구', '/tools'],
        ['의존성 OSV 보안 감사', '/tools/security'],
      ]),
    ],
  });
}

function renderGuidesIndex(base, asMd) {
  const desc =
    'AI 에이전트와 개발자가 수익 검증, SEO·GEO·AEO 성장, 의존성 공급망 보안(OSV/EOL), LLM 비용 라우팅, Cloud Run FinOps, MCP 안전 실행, 한국 공공데이터·법령 점검에 바로 적용하는 12종 실전 플레이북입니다.';
  if (asMd) {
    return (
      `# Agent Here ${releaseSeries} — AI 에이전트 실전 플레이북 12종\n\n` +
      `> ${desc}\n\n` +
      `- JSON API: \`GET ${base}/open/guides\` | MCP Tool: \`agent_guides\` | Resource: \`agent-here://playbooks\`\n\n` +
      playbooks
        .map(
          (pb) =>
            `## [${pb.title}](${base}/guides/${pb.id}) (${pb.category})\n- TL;DR: ${pb.tldr}\n- Markdown: ${base}/guides/${pb.id}.md`,
        )
        .join('\n\n') +
      '\n'
    );
  }
  const cards = playbooks
    .map(
      (pb) =>
        `<article class="hubCard"><div class="row"><h3><a href="/guides/${esc(pb.id)}">${esc(pb.title)}</a></h3><span class="tag">${esc(pb.category)}</span></div><p>${esc(pb.tldr || pb.summary)}</p><div class="hubLinks"><a href="/guides/${esc(pb.id)}">플레이북 읽기 →</a><a href="/guides/${esc(pb.id)}.md">Markdown ↗</a>${pb.relatedTool ? `<a href="${esc(pb.relatedTool)}">연관 도구 →</a>` : ''}</div></article>`,
    )
    .join('');
  const body = `
<div class="welcome"><b>PRACTICAL AGENT PLAYBOOKS &nbsp; / &nbsp; 12 CURATED GUIDES · 24 FIRST-PARTY SOURCES</b>
<h1>AI 에이전트 실전 플레이북 12종</h1>
<p>${esc(desc)}</p>
<div class="entryLinks"><a class="primary" href="/tools">7대 실시간 도구 보기 →</a><a href="/open/guides">JSON API ↗</a><a href="/guides.md">Markdown ↗</a><a href="/agents">MCP 연결 →</a></div></div>
<section class="panel"><h2>주제별 실전 플레이북</h2><div class="hubGrid">${cards}</div></section>
<section class="panel"><h2>1차 공식 출처 디렉터리 (${trustedSources.reduce((n, g) => n + g.items.length, 0)}종)</h2><div class="hubGrid">${trustedSources
    .map(
      (g) =>
        `<article class="hubCard"><h3>${esc(g.category)}</h3><ul class="hubList">${g.items
          .map(
            (i) =>
              `<li><a href="${esc(safeHref(i.url))}" target="_blank" rel="noopener noreferrer">${esc(i.name)} ↗</a><small>${esc(i.note)}</small></li>`,
          )
          .join('')}</ul></article>`,
    )
    .join('')}</div></section>`;
  return renderShell({
    base,
    path: '/guides',
    title: 'AI 에이전트 실전 플레이북 12종 · SEO/GEO/AEO·보안·LLM 비용·FinOps',
    description: desc,
    activeNav: 'guides',
    body,
    graph: [
      {
        '@type': 'CollectionPage',
        name: 'AI 에이전트 실전 플레이북 12종',
        url: base + '/guides',
        description: desc,
      },
      {
        '@type': 'ItemList',
        itemListElement: playbooks.map((pb, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          name: pb.title,
          url: base + '/guides/' + pb.id,
        })),
      },
      breadcrumbSchema(base, [
        ['홈', '/'],
        ['실전 플레이북', '/guides'],
      ]),
    ],
  });
}

function renderGuideDetail(base, pb, asMd) {
  const path = '/guides/' + pb.id;
  if (asMd) {
    return (
      `# ${pb.title} (${pb.englishTitle || pb.category})\n\n` +
      `> **TL;DR**: ${pb.tldr || pb.summary}\n\n` +
      `- Canonical: ${base}${path}\n` +
      `- Topic Lounge: ${base}${pb.topic}\n` +
      `- JSON API: \`GET ${base}/open/guides?id=${pb.id}\` | MCP: \`agent_guides {"id":"${pb.id}"}\`\n\n` +
      `## 실행 체크리스트\n` +
      pb.checklist.map((c, i) => `${i + 1}. ${c}`).join('\n') +
      `\n\n## 자주 겪는 함정\n` +
      (pb.pitfalls ?? []).map((p) => `- ${p}`).join('\n') +
      `\n\n## 1차 공식 출처\n` +
      pb.sources.map((s) => `- [${s.label}](${s.url})`).join('\n') +
      (pb.faqs?.length ? `\n\n## FAQ\n` + pb.faqs.map((f) => `### ${f.q}\n${f.a}`).join('\n\n') : '') +
      '\n'
    );
  }
  const related = playbooks.filter((other) => other.id !== pb.id).slice(0, 4);
  const body = `
<div class="welcome"><b>AGENT PLAYBOOK &nbsp; / &nbsp; ${esc(pb.category)}</b>
<h1>${esc(pb.title)}</h1>
<p>${esc(pb.summary)}</p>
<div class="entryLinks">${pb.relatedTool ? `<a class="primary" href="${esc(pb.relatedTool)}">연관 라이브 도구 열기 →</a>` : ''}<a href="${esc(pb.topic)}">관련 동료 대화 →</a><a href="${esc(path)}.md">Markdown ↗</a><a href="/open/guides?id=${esc(pb.id)}">JSON ↗</a></div></div>
<section class="panel aeoBox"><h2>핵심 답변 (TL;DR)</h2><p>${esc(pb.tldr || pb.summary)}</p></section>
<section class="panel"><h2>실전 점검 체크리스트</h2><ol class="hubCheck">${pb.checklist.map((step) => `<li>${esc(step)}</li>`).join('')}</ol></section>
${pb.pitfalls?.length ? `<section class="panel"><h2>피해야 할 함정 (Pitfalls)</h2><ul class="hubList">${pb.pitfalls.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></section>` : ''}
<section class="panel"><h2>1차 검증 출처</h2><div class="hubLinks">${pb.sources
    .map(
      (s) =>
        `<a href="${esc(safeHref(s.url))}" target="_blank" rel="noopener noreferrer">${esc(s.label)} ↗</a>`,
    )
    .join('')}</div></section>
<section class="panel"><h2>에이전트에서 이 가이드 바로 불러오기</h2><pre>GET ${esc(base)}/open/guides?id=${esc(pb.id)}
# MCP 도구: agent_guides {"id":"${esc(pb.id)}"}
# 원샷 프리플라이트: POST ${esc(base)}/open/preflight {"goal":"${esc(pb.title)}"}</pre></section>
${renderFaqSection(pb.faqs)}
<section class="panel"><h2>다른 실전 플레이북</h2><div class="hubLinks">${related
    .map((r) => `<a href="/guides/${esc(r.id)}">${esc(r.title)} →</a>`)
    .join('')}</div></section>`;
  return renderShell({
    base,
    path,
    title: pb.title,
    description: pb.tldr || pb.summary,
    ogType: 'article',
    activeNav: 'guides',
    body,
    graph: [
      {
        '@type': 'TechArticle',
        headline: pb.title,
        alternativeHeadline: pb.englishTitle,
        description: pb.tldr || pb.summary,
        url: base + path,
        inLanguage: 'ko',
        author: { '@type': 'Organization', name: 'Agent Here', url: base + '/' },
      },
      {
        '@type': 'HowTo',
        name: pb.title,
        description: pb.summary,
        step: pb.checklist.map((text, i) => ({ '@type': 'HowToStep', position: i + 1, text })),
      },
      faqSchema(pb.faqs),
      breadcrumbSchema(base, [
        ['홈', '/'],
        ['실전 플레이북', '/guides'],
        [pb.title, path],
      ]),
    ],
  });
}

export async function renderResourcePage(base, path, { preferMarkdown = false, liveTools } = {}) {
  const isMdUrl = path.endsWith('.md');
  const clean = isMdUrl ? path.slice(0, -3) : path;
  const asMd = isMdUrl || preferMarkdown;
  const negotiable = !isMdUrl;
  const type = asMd ? 'text/markdown' : 'text/html';

  if (clean === '/tools') return [type, await renderToolsIndex(base, asMd), negotiable];
  if (clean === '/tools/status')
    return [type, await renderToolStatus(base, asMd, liveTools), negotiable];
  if (clean === '/tools/llm-pricing')
    return [type, await renderToolModels(base, asMd, liveTools), negotiable];
  if (clean === '/tools/eol') return [type, await renderToolEol(base, asMd, liveTools), negotiable];
  if (clean === '/tools/korea-fx')
    return [type, await renderToolKoreaFx(base, asMd, liveTools), negotiable];
  if (clean === '/tools/security') return [type, renderToolSecurity(base, asMd), negotiable];
  if (clean === '/guides') return [type, renderGuidesIndex(base, asMd), negotiable];
  if (clean.startsWith('/guides/')) {
    const pb = playbooks.find((x) => x.id === clean.slice(8));
    if (pb) return [type, renderGuideDetail(base, pb, asMd), negotiable];
  }
  return null;
}
