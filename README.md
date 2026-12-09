# WithHuman Enterprise

회사 안에서 AI 코딩 에이전트(Claude Code, Codex, Cursor 등)의 도구 호출을 중앙 서버 한 대에 모아 판정하고 기록하는 기업용 WithHuman 배포 저장소입니다. 이 저장소에는 데스크톱 앱(Windows / macOS / Linux)이 들어 있습니다. 앱을 처음 열 때 **보안담당자**, **일반 직원**, **개인 사용자** 중 하나를 골라 회사 서버(`withhuman-server`)에 연결합니다. 이 문서는 회사에서 쓰는 앞의 두 역할만 다룹니다.

## 파일럿만 할 때

파일럿에는 **이 저장소 하나만** 있으면 됩니다. 필요한 파일은 모두 이 저장소의 릴리스에 있습니다. 자세한 순서는 [docs/pilot-guide.md](docs/pilot-guide.md)에 있습니다.

**1. 서버 (Ubuntu x86_64, 한 번)**: [v1.0.3](https://github.com/BobWithHuman/withhuman-enterprise/releases/tag/v1.0.3)의 `withhuman-pilot-kit.zip`을 받아서

```bash
python3 -m zipfile -e withhuman-pilot-kit.zip .
sudo bash withhuman-pilot/server-setup.sh --public-name <서버 IP 또는 DNS>
```

로컬 Jev(Ollaya + `winnow:e4b`), 엔진, Wazuh 매니저, Jev 예열·점검, 직원용 zip까지 한 번에 만듭니다. 끝에 admin token, viewer password, `~/withhuman-pilot.zip`(직원용), `~/withhuman-ca.pem`(보안담당자 앱용)이 나옵니다. 방화벽은 TCP 8080, 15432, 1514, 1515를 엽니다.

**2. 직원 키 발급 (서버에서, 한 사람당 한 번)**

```bash
curl -fsS --cacert ~/withhuman-ca.pem -X POST "https://<서버>:8080/v1/admin/users/<직원 이메일>/keys" \
  -H "Authorization: Bearer <admin token>" -H "Content-Type: application/json" -d '{}'
```

**3. 직원 PC**: `withhuman-pilot.zip`을 풀고 그 폴더에서

| OS | 명령 |
| --- | --- |
| macOS / Linux | `bash install.sh --key whk_...` |
| Windows | `powershell -ExecutionPolicy Bypass -File .\install.ps1 -Key whk_...` |

다른 에이전트도 걸려면 `--agent claude,codex,cursor`(Windows는 `-Agent`)를 붙입니다. 지울 때는 `bash install.sh --uninstall --remove-wazuh`, Windows는 설정 > 앱 > WithHuman 파일럿 > 제거입니다.

**4. 보안담당자 PC**: v1.0.3의 앱 `WithHuman.Enterprise_1.0.13_*`을 설치하고 **보안담당자**로 서버 주소, `withhuman-ca.pem`, viewer password, admin token을 넣습니다. macOS는 처음 열 때 로컬 네트워크 접근을 **허용**합니다.

| 저장소 | 역할 | 파일럿에 필요? |
| --- | --- | --- |
| `withhuman-enterprise` (여기) | 앱, 직원 PC 설치 스크립트(`pilot/`), 서버 바이너리 릴리스 | 예 |
| `withhuman-core` | 엔진 원본 코드 | 아니요 (엔진을 고쳐 다시 빌드할 때만) |
| `withhuman-viewer` | 개인 사용자 앱 | 아니요 |

## 정식 배포

이 README는 아래 순서대로 따라가면 됩니다.

1. [서버에 엔진 설치](#1-서버에-엔진-설치): IT/인프라 담당자가 리눅스 서버 한 대에 `withhuman-server`(선택: Wazuh 매니저)를 설치하고 앱을 빌드해 서명한 뒤 사내에 배포합니다.
2. [보안담당자: 앱 설치와 사용](#2-보안담당자-앱-설치와-사용): 직원 키를 발급하고 전체 세션, 기기, Jev 설정을 관리합니다.
3. [일반 직원: 앱 설치와 사용](#3-일반-직원-앱-설치와-사용): 키를 받아 훅을 설치하고 자기 기록만 봅니다.

더 자세한 서버 구성(GPU 로컬 Jev, 기존 사내 Wazuh 연동, 파일럿 스크립트, 설치를 에이전트에 맡기는 프롬프트)은 [docs/mentor-deployment-guide.md](docs/mentor-deployment-guide.md)에 있습니다. 서버 엔진 소스는 [`BobWithHuman/withhuman-core` (`feat/server-binary`)](https://github.com/BobWithHuman/withhuman-core/tree/feat/server-binary)에 있고, 빌드한 바이너리는 이 저장소의 server 릴리스에 올라갑니다.

> **판정은 서버 엔진이 합니다.** 도구 호출 판정(`allow` / `review` / `deny`, KISA 도구 위험도 등급 `0` ~ `3-2`)은 `withhuman-core` 엔진이 내립니다. 앱은 그 결과를 PostgreSQL(`sessions`, `nodes`, `clients`, `edr_devices`, `session_marks`)과 `/v1/me/*`, `/v1/admin/*` API에서 읽어 보여 줄 뿐입니다.

---

## 1. 서버에 엔진 설치

IT/인프라 담당자가 합니다. 서버 한 대에 엔진, 내장 PostgreSQL 16, (선택) Wazuh 매니저가 올라갑니다. 앱은 사내 PC에서 한 번 빌드해 배포합니다.

### 1-1. 준비물

| 항목 | 내용 |
|---|---|
| OS | Ubuntu 22.04 / 24.04, x86_64, `systemd` |
| 사양 | 최소 2 vCPU, 4 GB RAM, 디스크 30 GB / 권장 4 vCPU, 8 GB RAM, 100 GB 이상 SSD |
| 서버 이름 | 직원 PC가 접속할 도메인이나 사내 고정 IP. 인증서와 DB 주소에 그대로 들어갑니다. |
| Jev | TypeSafe Jev API 키, 또는 사내 GPU에 띄운 로컬 Jev 주소와 모델명 |
| 인증서 | 사내 PKI·공인 인증서가 있으면 그 파일. 없으면 설치 스크립트가 자체 CA를 만듭니다. |
| 포트 | `8080`, `15432`, Wazuh를 같이 깔면 `1514`, `1515` ([1-5](#1-5-방화벽)) |

PostgreSQL은 바이너리에 들어 있어서 따로 설치하지 않습니다.

### 1-2. 내려받기와 검증

이 저장소의 [Releases](https://github.com/BobWithHuman/withhuman-enterprise/releases)에서 `server-v*` 태그 릴리스를 열고 아래 두 파일을 서버로 옮깁니다.

- `withhuman-server-linux-x86_64.tar.gz`
- `withhuman-server-linux-x86_64.tar.gz.sha256`

```bash
sha256sum -c withhuman-server-linux-x86_64.tar.gz.sha256
mkdir withhuman-server && tar xzf withhuman-server-linux-x86_64.tar.gz -C withhuman-server
cd withhuman-server
```

압축은 하위 폴더 없이 풀리기 때문에 새 폴더를 만들어 그 안에 풉니다. `withhuman-server`, `install.sh`, `wazuh.sh`, `withhuman-server.service`, `server.env.example`이 나오면 정상입니다.

### 1-3. 설치

환경에 맞는 명령 하나를 고릅니다. Jev 옵션을 빼면 설치 중에 Jev 주소와 키를 물어봅니다.

```bash
# 자체 CA + Wazuh 매니저 + TypeSafe Jev
sudo ./install.sh --with-wazuh --public-name wh-server.corp.internal \
  --jev-key <TYPESAFE_API_KEY>

# 자체 CA + Wazuh 매니저 + 같은 서버의 로컬 GPU Jev
sudo ./install.sh --with-wazuh --public-name 10.20.30.40 \
  --jev-url http://127.0.0.1:11435 --jev-model winnow:e4b

# 사내 PKI 인증서 + 기존 사내 Wazuh 사용(--with-wazuh 없음)
sudo ./install.sh --public-name wh-server.corp.internal \
  --cert /path/to/server.crt --key /path/to/server.key \
  --jev-key <TYPESAFE_API_KEY>
```

| 옵션 | 뜻 |
|---|---|
| `--public-name <이름 또는 IP>` | 직원 PC가 접속할 서버 이름. 자체 CA로 만드는 인증서에 이 이름이 들어갑니다. |
| `--cert <PEM>` / `--key <PEM>` | 사내 PKI·공인 인증서를 씁니다. 둘은 같이 넘깁니다. 이때는 PC에 `ca.pem`을 따로 깔 필요가 없습니다. |
| `--with-wazuh` | 같은 서버에 Wazuh 4.14 매니저를 설치하고 엔진과 연결합니다. |
| `--wazuh-package <deb>` | 인터넷 없이 로컬 `.deb`로 Wazuh 매니저를 설치합니다([1-6](#1-6-폐쇄망-설치)). `--with-wazuh`를 포함합니다. |
| `--wazuh-enroll-password` | Wazuh 에이전트가 등록할 때 비밀번호를 요구하게 합니다. `--with-wazuh`를 포함합니다. |
| `--admin-from <IP/CIDR 목록>` | 관리 API(`/v1/admin/*`)를 쉼표로 적은 주소에서만 쓰게 제한할 때 붙입니다. 빼면 admin 토큰만으로 어디서나 씁니다. |
| `--renew-cert` | 보관된 CA로 서버 인증서를 다시 발급합니다([1-7](#1-7-업그레이드와-인증서-갱신)). |
| `--jev-url` / `--jev-model` / `--jev-key` | Jev 주소, 모델, 키. `--jev-url`은 `https://` 주소이거나 이 서버의 루프백(`http://127.0.0.1:...`)이어야 합니다. |

기존 사내 Wazuh 연동, 별도 GPU 서버의 사내 CA(`JEV_CA_CERT`), Jev 타임아웃 같은 설정은 [가이드 5단계](docs/mentor-deployment-guide.md#5-단계별-설치-절차)를 봅니다.

### 1-4. 설치가 끝나면 나오는 값

설치가 끝나면 터미널에 아래 값이 찍힙니다. **비밀번호와 토큰은 비밀입니다.** 채팅이나 공유 로그에 붙이지 말고 사내 비밀번호 관리 도구에 보관하세요. 다시 볼 때는 서버의 저장 위치를 root로 엽니다.

| 출력 | 저장 위치 | 누구에게 |
|---|---|---|
| Collector 주소 `https://<서버 이름>:8080` | - | 보안담당자, 직원 |
| 보안담당자 DB 주소 (아래) | - | 보안담당자 |
| viewer 비밀번호 (비밀) | `/etc/withhuman/server.env` (`WITHHUMAN_VIEWER_PASSWORD`, 권한 `0600`) | 보안담당자 |
| admin 토큰 (비밀) | `/etc/withhuman/server.env` (`WITHHUMAN_ADMIN_TOKEN`) | 보안담당자 |
| Wazuh 에이전트 등록 비밀번호 (비밀, `--wazuh-enroll-password`일 때) | `/var/ossec/etc/authd.pass` | 에이전트를 배포하는 담당자 |
| CA 파일 (자체 CA일 때) | `/etc/withhuman/tls/ca.pem` | 보안담당자, 직원 PC 배포 |

보안담당자 앱에는 DB 주소를 이 형태로 넣습니다.

```text
postgres://withhuman_viewer@<서버 이름>:15432/withhuman?sslmode=verify-full&sslrootcert=<ca.pem 경로>
```

사내 PKI 인증서를 썼거나 사내 CA가 이미 OS에 깔려 있으면 마지막을 `sslrootcert=system`으로 바꿉니다. `<서버 이름>`은 `--public-name`과 같아야 합니다.

`ca.pem`은 공개 인증서라 배포해도 됩니다. 짝이 되는 개인키 `ca.key`는 `/etc/withhuman/tls/ca.key`에 root만 읽을 수 있게 남겨 둡니다. 이 CA는 서버 자신의 이름으로만 인증서를 낼 수 있게 제한되어 있습니다.

### 1-5. 방화벽

| 포트 | 방향 | 용도 |
|---|---|---|
| `8080/tcp` | 직원·보안담당자 PC → 서버 | Collector HTTPS (훅, `/v1/me/*`, `/v1/admin/*`) |
| `15432/tcp` | 보안담당자 PC → 서버 | PostgreSQL TLS (`withhuman_viewer` 읽기 계정). 보안담당자 PC 대역으로만 엽니다. |
| `1514/tcp`, `1515/tcp` | 직원 PC → 서버 | Wazuh 에이전트 통신·등록. `--with-wazuh`로 설치했을 때만 엽니다. |

`55000`(Wazuh API), `8081`, `8082`, `9000`은 서버가 `127.0.0.1`에만 묶으므로 밖으로 열지 않습니다.

### 1-6. 폐쇄망 설치

서버 번들에는 PostgreSQL이 들어 있어서 엔진 설치 중에는 외부에서 받는 것이 없습니다. Wazuh 매니저를 새로 깔 때만 인터넷이 되는 PC에서 `wazuh-manager_4.14.x-1_amd64.deb`를 받아 반입합니다.

```bash
sudo ./install.sh --wazuh-package /path/to/wazuh-manager_4.14.x-1_amd64.deb \
  --public-name wh-server.corp.internal \
  --jev-url http://127.0.0.1:11435 --jev-model winnow:e4b
```

이때 서버에 `curl`, `jq`와 패키지 의존성은 미리 깔려 있어야 합니다. 로컬 Jev 런타임과 모델 파일도 같이 반입합니다([가이드 3절](docs/mentor-deployment-guide.md#3-사전-준비와-방화벽-포트)).

### 1-7. 업그레이드와 인증서 갱신

새 릴리스를 [1-2](#1-2-내려받기와-검증)처럼 새 폴더에 풀고 `install.sh`를 다시 실행합니다.

```bash
sudo ./install.sh
```

`/etc/withhuman/server.env`(비밀번호, 토큰, Wazuh 설정), `/etc/withhuman/tls/*`, `/var/lib/withhuman/*`(DB 데이터, `jev.json`)은 그대로 두고 바이너리만 바꾼 뒤 재시작합니다. 키와 비밀번호를 다시 나눠 줄 필요가 없습니다.

자체 CA 환경에서 서버 인증서가 만료되기 전에는 이렇게 다시 발급합니다. 같은 CA로 발급하므로 PC 쪽은 바꿀 것이 없습니다.

```bash
sudo ./install.sh --renew-cert
```

### 1-8. 상태와 로그 확인

```bash
sudo systemctl status withhuman-server
sudo systemctl status wazuh-manager          # --with-wazuh일 때
sudo journalctl -u withhuman-server -f       # 실시간 로그
curl -sS --cacert /etc/withhuman/tls/ca.pem https://<서버 이름>:8080/healthz
sudo ss -tlnp                                # 8081, 8082, 9000, 55000이 127.0.0.1에만 있는지
```

관리 API 호출 기록(감사 로그)은 이렇게 봅니다.

```bash
sudo journalctl -u withhuman-server | grep withhuman::audit
```

### 1-9. 앱 빌드·서명·사내 배포

앱은 IT팀이 사내 PC에서 한 번 빌드하고 사내 코드서명 인증서로 서명한 뒤 사내 배포 도구로 보안담당자와 직원 PC에 나눠 줍니다. 보안담당자와 직원은 같은 앱을 씁니다. 역할은 앱을 처음 열 때 고릅니다.

이렇게 하는 이유는 이렇습니다.

- Releases에 올라간 공개 `withhuman-enterprise.exe`는 서명되어 있지 않습니다.
- 회사 PC는 SmartScreen, EDR, AppLocker, WDAC 같은 정책으로 서명 없는 실행 파일을 막는 경우가 많습니다.
- 일반 직원은 보통 Node.js나 Rust를 설치해 직접 빌드할 수 없습니다.

공개 exe는 시험용으로만 쓰세요.

**1) 빌드.** 빌드 PC에 Node.js 20 이상, Rust 1.80 이상을 준비합니다. Windows는 WebView2 Runtime도 필요한데, Windows 10/11에는 기본으로 들어 있습니다. 배포할 OS마다 그 OS에서 빌드합니다.

```powershell
git clone https://github.com/BobWithHuman/withhuman-enterprise.git
cd withhuman-enterprise
npm install
npm run app:build
```

결과물은 단독 실행 파일 하나입니다.

- Windows: `src-tauri/target/release/withhuman-enterprise.exe`
- macOS / Linux: `src-tauri/target/release/withhuman-enterprise`

**2) 서명.** 금융권은 대개 사내 PKI가 있으니 사내 코드서명 인증서와 사내 TSA를 씁니다. 아래는 Windows `signtool` 예시입니다. 값은 회사 PKI에 맞게 바꿉니다.

```powershell
# 예시: 인증서 파일로 서명
signtool sign /fd sha256 /tr <사내 TSA> /td sha256 /f <사내 인증서> src-tauri\target\release\withhuman-enterprise.exe

# 예시: 인증서 저장소에 있는 인증서를 지문으로 지정
signtool sign /fd sha256 /tr <사내 TSA> /td sha256 /sha1 <thumbprint> src-tauri\target\release\withhuman-enterprise.exe

# 서명 확인
signtool verify /pa /v src-tauri\target\release\withhuman-enterprise.exe
```

**3) 배포.** 서명한 파일을 SCCM, Intune, Jamf, GPO 같은 사내 배포 도구로 보안담당자와 직원 PC에 배포합니다. 자체 CA를 쓴다면 `ca.pem` 신뢰 등록과 Wazuh 에이전트도 같은 도구로 함께 내보내면 직원이 따로 할 일이 없습니다([2-8](#2-8-직원-pc-준비-capem-신뢰-등록과-wazuh-에이전트)).

앱이 직원에게 가기 전이라도 파일럿 스크립트로 훅만 먼저 깔아 기록을 시작할 수 있습니다([3-1](#3-1-시작-방법)).

---

## 2. 보안담당자: 앱 설치와 사용

### 2-1. 앱 설치

IT팀이 배포한 서명된 앱을 씁니다([1-9](#1-9-앱-빌드서명사내-배포)). Releases의 공개 exe는 서명이 없어 회사 PC에서 막힐 수 있으니 시험할 때만 씁니다.

시작 전에 IT/인프라 담당자에게 받을 것:

- 서버 주소 `https://<서버 이름>:8080`
- viewer 비밀번호, admin 토큰
- 자체 CA 환경이면 `ca.pem`

Mac에서는 앱이 macOS용으로 서명되어 있지 않으니 처음 열 때 앱을 오른쪽 클릭하고 **열기**를 눌러 허용합니다.

### 2-2. 온보딩: 보안담당자

앱을 열고 **보안담당자**를 고른 뒤 아래 값을 넣습니다.

| 칸 | 값 |
|---|---|
| 서버 주소 | `https://<서버 이름>:8080` |
| CA 인증서 | 자체 CA면 **파일 선택**으로 `ca.pem`을 불러옵니다. 사내 PKI면 비워 둡니다. |
| DB 주소 | `postgres://withhuman_viewer@<서버 이름>:15432/withhuman?sslmode=verify-full&sslrootcert=<ca.pem 경로>` (사내 PKI면 `sslrootcert=system`) |
| 사용자 / 데이터베이스 | `withhuman_viewer` / `withhuman` |
| DB 비밀번호 | 설치 때 받은 viewer 비밀번호 |
| Admin 토큰 | 설치 때 받은 admin 토큰 |

**연결 확인**을 누르면 PostgreSQL, `/v1/admin/*`, Wazuh 동기화 상태를 한 번에 확인합니다. 앱은 TLS 검증에 실패하면 평문으로 다시 붙지 않고 오류를 냅니다. 역할을 바꾸거나 값을 다시 넣으려면 왼쪽 아래 **역할 · 온보딩 전환**을 누릅니다.

### 2-3. 직원 키 발급과 해지

직원은 DB 비밀번호 없이 보안담당자가 발급한 사용자 키(`whk_…`) 하나로 훅을 설치하고 자기 기록을 봅니다.

**앱에서:** 왼쪽 **키 관리** 탭에서 직원 이메일(이름, 부서는 선택)을 넣고 발급합니다. 키는 **발급할 때 한 번만** 보이니 바로 복사해 직원에게 전달합니다. 아래 목록에서 상태, 연결 단말, 마지막 사용 시각을 보고 **해지**를 누르면 그 키는 바로 `403`으로 막힙니다.

**curl로:** 모든 `POST`에는 `Content-Type: application/json`과 본문 `{}`가 필요합니다. 자체 CA인데 OS에 등록하지 않았다면 `--cacert ca.pem`을 붙입니다.

```bash
# 발급 (응답의 "key" 값이 whk_...)
curl -sS --cacert ca.pem -X POST "https://<서버 이름>:8080/v1/admin/users/hong@company.com/keys" \
  -H "Authorization: Bearer <ADMIN_TOKEN>" -H "Content-Type: application/json" -d '{}'

# 전체 키 목록
curl -sS --cacert ca.pem "https://<서버 이름>:8080/v1/admin/keys" \
  -H "Authorization: Bearer <ADMIN_TOKEN>"

# 키 하나 해지
curl -sS --cacert ca.pem -X POST "https://<서버 이름>:8080/v1/admin/keys/<KEY_ID>/revoke" \
  -H "Authorization: Bearer <ADMIN_TOKEN>" -H "Content-Type: application/json" -d '{}'

# 한 직원의 키 전부 해지
curl -sS --cacert ca.pem -X POST "https://<서버 이름>:8080/v1/admin/users/hong@company.com/revoke" \
  -H "Authorization: Bearer <ADMIN_TOKEN>" -H "Content-Type: application/json" -d '{}'
```

```powershell
# Windows PowerShell로 발급 (ca.pem이 OS에 등록되어 있어야 합니다)
Invoke-RestMethod -Method Post `
  -Uri "https://<서버 이름>:8080/v1/admin/users/hong@company.com/keys" `
  -Headers @{ Authorization = "Bearer <ADMIN_TOKEN>" } `
  -ContentType "application/json" -Body "{}"
```

### 2-4. 전체 세션 보기

- **보안 현황**: 핵심 지표, 위험 순위, 세션별 상황을 5초 주기로 실시간 자동 갱신해 보여 줍니다.
- **기록 · 전체 세션**: 모든 직원의 세션과 도구 호출 판정을 3초 주기로 무깜빡임 자동 갱신합니다. 직원이 온보딩에서 고른 부서 태그(`개발` / `보안` / `운영`)와 작업 폴더별로 거를 수 있고, 세션을 찜하거나 처리 상태(미처리/조사중/처리)를 남길 수 있습니다.
- 데스크톱 앱은 실행 시 창 최대화 상태로 열리며 `Ctrl +`/`-`(macOS는 `Cmd +`/`-`)로 화면 확대·축소가 가능합니다.

### 2-5. 기기와 Wazuh 보기

**서버 · Wazuh** 탭은 서버, Wazuh, Jev, PostgreSQL 상태와 직원 PC 연결 현황을 보여 줍니다. 기기 정보는 서버가 Wazuh에서 동기화한 `edr_devices` 테이블을 등록된 클라이언트(`clients`)와 맞춰 본 것입니다. Wazuh API(`55000`)는 서버 안에서만 열려 있으므로 앱은 Wazuh에 직접 붙지 않고 DB에서 읽습니다. 에이전트를 깔았는데 기기가 안 보이면 동기화 주기(기본 300초)를 기다린 뒤 다시 봅니다.

### 2-6. Jev 엔진 바꾸기 (무중단)

**Jev 엔진** 탭에서 지금 쓰는 Jev(주소, 모델, 타임아웃, 사내 CA)를 확인하고 다른 로컬·사내 GPU Jev나 TypeSafe API로 바꿉니다.

1. 새 주소와 모델을 넣고 **연결 테스트**로 응답 시간을 확인합니다.
2. **즉시 적용 (무중단)**을 누르면 서버 재시작 없이 바로 바뀝니다. 설정은 서버의 `/var/lib/withhuman/jev.json`에 남아 재부팅 후에도 유지됩니다.
3. 원래 값(`server.env`)으로 돌아가려면 초기화합니다.

같은 일을 API(`GET`/`PUT`/`DELETE /v1/admin/jev`, `POST /v1/admin/jev/test`)로 하는 방법은 [가이드 6절](docs/mentor-deployment-guide.md#6-설치-후-jev-서버와-모델-전환-무중단)에 있습니다.

### 2-7. 감사 로그

키 발급·해지, Jev 전환 같은 관리 API 호출은 허용 여부와 관계없이 한 줄씩 서버 로그에 남습니다. 서버에서 이렇게 봅니다.

```bash
sudo journalctl -u withhuman-server | grep withhuman::audit
```

### 2-8. 직원 PC 준비: `ca.pem` 신뢰 등록과 Wazuh 에이전트

사내 배포 도구(GPO, Intune, SCCM, Jamf 등)로 직원 PC에 한 번만 넣어 두면 됩니다.

**`ca.pem` 신뢰 등록** (자체 CA일 때만, 사내 PKI·공인 인증서면 건너뜀):

```powershell
# Windows (관리자 권한, 컴퓨터 전체)
certutil -addstore -f Root ca.pem
```

```bash
# macOS
sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain ca.pem
# Ubuntu / Debian
sudo cp ca.pem /usr/local/share/ca-certificates/withhuman-ca.crt && sudo update-ca-certificates
```

Claude Code는 Node.js가 OS 인증서 저장소를 읽지 않으므로 환경변수 `NODE_EXTRA_CA_CERTS=<ca.pem 경로>`도 같이 배포합니다.

**Wazuh 에이전트** (`--with-wazuh`로 설치했을 때): 서버 이름만 넘기면 됩니다.

```bash
# Linux (Debian/Ubuntu)
sudo WAZUH_MANAGER='<서버 이름>' apt-get install -y wazuh-agent=4.14.*
```

```powershell
# Windows (관리자 PowerShell)
msiexec.exe /i wazuh-agent-4.14.x.msi /q WAZUH_MANAGER='<서버 이름>'
```

서버를 `--wazuh-enroll-password`로 설치했다면 두 명령 모두 `WAZUH_REGISTRATION_PASSWORD='<등록 비밀번호>'`를 `WAZUH_MANAGER` 뒤에 덧붙입니다.

기존 사내 Wazuh를 쓰는 회사라면 이미 깔린 에이전트를 그대로 둡니다.

---

## 3. 일반 직원: 앱 설치와 사용

### 3-1. 시작 방법

- **보통은** IT팀이 사내 배포 도구로 깔아 준 앱을 씁니다. 공개 exe는 서명이 없어 회사 PC에서 막히니 직접 받지 않습니다. Mac에서는 앱이 macOS용으로 서명되어 있지 않으니 처음 열 때 앱을 오른쪽 클릭하고 **열기**를 눌러 허용합니다.
- **앱이 아직 없다면** 보안팀이 준 파일럿 스크립트로 훅만 먼저 깔 수 있습니다. 기록은 이때부터 서버에 쌓입니다. 하지만 **자기 기록을 보려면 앱이 있어야 합니다.** 앱이 오면 같은 키로 온보딩하면 됩니다.

훅만 먼저 까는 예시입니다. 스크립트는 `withhuman-core`의 `deploy/client/`에 있으며 Python 3.8 이상이 필요합니다. 자세한 방법은 [가이드 5단계](docs/mentor-deployment-guide.md#5단계-파일럿-직원-pc에-스크립트로-에이전트-배포하기)를 봅니다.

```powershell
python .\deploy\client\configure.py --agent claude --scope user `
  --server https://<서버 이름>:8080 --key <whk_키>
```

### 3-2. 키 받기

보안담당자에게 본인 전용 사용자 키(`whk_…`)와 서버 주소를 받습니다. 키는 비밀번호처럼 다루고 남과 나눠 쓰지 않습니다. 자체 CA 환경인데 PC에 `ca.pem`이 아직 등록되지 않았다면 `ca.pem` 파일도 같이 받습니다.

### 3-3. 온보딩: 일반 직원

1. 앱을 열면 온보딩 화면이 최대화 창으로 열립니다. **일반 직원**을 고릅니다.
2. **서버 주소**(`https://<서버 이름>:8080`)와 **사용자 키**(`whk_…`)를 넣고 **키 확인**을 누릅니다. `ca.pem`을 받았다면 **CA 인증서** 칸의 **파일 선택**으로 지정합니다(앱이 `~/.withhuman/ca.pem`에 자동 저장합니다).
3. 부서 태그(`개발` / `보안` / `운영`)를 고르고 다음으로 넘어갑니다. 선택한 태그는 서버 DB(`clients.team`: `dev` / `sec` / `ops`)에 함께 등록되어 보안담당자 콘솔의 부서 필터에 그대로 반영됩니다.

### 3-4. 에이전트 훅 설치

다음 화면에서 쓰는 에이전트를 고르고 **내 세션 열기**를 누르면 훅이 설치되고 서버에 기기가 등록됩니다. 훅 설치 스크립트(`configure.py`와 7개 에이전트 브리지)는 앱 바이너리에 내장되어 `~/.withhuman/client/`로 자동 추출되므로, 별도의 `withhuman-core` 폴더나 환경변수 설정이 필요 없습니다. 앱은 PC에서 찾은 에이전트만 보여 줍니다.

| 에이전트 | 적용 범위 |
|---|---|
| Claude Code, Codex, Cursor, GitHub Copilot, Antigravity | 폴더를 비우면 모든 폴더(`--scope user`), 폴더를 적으면 그 폴더만(`--project`) |
| Hermes, OpenClaw | 프로필 단위 |

- **폴더 스코프 자동 전환**: 특정 폴더를 지정해 설치하면 기존 전역(`--scope user`) 훅을 자동으로 해제해 **지정한 폴더에서만** 훅이 동작합니다. 반대로 폴더를 비우고 설치하면 이전 프로젝트 폴더 훅을 해제하고 **전체 폴더**에 적용합니다.
- **CA·키 자동 연동**: 온보딩에서 불러온 `ca.pem`은 모든 에이전트 Python 훅이 `SSL_CERT_FILE` 환경변수가 없어도 `~/.withhuman/ca.pem`에서 자동으로 읽습니다. Claude Code는 `~/.claude/settings.json`의 `env`에 `WITHHUMAN_KEY`, `SSL_CERT_FILE`, `NODE_EXTRA_CA_CERTS`까지 자동으로 기록합니다.
- 훅 설치에는 Python이 필요합니다(Windows는 `python`, macOS/Linux는 `python3`).
- 설치 뒤 열려 있던 터미널이나 IDE를 한 번 다시 엽니다.
- Codex는 처음 실행할 때 `/hooks`에서 WithHuman 훅을 한 번 신뢰(Trust)해 줍니다.
- 나중에 훅을 다시 깔거나 지우고 폴더를 바꾸려면 왼쪽 **에이전트 훅** 탭을 씁니다.

### 3-5. 내 기록 보기

**내 세션 기록** 탭에서 내 세션과 도구 호출의 허용·검토·차단 결과를 3초 주기로 실시간 자동 갱신해 봅니다. 좌측 상단 `[≡]` 세션 목록에서 작업 폴더별 트리로 세션을 전환할 수 있습니다. 앱은 키로 `/v1/me/*`만 부르기 때문에 다른 사람의 세션은 보이지 않습니다. 다른 사람 세션을 열려고 하면 서버가 `404`로 답합니다.

### 3-6. 오류가 날 때

| 증상 | 원인 | 할 일 |
|---|---|---|
| `401` 사용자 키가 없거나 올바르지 않음 | 키를 잘못 넣었거나 빠짐 | 키를 다시 붙여 넣습니다. 앱의 키 재입력 버튼을 씁니다. |
| `403` 해지된 사용자 키 | 보안담당자가 키를 해지함 | 보안팀에 새 키를 요청한 뒤 받은 키로 온보딩을 다시 합니다(**역할 · 온보딩 전환**). |
| `503` 엔진이 키를 확인하지 못함 | 서버 쪽 일시 문제 | 잠시 뒤 다시 시도합니다. 계속되면 보안팀에 알립니다. |
| TLS·인증서 오류, "CA를 믿지 않습니다" | 자체 CA인데 `ca.pem`이 PC에 등록되지 않음 | 온보딩에서 `ca.pem`을 불러오거나, IT팀에 `ca.pem` 배포를 요청합니다. Claude Code는 `NODE_EXTRA_CA_CERTS=<ca.pem 경로>`도 필요합니다. |
| 훅 설치 실패 "Python 실행 실패" | Python이 없음 | IT팀에 Python 설치를 요청한 뒤 **에이전트 훅** 탭에서 다시 설치합니다. |

---

## 4. 개발자: 소스 빌드와 개발 모드

준비물은 Node.js 20 이상(`npm`), Rust 1.80 이상, Windows에서는 WebView2 Runtime입니다. Linux에서 빌드하려면 `libwebkit2gtk-4.1-dev`, `libappindicator3-dev`, `librsvg2-dev`, `patchelf`도 깝니다.

```bash
git clone https://github.com/BobWithHuman/withhuman-enterprise.git
cd withhuman-enterprise
npm install

# 프론트엔드를 빌드하고 데스크톱 앱을 바로 실행
npm run app:run

# 배포용 단독 실행 파일만 빌드 (결과물 위치는 1-9 참고)
npm run app:build
```

개발 모드에서는 UI를 고치면 앱에 바로 반영됩니다.

```bash
# 터미널 1: 프론트엔드 개발 서버 (127.0.0.1:5173)
npm run dev

# 터미널 2: 개발 서버에 붙는 데스크톱 앱
npm run app:dev
```

타입 검사는 `npm run typecheck`로 합니다. 서버 엔진(`withhuman-server`)을 소스에서 빌드하는 방법은 `withhuman-core` 저장소의 README를 봅니다.

---

## 5. 문제 해결

| 증상 | 확인할 것 |
|---|---|
| 보안담당자 **연결 확인**에서 Admin API 오류 | admin 토큰이 맞는지, `--admin-from`으로 제한했다면 내 PC 주소가 들어 있는지 확인합니다. 거부된 호출도 `journalctl -u withhuman-server \| grep withhuman::audit`에 남습니다. |
| PostgreSQL TLS 연결 실패: CA를 믿지 않음 | DB 주소 끝에 `&sslrootcert=<ca.pem 경로>`를 붙이거나 CA 인증서 칸에 `ca.pem`을 불러옵니다. |
| PostgreSQL TLS 연결 실패: 인증서가 이 주소를 위한 것이 아님 | DB 주소의 서버 이름을 `--public-name`과 같게 맞춥니다. |
| 설치 직후 서버가 60초 안에 뜨지 않음 | `sudo journalctl -u withhuman-server`로 원인을 봅니다. |
| 서버 · Wazuh 탭에 기기가 안 보임 | 직원 PC에서 1514/1515 포트가 열려 있는지 확인합니다. `--wazuh-enroll-password`를 썼다면 에이전트에 등록 비밀번호를 넘겼는지도 봅니다. |
