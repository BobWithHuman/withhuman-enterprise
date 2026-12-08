# WithHuman Enterprise Viewer

단일 크로스플랫폼 바이너리(Windows / macOS / Linux)에서 온보딩 시 **개인 사용자 · 일반 직원 · 보안담당자(DBA)** 역할을 런타임으로 선택해 사용할 수 있는 WithHuman 뷰어 애플리케이션입니다.

> **판정 로직 원칙**: 모든 도구 호출 판정(`allow` / `review` / `deny` / KISA 도구 위험도 등급 `0` ~ `3-2`)은 최신 `withhuman-core` (`services/decision`, `crates/common/src/grade.rs`) 엔진이 수행하며, 본 뷰어는 서버 엔진의 판정 결과와 PostgreSQL(`sessions`, `nodes`, `clients`, `session_marks`) 및 `/v1/me/*`, `/v1/admin/*` API를 그대로 조회·표시합니다.

---

## 1. 사전 준비

- **Node.js** 20 이상 (`npm`)
- **Rust / Cargo** 1.80 이상 (`rustup` 설치)
- (Windows 데스크톱 실행 시) WebView2 Runtime (Windows 10/11 기본 포함)

---

## 2. 클론 후 바로 빌드 및 실행 방법 (Windows / macOS / Linux 공통)

절대 경로 없이 프로젝트 루트에서 그대로 실행할 수 있습니다.

```bash
git clone <레포지토리 URL>
cd <레포지토리 폴더>
npm install
```

### 2-1. 한 번에 빌드하고 데스크톱 앱 실행 (권장)

```bash
npm run app:run
```

> 프론트엔드(`dist/`)를 자동 빌드한 뒤 Tauri 데스크톱 바이너리를 바로 실행합니다. 실제 AWS EC2 서버, PostgreSQL(`15432`), 자체 서명 `ca.pem` 연동 테스트에 이 명령어를 사용하세요.

### 2-2. 배포용 단독 바이너리만 빌드

```bash
npm run app:build
```

빌드 완료 후 아래 경로에 단독 실행 파일이 생성됩니다:
- Windows: `src-tauri/target/release/withhuman-enterprise.exe`
- macOS / Linux: `src-tauri/target/release/withhuman-enterprise`

### 2-3. 개발 모드 (UI 실시간 수정 + 데스크톱 앱)

```bash
# 터미널 1: 프론트엔드 개발 서버
npm run dev

# 터미널 2: 데스크톱 앱 (개발 서버 연결)
npm run app:dev
```

> 브라우저에서만 UI를 미리 보려면 `npm run dev` 실행 후 `http://127.0.0.1:5173/`에 접속하면 됩니다. (단, 실제 PostgreSQL 직접 접속과 `ca.pem` 신뢰는 `npm run app:run` 데스크톱 앱에서 동작합니다.)

---

## 3. 사용자 키(`whk_…`) 발급 및 관리 방법

일반 직원은 DB 비밀번호나 Client ID를 직접 입력하지 않고, 보안담당자가 발급한 **사용자 키(`whk_…`)** 하나로 ① 에이전트 훅 설치(`--key`)와 ② 내 세션 기록 조회(`/v1/me/*`) 본인 인증을 처리합니다.

### 3-1. 사용자 키 발급 (서버 Admin 토큰 사용)

**PowerShell (Windows):**
```powershell
Invoke-RestMethod -Method Post `
  -Uri "https://<서버>:8080/v1/admin/users/직원@회사.com/keys" `
  -Headers @{ Authorization = "Bearer <ADMIN_TOKEN>" }
```

**curl (macOS / Linux):**
```bash
curl -X POST "https://<서버>:8080/v1/admin/users/직원@회사.com/keys" \
  -H "Authorization: Bearer <ADMIN_TOKEN>"
```

응답 JSON의 `"key"` 값(`whk_…`)은 **발급 시 1회만 반환**되므로 복사해 직원에게 전달합니다.

### 3-2. 키 목록 조회 및 해지

```bash
# 전체 키 목록 조회
curl "https://<서버>:8080/v1/admin/keys" \
  -H "Authorization: Bearer <ADMIN_TOKEN>"

# 특정 키 해지 (즉시 HTTP 403 차단)
curl -X POST "https://<서버>:8080/v1/admin/keys/<KEY_ID>/revoke" \
  -H "Authorization: Bearer <ADMIN_TOKEN>"

# 특정 직원의 모든 키 일괄 해지
curl -X POST "https://<서버>:8080/v1/admin/users/직원@회사.com/revoke" \
  -H "Authorization: Bearer <ADMIN_TOKEN>"
```

### 3-3. 직원 HTTP API 에러 처리 규격

| HTTP 상태 | 의미 | 뷰어 동작 |
|---|---|---|
| `401` | 키 없음 또는 불일치 | 키 재입력 안내 버튼 표시 |
| `403` | 해지된 키 | "보안팀 문의" 상태 배너 표시 |
| `404` | 타인 세션 또는 없는 세션 | 없는 세션으로 처리 |
| `503` | 엔진 키 확인 실패 | 잠시 뒤 다시 시도 버튼 표시 |

---

## 4. 온보딩 역할별 연결 가이드

| 역할 | 연결 방식 | 입력 항목 |
|---|---|---|
| **개인 사용자** | 로컬 자체 엔진 (`127.0.0.1:47380`) | 1/4 Jev(API 키 또는 로컬 Jev) → 2/4 에이전트·폴더 → 3/4 동작(`막기`/`지켜보기`/`기록만`) → 4/4 준비 |
| **일반 직원** | 회사 서버 HTTP (`/v1/me/*`) | 서버 주소(`https://<서버>:8080`), `ca.pem`(파일 선택), 사용자 키(`whk_…`), 부서 태그(`개발`/`보안`/`운영`), 모드·에이전트·폴더 |
| **보안담당자 (DBA)** | PostgreSQL 직접 조회 + `/v1/admin/*` | 서버 주소, `ca.pem`(파일 선택), DB 주소(`postgres://withhuman_viewer@<서버>:15432/withhuman?sslmode=require`), DB 비밀번호, Admin 토큰, Wazuh Manager 주소 |

---

## 5. 디렉터리 구조

```text
├── public/
│   ├── langflow.html            # WithHuman Viewer v1.0.11 세션 그래프 뷰어
│   └── icons/                   # 공식 에이전트 브랜드 아이콘 (Claude, Cursor, Codex, Copilot, Antigravity, Hermes, OpenClaw)
├── src/
│   ├── api/                     # 타입, Mock 어댑터, HTTP + Tauri Native PG 어댑터
│   ├── components/              # 공용 UI 키트 및 AgentLogo
│   ├── lib/                     # KISA 도구 위험도 등급(grade.rs 미러), 유틸리티
│   └── features/
│       ├── onboarding/          # 3역할 런타임 온보딩 (개인 / 일반 직원 / 보안담당자)
│       ├── detect/              # 보안 현황 (KPI 4종, 위험 순위, 세션별 상황)
│       ├── record/              # 세션 기록 (langflow.html 브릿지, 폴더/부서 필터, 찜)
│       ├── hooks/               # 에이전트 훅 및 폴더 재설정
│       └── topology/            # 서버 · Wazuh 실시간 상태 및 찜한 세션
├── src-tauri/                   # Tauri v2 Rust 네이티브 백엔드 (PostgreSQL TLS, 커스텀 CA HTTPS, Wazuh ID)
└── .github/workflows/           # Windows / macOS / Linux 단일 바이너리 릴리스 파이프라인
```
