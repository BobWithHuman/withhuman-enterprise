# WithHuman 기업용 중앙 서버 설치 및 운영 가이드

작성일: 2026-12-09  
대상: `withhuman-server` (Linux x86_64 단일 바이너리, 내장 PostgreSQL 16.16.0 포함)

---

## 1. 서버 구조

WithHuman 기업용 서버는 리눅스 장비 1대에 단일 바이너리(`withhuman-server`)로 올라갑니다. PostgreSQL 16이 바이너리 안에 들어 있어 DB를 따로 깔지 않아도 됩니다. 외부(사내망)로 열리는 포트는 최소화하고 내부 서비스(Decision, Generator, Wazuh API)는 전부 `127.0.0.1`에만 묶어 둡니다.

```mermaid
flowchart LR
    subgraph PC["직원 PC (Windows / macOS / Linux)"]
        HOOK["AI 에이전트 훅<br/>(Claude Code / Codex / Cursor 등)"]
        EMP["WithHuman 뷰어<br/>(일반 직원 모드)"]
        WA["Wazuh 에이전트<br/>(신규 또는 기존 사내 에이전트)"]
    end

    subgraph SEC["보안담당자 PC"]
        ADM["WithHuman 뷰어<br/>(보안담당자 모드)"]
    end

    subgraph SRV["WithHuman 중앙 서버 (Linux x86_64)"]
        COL["Collector<br/>0.0.0.0:8080 (HTTPS TLS)"]
        GEN["Generator<br/>127.0.0.1:8081"]
        DEC["Decision<br/>127.0.0.1:8082"]
        PG["내장 PostgreSQL 16<br/>0.0.0.0:15432 (hostssl)"]
        WM["Wazuh 매니저 (신규 설치 시)<br/>API 127.0.0.1:55000<br/>에이전트 1514 / 1515"]
    end

    subgraph GPU["사내 GPU 서버 (같은 장비 또는 별도 서버)"]
        JEV["로컬 Jev 추론 서버<br/>(Ollaya 등 /v1/systemone)"]
    end

    HOOK -->|"HTTPS :8080 (사용자 키 whk_...)"| COL
    EMP -->|"HTTPS :8080 (/v1/me/*)"| COL
    ADM -->|"HTTPS :8080 (/v1/admin/*)"| COL
    ADM -->|"PostgreSQL TLS :15432<br/>(withhuman_viewer 전용)"| PG
    WA -->|"TCP :1514 / :1515"| WM

    COL --> GEN
    GEN --> DEC
    GEN --> PG
    DEC --> PG
    GEN -.->|"기기 목록 동기화<br/>(신규 또는 기존 사내 Wazuh)"| WM
    DEC -->|"로컬 HTTP (같은 서버)<br/>또는 사내 HTTPS (별도 GPU 서버)"| JEV
```

---

## 2. 에이전트에 설치 맡기기 (복붙용 프롬프트)

서버에 SSH로 붙은 터미널이나 코딩 에이전트(Claude Code, Codex, Cursor 등)가 있다면 아래 프롬프트를 그대로 붙여 넣어 설치와 검증을 맡기면 됩니다. `[대괄호]` 안의 값만 회사 환경에 맞게 바꾸어 실행합니다.

```text
이 리눅스 서버에 WithHuman 기업용 중앙 서버(withhuman-server)를 설치하고 동작까지 검증해 주세요.
아래 조건과 안전 규칙을 지켜 순서대로 진행합니다.

[환경 정보]
- 릴리스 파일 경로: [/path/to/withhuman-server-linux-x86_64.tar.gz] (같은 폴더에 .sha256 파일 포함)
- 서버 접속 주소(도메인 또는 사내 고정 IP): [wh-server.corp.internal 또는 10.x.x.x]
- TLS 인증서: [자체 CA 자동 생성 / 사내 PKI 또는 공인 인증서 경로(--cert, --key)]
- 로컬 GPU Jev 주소 및 모델: [http://127.0.0.1:11435 또는 https://gpu-jev.corp.internal:8443] / [winnow:e4b]
- 로컬 GPU Jev용 사내 CA 파일(필요 시): [없음 또는 /path/to/jev-ca.pem]
- Wazuh 구성: [신규 설치(--with-wazuh) / 기존 사내 Wazuh 연동(URL, 읽기 전용 계정, CA 경로 별도 입력)]

[작업 순서]
1. `.sha256` 파일로 검증하고 새 폴더를 만들어 그 안에 압축을 풉니다(하위 폴더 없이 풀립니다). 실제 설치 전에 `sudo ./install.sh --dry-run`으로 변경 경로를 먼저 확인합니다.
2. 위 환경 정보에 맞춰 `sudo ./install.sh`를 실행합니다. TLS 검증 비활성화 옵션은 쓰지 않습니다. 관리 API(`/v1/admin/*`)를 특정 주소에서만 쓰게 하려면 `--admin-from 10.0.0.5`(쉼표로 여러 개)를 붙입니다. 관리자 호출 기록은 `sudo journalctl -u withhuman-server | grep withhuman::audit`로 봅니다.
3. 별도 GPU 서버 사내 CA(`JEV_CA_CERT`)나 기존 사내 Wazuh 설정(`WITHHUMAN_WAZUH_*`)이 있으면 `/etc/withhuman/server.env`에 추가한 뒤 `sudo systemctl restart withhuman-server`로 재시작합니다.
4. 설치가 끝나면 아래 4가지를 확인해 결과를 요약합니다.
   - `systemctl is-active withhuman-server` (신규 Wazuh 설치 시 `wazuh-manager` 포함)
   - `curl -sS --cacert /etc/withhuman/tls/ca.pem https://127.0.0.1:8080/healthz` (공인 인증서면 `--cacert` 생략)
   - `ss -tlnp`에서 8081, 8082, 9000, 55000 포트가 전부 `127.0.0.1`에만 열려 있는지 확인
   - `/v1/admin/jev/test` 호출로 실제 로컬 GPU Jev 모델 응답 시간(latency_ms)과 정상 여부 확인
5. 비밀번호와 Admin 토큰 원문은 로그에 길게 출력하지 말고 `/etc/withhuman/server.env`에서 직접 확인하라고 안내합니다.
```

---

## 3. 사전 준비와 방화벽 포트

### 서버 사양

| 구분 | 최소 사양 | 권장 사양 | 비고 |
|---|---|---|---|
| WithHuman 중앙 서버 | Linux x86_64 (`systemd`), 2 vCPU, 4 GB RAM, 30 GB 디스크 | 4 vCPU, 8 GB RAM, 100 GB 이상 SSD | Ubuntu 22.04/24.04, RHEL/Rocky 8, 9 등 |
| 로컬 Jev GPU 서버 | VRAM 8 GB 이상 (`winnow:e4b` 기준) | VRAM 16 GB 이상 (NVIDIA GPU) | 중앙 서버 겸용 또는 별도 사내 GPU 서버 |

### 방화벽 오픈 포트

| 포트 | 방향 | 필요 여부 | 용도 | 운영 권장사항 |
|---|---|---|---|---|
| 8080/tcp | 직원 PC, 보안담당자 PC → 중앙 서버 | 필수 | Collector HTTPS (에이전트 훅, 직원 `/v1/me/*`, 관리자 `/v1/admin/*`) | TLS 필수, 평문 HTTP 차단 |
| 15432/tcp | 보안담당자 PC → 중앙 서버 | 필수 | 내장 PostgreSQL TLS (`withhuman_viewer` 읽기 전용 계정만 허용) | 보안담당자 PC IP 대역으로 제한 권장 |
| 1514/tcp, 1515/tcp | 직원 PC → 중앙 서버 | Wazuh 신규 설치 시 | Wazuh 에이전트 통신 및 등록 | 기존 사내 Wazuh 사용 시 열지 않음 |
| GPU Jev HTTPS 포트 | 중앙 서버 → 별도 GPU 서버 | GPU 분리 시 | 로컬 Jev 추론 API (`/v1/systemone`) | 같은 서버 설치 시 불필요 (`127.0.0.1`) |
| 8081, 8082, 9000, 55000 | 외부 차단 | 내부 전용 | Generator, Decision, extAuthz, Wazuh API | 서버가 자동으로 `127.0.0.1`에만 바인딩 |

### 폐쇄망 오프라인 반입 목록

인터넷이 차단된 사내망에서는 아래 세 가지를 먼저 반입해 둡니다.

1. 이 저장소 Releases의 `server-v*` 태그 릴리스에 있는 `withhuman-server-linux-x86_64.tar.gz`와 `withhuman-server-linux-x86_64.tar.gz.sha256` (PostgreSQL 16.16.0 내장, 설치 중 외부 다운로드 없음)
2. 로컬 Jev 런타임(`ollaya` 바이너리 등)과 모델 파일(`winnow:e4b` 또는 `d3:mini`)
3. Wazuh를 새로 까는 경우에만 `wazuh-manager_4.14.x-1_amd64.deb`를 인터넷이 되는 PC에서 받아 반입하고 `sudo ./install.sh --wazuh-package /경로/wazuh-manager_4.14.x-1_amd64.deb ...`로 설치합니다. 서버에 curl, jq, gpg는 미리 깔려 있어야 합니다.

---

## 4. 설치 전 환경 조합 선택

회사 인프라에 맞춰 아래 세 항목을 먼저 정합니다.

| 항목 | 사내망 / 폐쇄망 구성 | 공인망 / 기존 인프라 활용 |
|---|---|---|
| TLS 인증서 | 1) 사내 기업 PKI 인증서 사용 (`--cert`, `--key`)<br>2) `install.sh` 자체 CA 자동 생성 후 직원 PC 1회 배포 | 공인 TLS 인증서 (`--cert`, `--key`) |
| 로컬 Jev (GPU 서버) | 중앙 서버와 같은 GPU 장비 (`http://127.0.0.1:11435`) | 별도 사내 GPU 서버 (`https://gpu-jev.corp.internal:8443` + 선택 `JEV_CA_CERT`) |
| Wazuh 매니저 | 중앙 서버에 신규 설치 (`--with-wazuh`) | 기존 사내 Wazuh에 읽기 전용 계정으로 연동 |

---

## 5. 단계별 설치 절차

### 1단계. 사내 GPU 서버에 로컬 Jev 모델 띄우기

로컬 Jev는 `/v1/systemone` 규격을 지원하는 추론 서버(예: Ollaya)로 띄웁니다. 실운영 차단 품질 기준으로는 `winnow:e4b`를 권장하며 자원이 넉넉하지 않으면 경량 모델 `d3:mini`를 씁니다.

#### 중앙 서버와 같은 GPU 장비에 설치하는 경우

```bash
# 오프라인 환경이면 반입한 바이너리를 /usr/local/bin/ollaya에 배치합니다.
curl -fsSL https://ollaya.dev/install.sh | sh

# 모델을 내려받고 기본 포트(127.0.0.1:11435)로 기동합니다.
ollaya pull winnow:e4b
curl -s http://127.0.0.1:11435/
```

설치 스크립트에는 주소 `http://127.0.0.1:11435`, 모델 `winnow:e4b`를 넣습니다.

#### 별도 사내 GPU 서버에 분리해 설치하는 경우

프로덕션 모드의 WithHuman 엔진은 네트워크 구간 평문 HTTP를 허용하지 않습니다. `JEV_URL`은 `https://` 주소이거나 같은 서버의 루프백(`http://127.0.0.1:...`)이어야 합니다.

1. GPU 서버 내부에서 Ollaya를 `127.0.0.1:11435`에 띄웁니다.
2. 같은 GPU 서버 앞단에 Nginx나 Caddy로 HTTPS 프록시를 붙입니다. 인증서는 사내 PKI나 사내 자체 CA로 발급한 것을 씁니다.
   ```nginx
   server {
       listen 8443 ssl;
       server_name gpu-jev.corp.internal;
       ssl_certificate     /etc/nginx/tls/gpu-jev.crt;
       ssl_certificate_key /etc/nginx/tls/gpu-jev.key;

       location / {
           proxy_pass http://127.0.0.1:11435;
           proxy_read_timeout 30s;
       }
   }
   ```
3. 사내 자체 CA로 서명한 인증서라면 해당 CA 파일(`jev-ca.pem`)을 WithHuman 중앙 서버의 `/etc/withhuman/tls/jev-ca.pem`에 복사합니다. 이후 `/etc/withhuman/server.env`에 `JEV_CA_CERT=/etc/withhuman/tls/jev-ca.pem`을 넣거나 설치 뒤 보안담당자 앱의 Jev 설정 API(`ca_cert_pem`)로 등록하면 TLS 검증을 끄지 않고 안전하게 연결됩니다.

---

### 2단계. `withhuman-server` 압축 해제와 설치

이 저장소 [Releases](https://github.com/BobWithHuman/withhuman-enterprise/releases)의 `server-v*` 태그 릴리스에서 `withhuman-server-linux-x86_64.tar.gz`와 `withhuman-server-linux-x86_64.tar.gz.sha256`을 받습니다. 무결성을 확인한 뒤 새 폴더에 압축을 풉니다. 압축은 하위 폴더 없이 풀립니다.

```bash
sha256sum -c withhuman-server-linux-x86_64.tar.gz.sha256
mkdir withhuman-server && tar xzf withhuman-server-linux-x86_64.tar.gz -C withhuman-server
cd withhuman-server
```

환경에 맞는 명령 한 줄로 설치합니다.

#### 사내망 자체 CA + 같은 서버 로컬 GPU Jev + Wazuh 신규 설치

```bash
sudo ./install.sh --with-wazuh \
  --public-name wh-server.corp.internal \
  --jev-url http://127.0.0.1:11435 \
  --jev-model winnow:e4b
```

도메인 대신 사내 고정 IP로 접속한다면 `--public-name 10.20.30.40`처럼 IP를 넣습니다. 인증서 SAN에 해당 IP가 자동으로 들어갑니다.

#### 사내 PKI 또는 공인 인증서 + 별도 GPU 서버 HTTPS + 기존 사내 Wazuh

```bash
sudo ./install.sh \
  --public-name wh-server.corp.internal \
  --cert /path/to/server.crt \
  --key /path/to/server.key \
  --jev-url https://gpu-jev.corp.internal:8443 \
  --jev-model winnow:e4b
```

GPU 서버가 사내 자체 CA 인증서를 쓴다면 설치 직후 아래 두 줄을 실행합니다.

```bash
echo 'JEV_CA_CERT=/etc/withhuman/tls/jev-ca.pem' | sudo tee -a /etc/withhuman/server.env
sudo systemctl restart withhuman-server
```

#### TypeSafe 클라우드 Jev API를 쓰는 경우

```bash
sudo ./install.sh --with-wazuh \
  --public-name wh-server.example.com \
  --cert /path/to/fullchain.pem \
  --key /path/to/privkey.pem \
  --jev-key <TYPESAFE_API_KEY>
```

#### 설치 완료 후 보관할 항목

설치가 끝나면 터미널에 접속 정보가 출력됩니다. 아래 값은 사내 비밀번호 관리 도구에 보관합니다.

- Collector 주소: `https://<서버이름>:8080`
- PostgreSQL 주소: 자체 CA면 `postgres://withhuman_viewer@<서버이름>:15432/withhuman?sslmode=verify-full&sslrootcert=<ca.pem 경로>`, 자체 인증서나 OS에 깔린 사내 CA면 `...?sslmode=verify-full&sslrootcert=system`
- Wazuh 에이전트 등록 비밀번호: `--wazuh-enroll-password`로 설치했을 때만 출력됩니다. 에이전트를 붙일 때 씁니다.
- `WITHHUMAN_VIEWER_PASSWORD`: 보안담당자 앱 DB 로그인 비밀번호
- `WITHHUMAN_ADMIN_TOKEN`: 보안담당자 앱 관리 API(`/v1/admin/*`) 토큰
- `/etc/withhuman/tls/ca.pem`: 자체 CA 자동 발급 시 생성되는 공개 CA 인증서

Wazuh 에이전트는 서버 이름만 넘겨 설치합니다.

```bash
# Linux (Debian/Ubuntu)
sudo WAZUH_MANAGER='<서버>' apt-get install -y wazuh-agent=4.14.*
```
```powershell
# Windows (관리자 PowerShell)
msiexec.exe /i wazuh-agent-4.14.x.msi /q WAZUH_MANAGER='<서버>'
```

서버를 `--wazuh-enroll-password`로 설치했다면 `WAZUH_REGISTRATION_PASSWORD='<비밀번호>'`를 `WAZUH_MANAGER` 뒤에 덧붙입니다.

로컬 모델의 첫 추론이나 대형 모델 응답이 3초를 넘길 수 있다면 `/etc/withhuman/server.env`에서 타임아웃을 넉넉히 잡은 뒤 재시작합니다(최대 10000ms).

```env
JEV_TIMEOUT_MS=8000
WITHHUMAN_DECISION_TIMEOUT_MS=9000
```

---

### 3단계. 기존 사내 Wazuh 매니저 연동 (해당 시)

`--with-wazuh`로 신규 설치했다면 이미 자동 연동되었으므로 이 단계는 건너뜁니다.

회사에 운영 중인 Wazuh 4.14 매니저가 있다면 읽기 전용 계정(`readonly` 역할, `agent:read` 및 `syscollector:read` 권한)을 만들어 `/etc/withhuman/server.env`에 추가합니다.

```env
WITHHUMAN_WAZUH_URL=https://wazuh.corp.internal:55000
WITHHUMAN_WAZUH_USER=withhuman_ro
WITHHUMAN_WAZUH_PASSWORD=<읽기전용_계정_비밀번호>
WITHHUMAN_WAZUH_CA_FILE=/etc/withhuman/tls/wazuh-ca.pem
# 동기화 주기(초, 기본 300)와 분당 최대 요청 수는 필요할 때만 조정합니다.
# WITHHUMAN_WAZUH_SYNC_INTERVAL_SECS=300
# WITHHUMAN_WAZUH_MAX_REQUESTS_PER_MINUTE=60
```

저장 뒤 서비스를 재시작해 기기 동기화 로그를 확인합니다.

```bash
sudo systemctl restart withhuman-server
sudo journalctl -u withhuman-server -n 50 --no-pager | grep -i wazuh
```

`Wazuh device sync: 42 devices, 18 registered clients matched` 같은 로그가 찍히면 정상입니다.

---

### 4단계. 사내망 자체 CA(`ca.pem`) 직원 PC 배포 (해당 시)

공인 인증서나 사내 기업 PKI 인증서(직원 PC에 루트 CA가 이미 깔려 있는 경우)를 썼다면 이 단계는 필요 없습니다.

`install.sh`가 만든 자체 CA(`/etc/withhuman/tls/ca.pem`)를 쓰는 환경에서는 사내 배포 도구(AD GPO, Intune, SCCM, Jamf, Ansible 등)로 직원 PC OS 신뢰 루트에 한 번만 넣어 두면 에이전트 훅과 뷰어 앱 모두 경고 없이 붙습니다. 개인키 `ca.key`는 서버의 `/etc/withhuman/tls/ca.key`에 root 전용으로 보관되며, 이 CA는 서버 자신의 이름으로만 인증서를 낼 수 있게 제한되어 있습니다. `ca.pem`은 공개 인증서라서 사내에 배포해도 안전합니다. 서버 인증서가 만료되기 전에는 `sudo ./install.sh --renew-cert`로 보관된 CA에서 다시 발급하면 되고, PC에서 바꿀 것은 없습니다.

- Windows (AD GPO 또는 관리자 PowerShell)
  ```powershell
  certutil -addstore -f Root C:\path\to\ca.pem
  ```
  관리자 권한 없이 현재 사용자 계정에만 넣을 때는 `certutil -user -addstore -f Root "$env:USERPROFILE\.withhuman\ca.pem"`을 씁니다.
- macOS (MDM 또는 터미널)
  ```bash
  sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain /path/to/ca.pem
  ```
- Linux (Ubuntu / Debian)
  ```bash
  sudo cp ca.pem /usr/local/share/ca-certificates/withhuman-ca.crt
  sudo update-ca-certificates
  ```
- Linux (RHEL / Rocky)
  ```bash
  sudo cp ca.pem /etc/pki/ca-trust/source/anchors/withhuman-ca.crt
  sudo update-ca-trust
  ```

---

### 5단계. 파일럿 직원 PC에 스크립트로 에이전트 배포하기

중앙 서버가 떴으면 일부 파일럿 사용자에게 키와 스크립트만 넘겨 에이전트 훅을 자동 설치하게 합니다. 직원 PC에는 Python 3.8 이상만 있으면 됩니다.

#### 1) 파일럿 직원별 키 발급 (보안담당자 앱 또는 CLI)

- **보안담당자 앱에서 발급 (가장 간단)**: WithHuman 뷰어 앱(보안담당자 모드)의 **키 관리** 메뉴에서 파일럿 직원 이메일을 입력해 키를 발급하고 생성된 `whk_...` 값을 복사해 전달합니다. (키 해지·목록 조회도 같은 화면에서 바로 처리합니다.)
- **서버 CLI(`curl`)로 일괄 발급할 때**:
  ```bash
  curl -fsS --cacert /etc/withhuman/tls/ca.pem \
    -X POST \
    -H "Authorization: Bearer <ADMIN_TOKEN>" \
    -H "Content-Type: application/json" \
    -d '{}' \
    https://<서버>:8080/v1/admin/users/pilot1@company.com/keys
  ```
  응답의 `key` 값(`whk_...`)을 해당 직원에게 전달합니다.

#### 2) 배포 방식 A (폐쇄망 및 PC 전체 적용 권장)

저장소의 `deploy/client/` 폴더와 서버의 `/etc/withhuman/tls/ca.pem`을 zip 파일 하나로 묶어 파일럿 직원에게 전달합니다. 직원은 압축을 풀고 아래 명령 한 줄만 실행하면 됩니다.

- Windows (PowerShell)
  ```powershell
  # 자체 CA 환경이면 첫 줄로 OS 신뢰 루트에 등록합니다. (사내 PKI/공인 인증서면 생략)
  certutil -user -addstore -f Root .\ca.pem

  # 사용자 전체 프로젝트(--scope user)에 에이전트 훅 설치 및 서버 기기 자동 등록
  python .\deploy\client\configure.py --agent claude --scope user `
    --server https://<서버>:8080 --key <직원_whk_키>
  ```
- macOS / Linux
  ```bash
  python3 ./deploy/client/configure.py --agent claude --scope user \
    --server https://<서버>:8080 --key <직원_whk_키>
  ```

지원하는 `--agent` 값은 `claude`, `codex`, `cursor`, `copilot`, `antigravity`, `hermes`, `openclaw`입니다. 여러 에이전트를 쓰는 직원은 `--agent` 값만 바꿔 한 번씩 실행합니다. Claude Code에서 사용자가 훅을 끄지 못하게 강제하려면 관리자 권한으로 `--scope managed --managed-hooks-only`를 붙입니다.

#### 3) 배포 방식 B (GitHub 또는 사내 HTTP 미러가 열려 있을 때 원라이너)

특정 프로젝트 폴더 하나에만 빠르게 걸고 싶다면 기존 원격 스크립트를 그대로 씁니다. 사내 파일 서버에 `deploy/client/`를 올려 두고 `WITHHUMAN_BASE_URL`만 지정하면 외부 인터넷 없이도 동작합니다.

- Windows (PowerShell, 대상 프로젝트 폴더에서 실행)
  ```powershell
  $env:WITHHUMAN_SERVER = "https://<서버>:8080"
  $env:WITHHUMAN_KEY    = "<직원_whk_키>"
  $env:WITHHUMAN_AGENT  = "claude"
  # 사내 미러 사용 시: $env:WITHHUMAN_BASE_URL = "https://intranet.corp.internal/withhuman/client"
  irm https://raw.githubusercontent.com/BobWithHuman/withhuman-core/main/deploy/client/setup-project.ps1 | iex
  ```
- macOS / Linux (대상 프로젝트 폴더에서 실행)
  ```bash
  WITHHUMAN_SERVER=https://<서버>:8080 WITHHUMAN_KEY=<직원_whk_키> WITHHUMAN_AGENT=claude \
    curl -fsSL https://raw.githubusercontent.com/BobWithHuman/withhuman-core/main/deploy/client/setup-project.sh | bash
  ```

#### 4) 직원 실행 및 정상 연동 확인

스크립트 실행이 끝나면 직원은 터미널(또는 IDE)을 한 번 다시 연 뒤 평소처럼 Claude Code, Codex, Cursor 등을 사용하면 됩니다. Codex는 첫 실행 시 `/hooks` 메뉴에서 훅을 신뢰(Trust)해 줍니다. 이후 보안담당자 뷰어 앱이나 서버 DB에 해당 직원의 세션과 도구 호출 기록이 바로 올라옵니다.

---

### 6단계. 일반 직원용 뷰어 앱 설치 및 사용 안내 (직원 전달용)

파일럿 직원에게 스크립트 대신 **WithHuman Enterprise 뷰어 앱**을 배포할 때는 아래 안내문을 그대로 사내 메신저나 메일로 전달하면 됩니다. 직원은 별도 개발 도구나 DB 비밀번호 없이 1분 안에 끝낼 수 있습니다.

#### 직원이 보안팀에게서 받을 항목

- WithHuman 뷰어 실행 파일 (Windows: `withhuman-enterprise.exe`, macOS/Linux: 해당 OS 패키지)
- 회사 서버 주소 (`https://<서버>:8080`)
- 본인 전용 사용자 키 (`whk_...`)
- 자체 CA 환경인 경우에만 `ca.pem` 파일 (사내 GPO/MDM으로 미리 배포했다면 필요 없음)

#### 직원 PC 설치 및 사용 순서

1. **사내 자체 CA 1회 등록 (해당 시만)**:
   사내 PKI나 공인 인증서 환경이라면 건너뜁니다. `ca.pem`을 함께 받았다면 아래 명령 한 줄로 OS 신뢰 루트에 등록합니다.
   - Windows PowerShell: `certutil -user -addstore -f Root .\ca.pem`
   - Claude Code를 함께 쓰는 자체 CA 환경이라면 환경변수 `NODE_EXTRA_CA_CERTS=<ca.pem 경로>`도 추가합니다.
2. **뷰어 앱 실행 및 역할 선택**:
   받은 뷰어 앱을 실행하고 역할 선택 화면에서 **일반 직원**을 고릅니다.
3. **서버 주소와 사용자 키 입력**:
   회사 서버 주소(`https://<서버>:8080`)와 본인 키(`whk_...`)를 넣고 **키 확인**을 누릅니다. (자체 CA가 OS에 아직 없다면 `CA 인증서` 칸의 **파일 선택**으로 `ca.pem`을 지정합니다.)
4. **에이전트 선택 및 훅 자동 설치**:
   사용 중인 AI 에이전트(Claude Code, Codex, Cursor 등)를 체크하고 **내 세션 열기**를 누르면 PC에 훅이 자동으로 설치되고 서버에 기기가 등록됩니다. (모든 폴더에 적용하려면 폴더 칸을 비워 둡니다.)
5. **평소처럼 사용 및 내 기록 확인**:
   열려 있던 터미널이나 IDE를 한 번 다시 연 뒤 평소처럼 AI 에이전트를 사용합니다. Codex는 첫 실행 시 `/hooks`에서 WithHuman 훅을 한 번 신뢰(Trust)해 줍니다. 이후 앱의 **내 세션 기록** 탭에서 본인의 실행·허용·차단 이력만 확인할 수 있고, 좌측 **에이전트 훅** 탭에서 훅 설치 상태를 확인하거나 다시 설정할 수 있습니다.

---

## 6. 설치 후 Jev 서버와 모델 전환 (무중단)

설치 이후에도 서버를 재시작하지 않고 보안담당자 앱이나 관리 API로 Jev 주소, 모델명, 사내 CA, 타임아웃을 바로 테스트하고 교체합니다. 바꾼 설정은 `/var/lib/withhuman/jev.json`(권한 `0600`)에 저장되어 서버가 재부팅돼도 유지됩니다.

### 현재 Jev 설정 조회

```bash
curl -sS --cacert /etc/withhuman/tls/ca.pem \
  -H "Authorization: Bearer <ADMIN_TOKEN>" \
  https://<서버>:8080/v1/admin/jev
```

### 전환 전 실제 추론 연결 테스트

```bash
curl -sS --cacert /etc/withhuman/tls/ca.pem \
  -X POST \
  -H "Authorization: Bearer <ADMIN_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://gpu-jev.corp.internal:8443","model":"winnow:e4b","timeout_ms":5000}' \
  https://<서버>:8080/v1/admin/jev/test
```

정상 응답 예시: `{"ok":true,"url":"https://gpu-jev.corp.internal:8443","model":"winnow:e4b","latency_ms":312}`

### 즉시 적용 및 초기화

```bash
curl -sS --cacert /etc/withhuman/tls/ca.pem \
  -X PUT \
  -H "Authorization: Bearer <ADMIN_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://gpu-jev.corp.internal:8443","model":"winnow:e4b","timeout_ms":5000}' \
  https://<서버>:8080/v1/admin/jev
```

- TypeSafe API로 바꿀 때는 `"url": null`과 `"api_key": "<TYPESAFE_KEY>"`를 보냅니다.
- 사내 자체 CA가 필요한 GPU 서버라면 `"ca_cert_pem": "-----BEGIN CERTIFICATE-----\n..."`를 함께 넣습니다.
- 앱이나 API로 바꾼 설정을 지우고 `/etc/withhuman/server.env` 초기값으로 되돌릴 때는 `DELETE /v1/admin/jev`를 호출합니다.

---

## 7. 일상 운영 명령어

### 직원 키 발급, 조회, 해지

모든 `POST /v1/admin/*` 요청에는 `Content-Type: application/json` 헤더와 JSON 본문(`{}`)이 들어가야 합니다.

```bash
# 직원 키 발급 (응답의 key 값이 whk_...)
curl -sS --cacert /etc/withhuman/tls/ca.pem \
  -X POST \
  -H "Authorization: Bearer <ADMIN_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{}' \
  https://<서버>:8080/v1/admin/users/hong@company.com/keys

# 전체 키 목록 조회
curl -sS --cacert /etc/withhuman/tls/ca.pem \
  -H "Authorization: Bearer <ADMIN_TOKEN>" \
  https://<서버>:8080/v1/admin/keys

# 특정 키 즉시 해지 (이후 해당 키의 도구 호출 즉시 차단)
curl -sS --cacert /etc/withhuman/tls/ca.pem \
  -X POST \
  -H "Authorization: Bearer <ADMIN_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{}' \
  https://<서버>:8080/v1/admin/keys/<KEY_ID>/revoke
```

### 상태 점검과 장애 확인

```bash
# 서비스 상태
sudo systemctl status withhuman-server
sudo systemctl status wazuh-manager

# 실시간 로그
sudo journalctl -u withhuman-server -f

# 헬스체크 (200 {"status":"ok"} 확인)
curl -sS --cacert /etc/withhuman/tls/ca.pem https://<서버>:8080/healthz

# 포트 바인딩 확인 (8081, 8082, 9000, 55000은 반드시 127.0.0.1에만 있어야 정상)
ss -tlnp

# 서버 내부에서 PostgreSQL 직접 조회
PGPASSWORD=<VIEWER_PASSWORD> psql "host=<서버이름> port=15432 dbname=withhuman user=withhuman_viewer sslmode=verify-full sslrootcert=/etc/withhuman/tls/ca.pem"
```

### 버전 업그레이드

새 릴리스를 검증해 새 폴더에 풀고 `sudo ./install.sh`를 다시 실행하면 됩니다.

```bash
sha256sum -c withhuman-server-linux-x86_64.tar.gz.sha256
mkdir withhuman-server-new && tar xzf withhuman-server-linux-x86_64.tar.gz -C withhuman-server-new
cd withhuman-server-new
sudo ./install.sh
```

기존 `/etc/withhuman/server.env`(비밀번호, 토큰, Wazuh 설정), `/etc/withhuman/tls/*`, `/var/lib/withhuman/*`(PostgreSQL 데이터, `jev.json`)은 덮어쓰지 않고 그대로 유지됩니다. 바이너리만 교체한 뒤 서비스를 재시작하고 `/healthz` 응답까지 자동으로 확인합니다.
