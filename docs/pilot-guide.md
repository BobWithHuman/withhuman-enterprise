# WithHuman 파일럿 가이드

서버 한 대와 직원 PC 몇 대로 WithHuman을 짧게 써 보는 순서입니다. 아래 명령은 모두 테스트 서버(Ubuntu VM)와 직원 PC(리눅스 VM, GitHub의 Windows·macOS 실행 환경)에서 실제로 돌려 확인했습니다.

## 0. 필요한 것

파일은 모두 **이 저장소(`withhuman-enterprise`)의 릴리스**에서 받습니다. 다른 저장소는 받지 않아도 됩니다.

| 어디에 | 파일 | 릴리스 |
| --- | --- | --- |
| 서버 (Ubuntu x86_64) | `withhuman-server-linux-x86_64.tar.gz` | [server-v1.0.1](https://github.com/BobWithHuman/withhuman-enterprise/releases/tag/server-v1.0.1) |
| 서버 (직원용 zip 만들기) | `withhuman-pilot-kit.zip` | [v1.0.3](https://github.com/BobWithHuman/withhuman-enterprise/releases/tag/v1.0.3) |
| 보안담당자 PC | 앱 `WithHuman.Enterprise_1.0.13_*` (dmg · setup.exe · AppImage · deb) | [v1.0.3](https://github.com/BobWithHuman/withhuman-enterprise/releases/tag/v1.0.3) |
| 서버 (판정 모델) | Ollaya + `winnow:e4b` | 아래 1-1에서 설치 |

다른 저장소가 하는 일:

| 저장소 | 역할 | 파일럿에 필요? |
| --- | --- | --- |
| `withhuman-enterprise` (여기) | 앱, 직원 PC 설치 스크립트(`pilot/`), 서버 바이너리 릴리스 | 예 |
| `withhuman-core` | 엔진 원본 코드. 서버 바이너리는 `feat/server-binary`에서 빌드해 server-v1.0.1에 올려 둠 | 아니요 (엔진을 고쳐 다시 빌드할 때만) |
| `withhuman-viewer` | 개인 사용자 앱 | 아니요 |

구성:

```
직원 PC ──(훅, HTTPS 8080)──▶ 서버: 엔진 + PostgreSQL + 로컬 Jev
        ──(Wazuh 1514·1515)──▶        Wazuh 매니저
보안담당자 앱 ──(DB 15432 · 관리 API 8080)──▶ 서버
```

- 엔진 모드는 기본 **shadow**입니다. 호출을 막지 않고 판정을 기록만 합니다.
- 서버가 꺼지거나 닿지 않아도 직원의 에이전트는 막히지 않습니다.
- 직원의 프롬프트와 명령은 회사 서버 밖으로 나가지 않습니다. 판정 모델(Jev)이 서버 안에서 돕니다.

## 1. 서버 설치 (한 번)

### 1-1. 로컬 Jev

```bash
curl -fsSL https://ollaya.dev/install.sh | sh          # ollaya.service (127.0.0.1:11435)
sudo mkdir -p /etc/systemd/system/ollaya.service.d
printf '[Service]\nEnvironment="OLLAYA_KEEP_ALIVE=-1"\n' | sudo tee /etc/systemd/system/ollaya.service.d/keep-alive.conf
sudo systemctl daemon-reload && sudo systemctl restart ollaya
ollaya pull winnow:e4b                                  # 디스크 8 GB, 메모리 6–8 GB
```

`OLLAYA_KEEP_ALIVE=-1`은 모델을 메모리에 계속 올려 둡니다. 이 설정이 없으면 한동안 호출이 없을 때 모델이 내려가고, 다음 첫 호출 한두 번은 판정 없이 지나갑니다.

### 1-2. 엔진과 Wazuh 매니저

```bash
tar xzf withhuman-server-linux-x86_64.tar.gz
sudo ./install.sh --with-wazuh --public-name <서버 IP 또는 DNS> \
  --jev-url http://127.0.0.1:11435 --jev-model winnow:e4b
echo JEV_TIMEOUT_MS=10000 | sudo tee -a /etc/withhuman/server.env && sudo systemctl restart withhuman-server
```

설치가 끝나면 **admin token**과 **viewer password**가 나옵니다. 둘 다 보관합니다.

### 1-3. Jev 예열과 속도 확인

```bash
curl -sk -X POST -H 'content-type: application/json' -H 'Authorization: Bearer <admin token>' \
  -d '{"url":"http://127.0.0.1:11435","model":"winnow:e4b","api_key":"local"}' \
  https://127.0.0.1:8080/v1/admin/jev/test
```

- `"ok":true`가 나오고 `latency_ms`가 3000 안쪽이면 충분합니다.
- 10000에 가까우면 판정이 시간을 넘깁니다. 그때 호출은 막히지 않고 판정 없이 기록만 남습니다.

### 1-4. 같은 PC를 다시 설치해도 Wazuh가 바로 받도록

```bash
sudo sed -i 's#^  </auth>#    <force><enabled>yes</enabled><key_mismatch>yes</key_mismatch><disconnected_time enabled="yes">0</disconnected_time><after_registration_time>0</after_registration_time></force>\n  </auth>#' /var/ossec/etc/ossec.conf
sudo systemctl restart wazuh-manager
```

이 설정이 없으면 PC를 지웠다 1시간 안에 다시 설치할 때, 매니저가 같은 이름을 거절해 에이전트가 Disconnected로 남습니다.

### 1-5. 방화벽

| 포트 | 용도 |
| --- | --- |
| TCP 8080 | 엔진 (직원 훅, 관리 API) |
| TCP 15432 | 보안담당자 앱의 DB 조회 |
| TCP 1514 · 1515 | Wazuh 에이전트 이벤트 · 등록 |

11435(Jev)와 55000(Wazuh API)은 열지 않습니다.

## 2. 직원용 zip 만들기 (서버에서 한 번)

```bash
python3 -m zipfile -e withhuman-pilot-kit.zip .
sudo cp /etc/withhuman/tls/ca.pem . && sudo chown "$USER" ca.pem
bash withhuman-pilot/make-bundle.sh --server https://<서버>:8080 --ca ca.pem -o withhuman-pilot.zip
```

모든 직원에게 같은 `withhuman-pilot.zip`을 줍니다. 서버 주소와 인증서가 들어 있고, 키는 들어 있지 않습니다.

## 3. 직원 키 발급 (한 사람당 한 번)

```bash
curl -fsS --cacert ca.pem -X POST "https://<서버>:8080/v1/admin/users/<직원 이메일>/keys" \
  -H "Authorization: Bearer <admin token>" -H "Content-Type: application/json" -d '{}'
```

응답의 `whk_…`가 그 직원의 키입니다. 보안담당자 앱의 **키 관리**에서도 발급할 수 있습니다.

## 4. 직원 PC 설치

zip을 풀고 그 폴더에서 한 줄을 실행합니다. 직원 계정으로 실행하고 `sudo`는 붙이지 않습니다.

| OS | 명령 |
| --- | --- |
| Windows | `powershell -ExecutionPolicy Bypass -File .\install.ps1 -Key whk_...` |
| macOS / Linux | `bash install.sh --key whk_...` |

- Python 3.8 이상이 필요합니다.
- 관리자 권한을 한 번 묻습니다(Windows는 UAC 창). 인증서 등록과 Wazuh 에이전트 4.14.11 설치에 씁니다.
- 끝나면 열려 있는 터미널과 IDE를 닫았다 다시 엽니다.
- Windows는 **설정 > 앱 > 설치된 앱**에 "WithHuman 파일럿"이 생깁니다.

### 4-1. 에이전트 고르기

기본값은 Claude Code만입니다. 다른 에이전트는 `--agent`(Windows는 `-Agent`)로 함께 지정합니다.

```bash
bash install.sh --key whk_... --agent claude,codex,cursor
```

| 에이전트 | 처음 쓸 때 직원이 할 일 |
| --- | --- |
| `claude` | 없음 |
| `codex` | codex에서 `/hooks`를 열고 WithHuman 훅 신뢰 |
| `cursor` | 작업 폴더 신뢰 |
| `copilot` | 폴더 신뢰 (`~/.copilot/config.json`의 `trustedFolders` 또는 첫 질문에 답) |
| `antigravity` | 폴더 신뢰 |
| `hermes` | `hermes plugins enable withhuman` 후 `hermes gateway restart` |
| `openclaw` | Windows는 WSL 안에서 설치 |

PC에 없는 에이전트는 경고 후 건너뛰고, 설치 끝에 "연결하지 못한 에이전트"로 알려 줍니다.

### 4-2. 잘 붙었는지 보기

1. 에이전트를 새로 열고 아무 작업이나 하나 시킵니다.
2. 보안담당자 앱의 **보안 현황**이나 **기록 · 전체 세션**에 그 세션이 보이면 됩니다.

## 5. 보안담당자 앱

1. 앱을 설치하고 엽니다. 코드 서명이 없어서 Windows는 SmartScreen에서 **추가 정보 → 실행**, macOS는 오른쪽 클릭 → **열기**를 누릅니다.
2. **보안담당자**를 고르고 다음 값을 넣습니다.

   | 칸 | 값 |
   | --- | --- |
   | 서버 주소 | `https://<서버>:8080` (DB 주소는 자동으로 채워짐) |
   | CA 인증서 | 서버의 `/etc/withhuman/tls/ca.pem` 사본 |
   | DB 비밀번호 | 설치 때 나온 viewer password |
   | Admin 토큰 | 설치 때 나온 admin token |

3. **연결 확인**을 누른 뒤 **보안 콘솔 열기**를 누릅니다.
4. **macOS:** 처음 열 때 "로컬 네트워크의 기기를 찾도록 허용" 창이 뜨면 **허용**을 누릅니다. 놓쳤다면 시스템 설정 › 개인정보 보호 및 보안 › 로컬 네트워크에서 WithHuman Enterprise를 켭니다.

## 6. 끝낼 때 (순서 중요)

1. 직원 PC에서 먼저 지웁니다.
   - Windows: **설정 > 앱 > 설치된 앱 > WithHuman 파일럿 > 제거**
   - macOS / Linux: `bash install.sh --uninstall --remove-wazuh`
   - 훅, 키, 환경변수, CA 인증서, Wazuh 에이전트가 모두 지워집니다.
2. 그다음 서버에서 키를 해지합니다.

키를 먼저 해지하면 엔진이 그 PC의 호출을 모두 막습니다.

## 7. 문제 해결

| 증상 | 원인과 해결 |
| --- | --- |
| 보안 현황에 빨간 점과 `No route to host` (macOS) | 로컬 네트워크 권한이 꺼져 있습니다. 5번의 4를 따릅니다. |
| 보안 현황에 빨간 점과 다른 연결 오류 | 서버 15432 방화벽, viewer password, CA 파일을 확인합니다. |
| Wazuh 에이전트가 Disconnected | 1-4를 적용했는지 확인합니다. 바로 붙이려면 서버에서 `sudo /var/ossec/bin/agent_control -l`로 옛 ID를 찾아 `sudo /var/ossec/bin/manage_agents -r <ID>`를 실행합니다. |
| 호출 기록은 있는데 판정이 비어 있음 | 모델이 내려갔거나 느립니다. 1-1의 keep-alive와 1-3의 속도를 확인합니다. |
| 설치 중 "해지된 키입니다" | 새 키를 발급받아 다시 설치합니다. |
| Windows에서 "Python 3.8 이상이 없습니다" | python.org에서 Python을 설치하고 다시 실행합니다. |
| 서버 로그 | `sudo journalctl -u withhuman-server -f`, Wazuh는 `/var/ossec/logs/ossec.log` |
