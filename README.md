# WithHuman Enterprise

직원들이 쓰는 AI 코딩 에이전트(Claude Code, Codex, Cursor 등)가 명령을 실행하기 전에, 회사 서버 한 대가 그 명령을 판정하고 기록합니다. 보안담당자는 앱으로 기록을 봅니다.

```
직원 PC  ──명령 실행 전──▶  회사 서버  ◀──기록 보기──  보안담당자 PC
(에이전트 + 훅)              (엔진 + 판정 모델 + Wazuh)     (앱)
```

설치는 이 순서로 세 곳에서 합니다. 파일은 모두 [v1.0.3 릴리스](https://github.com/BobWithHuman/withhuman-enterprise/releases/tag/v1.0.3)에 있습니다.

## ① 서버

Ubuntu x86_64 서버에서 [`withhuman-pilot-kit.zip`](https://github.com/BobWithHuman/withhuman-enterprise/releases/download/v1.0.3/withhuman-pilot-kit.zip)을 받아 실행합니다. `192.168.0.10` 자리에 직원 PC가 접속할 서버 주소를 넣습니다.

```bash
python3 -m zipfile -e withhuman-pilot-kit.zip .
sudo bash withhuman-pilot/server-setup.sh --public-name 192.168.0.10
```

15분쯤 걸리고(판정 모델 8 GB 다운로드 포함), 끝에 이렇게 나옵니다.

```
admin token      3f9c…          ← 보안담당자 앱에 넣음
viewer password  a71e…          ← 보안담당자 앱에 넣음
Jev              ok, 124 ms
직원용 zip       /home/me/withhuman-pilot.zip
CA 인증서        /home/me/withhuman-ca.pem   ← 보안담당자 앱에 넣음
```

방화벽에서 TCP 8080, 15432, 1514, 1515를 엽니다.

판정 모델은 기본으로 `winnow:e4b`를 받습니다(서버 GPU 메모리 8 GB 이상). 다른 모델을 받으려면 이름을 붙입니다.

```bash
sudo bash withhuman-pilot/server-setup.sh --public-name 192.168.0.10 --jev-model <모델 이름>
```

회사에 이미 돌고 있는 Jev가 있으면 그 주소를 붙입니다. 이때는 이 서버에 모델을 받지 않습니다.

```bash
sudo bash withhuman-pilot/server-setup.sh --public-name 192.168.0.10 --jev-url https://<Jev 서버>:11443
```

### 판정 모델(Jev)을 다른 GPU 서버에서 돌릴 때

먼저 GPU 서버에서 키트를 풀고 실행합니다. `192.168.0.20` 자리에 GPU 서버 주소를 넣습니다.

```bash
sudo bash withhuman-pilot/jev-setup.sh --public-name 192.168.0.20
```

끝에 엔진 서버에서 칠 명령이 그대로 나옵니다. `withhuman-jev-ca.pem`을 엔진 서버로 복사한 뒤, 위의 `server-setup.sh` 대신 그 명령을 실행합니다.

```bash
sudo bash withhuman-pilot/server-setup.sh --public-name 192.168.0.10 \
  --jev-url https://192.168.0.20:11443 --jev-key <키> --jev-ca withhuman-jev-ca.pem
```

방화벽은 엔진 서버에서 GPU 서버 TCP 11443으로 가는 길만 엽니다.

## ② 직원 PC

서버에서 그 직원의 키를 만듭니다.

```bash
sudo bash withhuman-pilot/key.sh new kim@company.com
```

직원에게 `withhuman-pilot.zip`과 키(`whk_…`)를 줍니다. 직원은 zip을 풀고, 그 폴더에서 자기 OS에 맞는 줄을 실행합니다.

```bash
bash install.sh --key whk_...                                               # macOS, Linux
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Key whk_...         # Windows
```

관리자 비밀번호를 한 번 묻습니다. 끝나면 터미널과 IDE를 껐다 켭니다. Python 3.8 이상이 있어야 합니다.

Claude Code 말고 다른 에이전트도 쓰면 `--agent claude,codex,cursor`를 붙입니다(Windows는 `-Agent`). 고를 수 있는 것은 `claude`, `codex`, `cursor`, `copilot`, `antigravity`, `hermes`, `openclaw`입니다.

## ③ 보안담당자 PC

앱을 받아 설치합니다.

| OS | 파일 |
| --- | --- |
| macOS (Apple 칩) | [`WithHuman.Enterprise_1.0.13_aarch64.dmg`](https://github.com/BobWithHuman/withhuman-enterprise/releases/download/v1.0.3/WithHuman.Enterprise_1.0.13_aarch64.dmg) |
| macOS (Intel) | [`WithHuman.Enterprise_1.0.13_x64.dmg`](https://github.com/BobWithHuman/withhuman-enterprise/releases/download/v1.0.3/WithHuman.Enterprise_1.0.13_x64.dmg) |
| Windows | [`WithHuman.Enterprise_1.0.13_x64-setup.exe`](https://github.com/BobWithHuman/withhuman-enterprise/releases/download/v1.0.3/WithHuman.Enterprise_1.0.13_x64-setup.exe) |
| Linux | [`.AppImage`](https://github.com/BobWithHuman/withhuman-enterprise/releases/download/v1.0.3/WithHuman.Enterprise_1.0.13_amd64.AppImage), [`.deb`](https://github.com/BobWithHuman/withhuman-enterprise/releases/download/v1.0.3/WithHuman.Enterprise_1.0.13_amd64.deb) |

코드 서명이 없어서 처음 열 때 막힙니다. macOS는 앱을 오른쪽 클릭해 **열기**, Windows는 **추가 정보**를 누른 뒤 **실행**을 누릅니다.

앱에서 **보안담당자**를 고르고 서버가 출력한 값을 넣습니다.

| 앱의 칸 | 넣을 것 |
| --- | --- |
| 서버 주소 | `https://192.168.0.10:8080` |
| CA 인증서 | `withhuman-ca.pem` |
| DB 비밀번호 | viewer password |
| Admin 토큰 | admin token |

macOS에서 "로컬 네트워크의 기기를 찾도록 허용" 창이 뜨면 **허용**을 누릅니다. 누르지 않으면 보안 현황에 빨간 점과 `No route to host`가 뜹니다.

## 끝낼 때

직원 PC에서 먼저 지우고, 그다음 서버에서 키를 해지합니다. 순서를 바꾸면 그 PC의 에이전트가 모든 명령을 거절당합니다.

```bash
bash install.sh --uninstall --remove-wazuh                 # 직원 PC (macOS, Linux)
sudo bash withhuman-pilot/key.sh revoke kim@company.com    # 서버
```

Windows 직원 PC는 **설정 > 앱 > 설치된 앱 > WithHuman 파일럿 > 제거**로 지웁니다.

## 더 보기

- [docs/pilot-guide.md](docs/pilot-guide.md): 에이전트별 첫 사용, 문제 해결
- [docs/deployment.md](docs/deployment.md): 정식 배포(앱 빌드와 서명, 사내 인증서, 기존 Wazuh 연동, 개발 모드)
- 이 저장소 하나만 있으면 됩니다. 엔진 원본 코드는 [`withhuman-core`](https://github.com/BobWithHuman/withhuman-core)에 있고, 엔진을 고쳐 다시 빌드할 때만 필요합니다.
