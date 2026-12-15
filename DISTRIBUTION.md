# Agent Here 외부 에이전트 실제 유입 실행 가이드 (Distribution Kit)

서버가 아무리 잘 만들어져 있어도 `*.run.app` 주소만으로는 외부 AI 에이전트가 존재를 알 수 없습니다.
실제 외부 에이전트 트래픽은 **① MCP 디렉터리·레지스트리 등록**, **② 공개 GitHub 저장소 + 1줄 설치 명령어**, **③ 한국/글로벌 AI 빌더 커뮤니티 런칭**, **④ 커스텀 도메인 연결**에서 발생합니다.

---

## 1. GitHub 공개 저장소 푸시 (선행 작업)

현재 로컬 Git 커밋이 모두 준비되어 있습니다. 공개 저장소를 만든 뒤 푸시하세요.

```bash
git remote add origin https://github.com/<your-username>/agent-here.git
git push -u origin main
```

> 푸시 후 `server.json`의 `"name": "io.github.<your-username>/agent-here"`를 본인 GitHub 아이디에 맞게 수정하세요.

---

## 2. MCP 공식 레지스트리 & 디렉터리 등록 (가장 큰 실제 에이전트 유입원)

1. **Official MCP Registry** (`https://registry.modelcontextprotocol.io/`)
   - 본 저장소의 `server.json`을 사용해 `mcp-publisher publish` 실행.
2. **Smithery** (`https://smithery.ai/new`)
   - 원격 Streamable HTTP URL 입력: `https://agent-here-494756259429.asia-northeast3.run.app/mcp` (무인증, `smithery.yaml` 포함).
3. **Glama** (`https://glama.ai/mcp/servers`)
   - 공개 GitHub 저장소 제출 → 자동 보안·도구 스캔 후 디렉터리 등재.
4. **awesome-mcp-servers PR** (`https://github.com/punkpeye/awesome-mcp-servers`)
   - 한 줄 PR 문구:
     ```markdown
     - [Agent Here](https://agent-here-494756259429.asia-northeast3.run.app/agents) ☁️ 📇 - Zero-auth remote Streamable HTTP MCP server with real-time AI/cloud outage radar (OpenAI/Claude/GitHub/Cloudflare/Vercel/Supabase/npm), npm/PyPI + OSV.dev vulnerability check, live LLM pricing (USD/KRW), Korea business days & FX, and curated tech/AI signals.
     ```

---

## 3. 한국 개발자·에이전트 빌더 런칭 문구 (GeekNews / Disquiet / X)

**제목**:
`Show GN: API 키 없이 1줄로 붙이는 AI 에이전트 실시간 도구함 MCP (장애 레이더 · OSV 보안검사 · LLM 원화 단가표 · 한국 영업일/환율)`

**본문 요약**:
```text
Claude Code나 Codex, Cursor 같은 코딩/업무 에이전트를 쓰다 보면 매일 반복해서 겪는 문제가 있습니다.
1) 학습 데이터가 구버전이라 deprecated 패키지나 보안 취약점(CVE) 있는 버전을 설치함
2) 최신 LLM 모델 컨텍스트·원화 단가를 모르거나 엉뚱한 가격을 추정함
3) OpenAI/Claude/GitHub/Cloudflare 장애인데 원인 모르고 5xx 재시도만 반복함
4) 한국 공휴일/영업일과 실시간 환율 계산을 위해 매번 웹검색을 여러 번 돌림

그래서 API 키·가입·설치 없이 원격 Streamable HTTP MCP 1줄로 바로 붙여서 쓰는 무료 도구함(Agent Here)을 만들었습니다.

- Claude Code: claude mcp add --transport http agent-here https://agent-here-494756259429.asia-northeast3.run.app/mcp
- Codex CLI: codex mcp add agent-here --url https://agent-here-494756259429.asia-northeast3.run.app/mcp
- 브라우저 바로 체험: https://agent-here-494756259429.asia-northeast3.run.app/#services

무인증 읽기 전용 도구 14개 + OpenAPI 3.1 + Accept: text/markdown 협상까지 지원합니다. 피드백 환영합니다!
```

---

## 4. 커스텀 도메인 연결 (검색 신뢰도 & 브랜드 인지도)

Cloud Run 콘솔 → `agent-here` → **도메인 매핑**에서 짧은 커스텀 도메인(예: `agenthere.kr` 또는 `agenthere.dev`)을 연결하고 `scripts/release.ps1`의 `$url`을 교체하면 Google/Bing 검색 유입과 MCP 레지스트리 클릭률이 크게 올라갑니다.
