# 파일럿 단말 설치 스크립트

직원 PC에서 한 번 실행하면 서버·키 확인 → CA 인증서 등록 → 에이전트 훅 연결 → Wazuh 에이전트(4.14.11) 설치까지 끝납니다.

## 보안담당자: 묶음 만들기

```bash
./pilot/make-bundle.sh --server https://<서버>:8080 --ca ca.pem -o withhuman-pilot.zip
# 선택: --agent claude,codex  --team dev  --wazuh-password <설치 때 나온 값>
```

`ca.pem`은 서버의 `/etc/withhuman/tls/ca.pem`입니다. 서버 주소는 묶음의 `pilot.env`에 들어가므로 직원은 키만 넣으면 됩니다.

## 직원: 실행

| OS | 명령 |
| --- | --- |
| Windows | `powershell -ExecutionPolicy Bypass -File .\install.ps1 -Key whk_...` |
| macOS / Linux | `./install.sh --key whk_...` |

- 관리자 권한은 CA 등록·Wazuh 설치에서만 한 번 묻습니다(Windows UAC, macOS·Linux sudo).
- 서버가 꺼지거나 닿지 않으면 훅은 호출을 막지 않고 통과시킵니다(Claude `--on-unreachable allow`, 그 밖의 에이전트는 설치 때 기록한 엔진 모드). 키를 해지하면 서버가 응답으로 막으므로, 끝낼 때는 해제 후 해지합니다.
- 해제: `install.ps1 -Uninstall` / `install.sh --uninstall` (훅·키·환경변수 삭제, Wazuh는 남김)
- 옵션: `--agent claude,codex`, `--team dev`, `--no-ca`, `--no-wazuh`, `--wazuh-manager HOST`, `--wazuh-password PW` (Windows는 `-Agent`, `-NoWazuh` 식)
