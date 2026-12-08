# WithHuman Enterprise

단일 크로스플랫폼 데스크톱 뷰어(Windows / macOS / Linux)에서 온보딩 시 **보안담당자(DBA) · 일반 직원 · 개인 사용자** 역할을 선택해 회사 중앙 서버(`withhuman-server`)와 연동하는 기업용 WithHuman 배포 저장소입니다.

- **최신 릴리스 다운로드 (서버 번들 · 뷰어 앱 · 파일럿 스크립트)**: [Releases (`latest`)](https://github.com/BobWithHuman/withhuman-enterprise/releases/latest)
- **회사 서버 설치 · 운영 가이드 (인프라/보안담당자용, 금융권 사내망 · GPU 로컬 Jev · Wazuh · 에이전트 설치 프롬프트 포함)**: [docs/mentor-deployment-guide.md](docs/mentor-deployment-guide.md)
- **일반 직원 1분 설치 · 사용 가이드**: 아래 [0절](#0-일반-직원용-빠른-시작-배포된-앱-설치-및-사용)
- **서버 엔진 소스 코드**: [`BobWithHuman/withhuman-core` (`feat/server-binary`)](https://github.com/BobWithHuman/withhuman-core/tree/feat/server-binary)

> **판정 로직 원칙**: 모든 도구 호출 판정(`allow` / `review` / `deny` / KISA 도구 위험도 등급 `0` ~ `3-2`)은 `withhuman-core` (`services/decision`, `crates/common/src/grade.rs`) 엔진이 수행하며, 본 뷰어는 서버 엔진의 판정 결과와 PostgreSQL(`sessions`, `nodes`, `clients`, `edr_devices`, `session_marks`) 및 `/v1/me/*`, `/v1/admin/*` API를 그대로 조회·표시합니다.

---

## 0. 일반 직원용 빠른 시작 (배포된 앱 설치 및 사용)

배포된 실행 파일(`withhuman-enterprise.exe` 등)을 전달받은 **일반 직원**은 별도 빌드나 DB 비밀번호 없이 아래 4단계만 따라 하면 됩니다.

1. **사전 준비물 확인 (보안팀 전달)**:
   - 뷰어 실행 파일, 회사 서버 주소(`https://<서버>:8080`), 본인 전용 키(`whk_...`)
   - *(자체 CA 환경이고 사내 배포로 아직 미등록 시만)* `ca.pem` 파일 → Windows PowerShell에서 `certutil -user -addstore -f Root .\ca.pem` 1회 실행 (Claude Code 사용 시 `NODE_EXTRA_CA_CERTS=<ca.pem 경로>` 추가)
2. **앱 실행 및 본인 키 인증**:
   - 뷰어 앱을 실행하고 역할에서 **일반 직원**을 선택합니다.
   - 서버 주소(`https://<서버>:8080`)와 본인 키(`whk_...`)를 입력한 뒤 **키 확인**을 누릅니다.
3. **에이전트 훅 자동 설치**:
   - 사용 중인 AI 에이전트(Claude Code, Codex, Cursor 등)를 선택하고 **내 세션 열기**를 누르면 훅 설치와 기기 등록이 자동으로 끝납니다. (모든 프로젝트에 적용하려면 폴더 칸은 비워 둡니다.)
4. **평소처럼 사용 및 기록 확인**:
   - 열려 있던 터미널이나 IDE를 한 번 다시 연 뒤 AI 에이전트를 사용합니다. (Codex는 첫 실행 시 `/hooks`에서 WithHuman 훅 신뢰 1회 필요)
   - 앱의 **내 세션 기록** 탭에서 본인 세션의 허용·검토·차단 이력만 실시간으로 확인합니다. 훅 재설치·상태 확인은 좌측 **에이전트 훅** 탭에서 처리합니다.

---

## 1. 사전 준비 (소스에서 직접 빌드할 때)

- **Node.js** 20 이상 (`npm`)
- **Rust / Cargo** 1.80 이상 (`rustup` 설치)
- (Windows 데스크톱 실행 시) WebView2 Runtime (Windows 10/11 기본 포함)

---

## 2. 처음부터 끝까지 따라 하는 전체 빌드 · 실행 가이드 (A to Z)

처음 보는 사람도 아래 순서대로 복사·붙여넣기만 하면 **중앙 서버 설치 → 뷰어 빌드 → 보안담당자/일반 직원 연동**까지 한 번에 끝낼 수 있습니다.

### 2-0. 중앙 서버(`withhuman-server` + Wazuh) 준비 (Linux Ubuntu 22.04/24.04)

#### 방법 A: 릴리스 패키지(tar.gz)로 설치 (권장)
1. `BobWithHuman/withhuman-core` 릴리스(또는 Actions 아티팩트)에서 `withhuman-server-linux-x86_64.tar.gz`와 `.sha256`을 서버에 내려받습니다.
2. 서버에서 압축을 풀고 설치 스크립트를 실행합니다:
   ```bash
   sha256sum -c withhuman-server-linux-x86_64.tar.gz.sha256
   tar xzf withhuman-server-linux-x86_64.tar.gz

   # (1) TypeSafe Jev API 사용 시 — 실행 후 Jev URL은 Enter, API 키 입력
   sudo ./install.sh --with-wazuh --public-name <서버 IP 또는 도메인>

   # (2) 로컬 Jev 서버(Ollaya 등 POST /v1/systemone 호환 서버) 사용 시
   sudo ./install.sh --with-wazuh --public-name <서버 IP 또는 도메인> \
     --jev-url http://127.0.0.1:<로컬Jev포트> --jev-model <모델명>
   ```
   > **참고**: 회사에 이미 공인/사내 인증서가 있으면 `--cert <cert.pem> --key <key.pem>`을 넘기면 자체 서명 CA 없이 바로 동작합니다.
   > **폐쇄망**: 인터넷이 없으면 연결된 PC에서 `wazuh-manager_4.14.x-1_amd64.deb`를 받아 두고 `sudo ./install.sh --wazuh-package /경로/wazuh-manager_4.14.x-1_amd64.deb ...`로 설치합니다(서버에 curl, jq, gpg는 미리 깔려 있어야 합니다).
   > **Admin API 허용 주소**: `/v1/admin/*`은 기본으로 서버 자신(loopback)에서만 열립니다. 보안담당자 PC 주소를 `--admin-from 10.0.0.5`(쉼표로 여러 개)로 넣거나 SSH 터널로 접속하세요. 관리자 호출은 `journalctl -u withhuman-server | grep withhuman::audit`로 확인합니다.
   > **업그레이드**: 새 버전을 받아 `sudo ./install.sh`만 다시 실행하면 기존 비밀번호·인증서·Wazuh 설정은 유지되고 바이너리만 교체·재시작됩니다.
3. 설치가 끝나면 화면에 출력되는 **Collector 주소, PostgreSQL 주소, viewer 비밀번호, admin 토큰, Wazuh 에이전트 등록 비밀번호, CA 파일(`/etc/withhuman/tls/ca.pem`)**을 복사해 둡니다. Wazuh 에이전트는 이 등록 비밀번호가 있어야 서버에 붙습니다:
   ```bash
   # Linux (Debian/Ubuntu)
   sudo WAZUH_MANAGER='<서버>' WAZUH_REGISTRATION_PASSWORD='<비밀번호>' apt-get install -y wazuh-agent=4.14.*
   # Windows (관리자 PowerShell)
   msiexec.exe /i wazuh-agent-4.14.x.msi /q WAZUH_MANAGER='<서버>' WAZUH_REGISTRATION_PASSWORD='<비밀번호>'
   ```
   서버 인증서는 `sudo ./install.sh --renew-cert`로 보관된 CA에서 다시 발급할 수 있고, PC에서 바꿀 것은 없습니다. CA는 서버 자신의 이름으로만 제한됩니다.
4. 방화벽에서 **TCP `8080`, `15432`, `1514`, `1515`**만 열고, `55000`(Wazuh API) · `8081` · `8082` · `9000`은 닫아 둡니다.

#### 방법 B: 소스에서 직접 Linux 서버 패키지 빌드하기
`withhuman-core`(`feat/server-binary` 브랜치)에서 Rust `stable`(1.94+)로 직접 빌드할 수 있습니다:
```bash
POSTGRESQL_VERSION="=16.16.0" GITHUB_TOKEN="<GitHub토큰>" \
  cargo build --locked -p withhuman-server --release --features bundled
```
빌드된 `target/release/withhuman-server`와 `deploy/server/{install.sh,wazuh.sh,withhuman-server.service,server.env.example}`를 한 폴더에 넣고 위와 동일하게 `sudo ./install.sh`를 실행합니다.

---

### 2-1. (사내망 자체 서명 인증서 사용 시) PC에 `ca.pem` 1회 신뢰 등록

공인 인증서(`--cert`/`--key` 또는 Caddy)를 쓰면 **이 단계는 건너뜁니다.**
사내망 프라이빗 IP 등 자체 서명 인증서라면 서버의 `/etc/withhuman/tls/ca.pem`을 사용자 PC로 복사해 한 번만 OS에 등록합니다(Wazuh 에이전트 배포 스크립트에 같이 넣으면 직원이 따로 할 일이 없습니다):

* **Windows (PowerShell)**:
  ```powershell
  certutil -user -addstore Root ca.pem
  # 관리자 권한 배포 시(팝업 없음): certutil -addstore -f Root ca.pem
  ```
* **macOS**:
  ```bash
  sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain ca.pem
  ```
* **Linux (Ubuntu/Debian)**:
  ```bash
  sudo cp ca.pem /usr/local/share/ca-certificates/withhuman-ca.crt && sudo update-ca-certificates
  ```

---

### 2-2. 뷰어 앱 클론, 빌드 및 실행 (Windows / macOS / Linux 공통)

절대 경로 없이 프로젝트 루트에서 그대로 실행할 수 있습니다.

```bash
git clone https://github.com/BobWithHuman/withhuman-enterprise.git
cd withhuman-enterprise
npm install
```

#### 한 번에 빌드하고 데스크톱 앱 실행 (권장)

```bash
npm run app:run
```

> 프론트엔드(`dist/`)를 자동 빌드한 뒤 Tauri 데스크톱 바이너리를 바로 실행합니다. 실제 중앙 서버, PostgreSQL(`15432`), 자체 서명 `ca.pem` 연동 테스트에 이 명령어를 사용하세요.

#### 배포용 단독 바이너리만 빌드

```bash
npm run app:build
```

빌드 완료 후 아래 경로에 단독 실행 파일이 생성됩니다:
- Windows: `src-tauri/target/release/withhuman-enterprise.exe`
- macOS / Linux: `src-tauri/target/release/withhuman-enterprise`

#### 개발 모드 (UI 실시간 수정 + 데스크톱 앱)

```bash
# 터미널 1: 프론트엔드 개발 서버
npm run dev

# 터미널 2: 데스크톱 앱 (개발 서버 연결)
npm run app:dev
```

---

### 2-3. 처음 실행 후 테스트 순서 (보안담당자 → 일반 직원 → 확인)

1. **보안담당자(DBA) 온보딩**:
   - 역할에서 **보안담당자 (DBA)** 선택
   - 서버 주소(`https://<서버>:8080`), DB 주소(`postgres://withhuman_viewer@<서버>:15432/withhuman?sslmode=verify-full`), DB 비밀번호, Admin 토큰, (자체 서명 시 `파일 선택` 버튼으로 `ca.pem` 로드) 입력. 앱은 TLS가 안 되면 평문으로 붙지 않고 오류를 냅니다. 주소에 `&sslrootcert=<ca.pem 경로>`를 붙이면 그 CA만 믿고, 사내 CA가 OS에 깔려 있거나 자체 인증서를 쓰면 `&sslrootcert=system`을 붙입니다 → **연결 확인** 클릭
   - 진입 후 **키 관리** 탭에서 테스트할 직원 이메일(예: `me@company.com`)로 **사용자 키(`whk_…`) 발급** 후 복사
2. **일반 직원 온보딩 & 훅 설치**:
   - 좌측 하단 **역할 · 온보딩 전환** → **일반 직원** 선택
   - 서버 주소(`https://<서버>:8080`), 발급받은 `whk_…` 키 입력 → **키 확인** 통과
   - 사용할 에이전트(예: Claude Code, Codex 등) 선택(전체 폴더 적용 시 폴더 칸 비워 두기) → **내 세션 열기** 클릭(자동으로 훅 설치 및 서버 기기 등록)
   - *(Codex 사용 시 처음 1회 Codex 안에서 `/hooks` → WithHuman 훅 신뢰 필요)*
3. **동작 확인**:
   - 에이전트(Codex / Claude Code 등)에서 아무 명령 1번 실행
   - **일반 직원 화면**: 새로고침 → **자기 세션과 판정 결과만** 표시됨 (타인 세션은 서버에서 404 차단)
   - **보안담당자 화면**: **기록 · 전체 세션**에서 전체 직원 세션 확인, **자산 인벤토리**에서 등록된 PC와 Wazuh 매칭 상태 확인

---

## 3. 사용자 키(`whk_…`) 발급 및 관리 방법 (CLI)

일반 직원은 DB 비밀번호나 Client ID를 직접 입력하지 않고, 보안담당자가 발급한 **사용자 키(`whk_…`)** 하나로 ① 에이전트 훅 설치(`--key`)와 ② 내 세션 기록 조회(`/v1/me/*`) 본인 인증을 처리합니다.

### 3-1. 사용자 키 발급 (서버 Admin 토큰 사용)

> 서버 관리 API의 모든 `POST` 요청은 `Content-Type: application/json`과 JSON 본문(`{}`)이 필요합니다.

**PowerShell (Windows):**
```powershell
Invoke-RestMethod -Method Post `
  -Uri "https://<서버>:8080/v1/admin/users/직원@회사.com/keys" `
  -Headers @{ Authorization = "Bearer <ADMIN_TOKEN>" } `
  -ContentType "application/json" -Body "{}"
```

**curl (macOS / Linux):**
```bash
curl -X POST "https://<서버>:8080/v1/admin/users/직원@회사.com/keys" \
  -H "Authorization: Bearer <ADMIN_TOKEN>" \
  -H "Content-Type: application/json" -d '{}'
```

응답 JSON의 `"key"` 값(`whk_…`)은 **발급 시 1회만 반환**되므로 복사해 직원에게 전달합니다.

### 3-2. 키 목록 조회 및 해지

```bash
# 전체 키 목록 조회
curl "https://<서버>:8080/v1/admin/keys" \
  -H "Authorization: Bearer <ADMIN_TOKEN>"

# 특정 키 해지 (즉시 HTTP 403 차단)
curl -X POST "https://<서버>:8080/v1/admin/keys/<KEY_ID>/revoke" \
  -H "Authorization: Bearer <ADMIN_TOKEN>" \
  -H "Content-Type: application/json" -d '{}'

# 특정 직원의 모든 키 일괄 해지
curl -X POST "https://<서버>:8080/v1/admin/users/직원@회사.com/revoke" \
  -H "Authorization: Bearer <ADMIN_TOKEN>" \
  -H "Content-Type: application/json" -d '{}'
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
| **보안담당자 (DBA)** | PostgreSQL 직접 조회 + `/v1/admin/*` | 서버 주소, `ca.pem`(파일 선택), DB 주소(`postgres://withhuman_viewer@<서버>:15432/withhuman?sslmode=verify-full`), DB 비밀번호, Admin 토큰, Wazuh Manager 주소 |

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
