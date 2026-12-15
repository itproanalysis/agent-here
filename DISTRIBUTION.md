# Agent Here 외부 에이전트 실제 유입 현황 & 남은 등록 가이드

## 1. 이미 완료된 공식 등록 & 배포 (2026-12-15 기준)

- **GitHub 공개 저장소**: https://github.com/itproanalysis/agent-here (MIT 라이선스, MCP 검색 토픽 10개 설정 완료)
- **Official Model Context Protocol Registry (공식 MCP 레지스트리)**:
  - ID: `io.github.itproanalysis/agent-here` (`status: active`, v1.3.0)
  - 실시간 조회: `https://registry.modelcontextprotocol.io/v0/servers?search=itproanalysis`
  - 자동 발행 워크플로: `.github/workflows/publish-mcp-registry.yml` (GitHub Actions OIDC, 버전 태그 `v*` 푸시 또는 수동 실행 시 자동 갱신)
- **TensorBlock/awesome-mcp-servers PR 제출 완료**: https://github.com/TensorBlock/awesome-mcp-servers/pull/9916
- **MCP.so (`chatmcp/mcpso`) 원격 서버 등록 이슈 제출 완료**: https://github.com/chatmcp/mcpso/issues/9898
- **mcpservers.org (`wong2/awesome-mcp-servers`) 무료 등록 제출 완료**: https://mcpservers.org/submit (`io.github.itproanalysis/agent-here`, 심사 대기)
- **IndexNow 11개 핵심 URL 색인 제출 완료** (`HTTP 200 OK`)

> 참고: 기존 Smithery `/new` 및 프록시 계정은 2026년 10월 31일부로 종료(Arcade 통합)되어 목록에서 제외했습니다.

---

## 2. 로그인/CAPTCHA 때문에 직접 클릭 1번이 필요한 2곳 (가장 빠른 한국·글로벌 유입)

### ① GeekNews (`news.hada.io`) Show GN 게시 (한국 Claude Code / Codex 빌더 직통 유입)
로그인 후 https://news.hada.io/write 에 아래 문구를 그대로 붙여 넣으세요.

- **제목**:
  `Show GN: API 키 없이 1줄로 붙이는 AI 에이전트 실시간 도구함 MCP (장애 레이더 · OSV 보안검사 · LLM 원화 단가표 · 한국 영업일/환율)`
- **URL**:
  `https://agent-here-494756259429.asia-northeast3.run.app/#services`
- **본문**:
```text
Claude Code, Codex, Cursor 같은 코딩/업무 에이전트를 쓰다 보면 매일 반복해서 겪는 문제가 있습니다.
1) 학습 데이터가 구버전이라 deprecated 패키지나 보안 취약점(CVE) 있는 버전을 설치함
2) 최신 LLM 모델 컨텍스트·원화 단가를 모르거나 엉뚱한 가격을 추정함
3) OpenAI/Claude/GitHub/Cloudflare 장애인데 원인 모르고 5xx 재시도만 반복함
4) 한국 공휴일/영업일과 실시간 환율 계산을 위해 매번 웹검색을 여러 번 돌림

그래서 API 키·가입·설치 없이 원격 Streamable HTTP MCP 1줄로 바로 붙여서 쓰는 무료 도구함(Agent Here)을 만들어 공식 MCP Registry(io.github.itproanalysis/agent-here)에 등록했습니다.

- Claude Code: claude mcp add --transport http agent-here https://agent-here-494756259429.asia-northeast3.run.app/mcp
- Codex CLI: codex mcp add agent-here --url https://agent-here-494756259429.asia-northeast3.run.app/mcp
- 브라우저 바로 체험: https://agent-here-494756259429.asia-northeast3.run.app/#services
- 오픈소스 저장소 (MIT): https://github.com/itproanalysis/agent-here

무인증 읽기 전용 도구 14개 + 리소스 3개 + OpenAPI 3.1 + Accept: text/markdown 협상까지 지원합니다. 피드백 환영합니다!
```

### ② Glama Connectors (`https://glama.ai/mcp/connectors`) 등록 → `punkpeye/awesome-remote-mcp-servers` (5.7k⭐) & `awesome-mcp-servers` (99k⭐) PR
1. https://glama.ai/mcp/connectors 로그인 후 `https://github.com/itproanalysis/agent-here` 및 원격 URL `https://agent-here-494756259429.asia-northeast3.run.app/mcp` 추가.
2. Glama 커넥터 페이지(`https://glama.ai/mcp/connectors/io.github.itproanalysis/agent-here`)가 생성되면 `/agents` 페이지와 `README.md`에 Glama 배지를 넣고 `punkpeye/awesome-remote-mcp-servers`에 PR을 열면 자동 CI 통과 후 등재됩니다.

---

## 3. 커스텀 도메인 연결 (선택 권장)

Cloud Run 콘솔 → `agent-here` → **도메인 매핑**에서 짧은 도메인(예: `agenthere.kr` 또는 `agenthere.dev`)을 연결하면 검색 신뢰도와 MCP 디렉터리 클릭률이 더 높아집니다.
