# 파일럿 단말 설치 스크립트

전체 순서(서버 설치부터 끝낼 때까지)는 [docs/pilot-guide.md](../docs/pilot-guide.md)에 있습니다.

직원 PC에서 한 번 실행하면 서버·키 확인 → CA 인증서 등록 → 에이전트 훅 연결 → Wazuh 에이전트(4.14.11) 설치까지 끝납니다.

## 보안담당자: 묶음 만들기

서버에서 릴리스의 `withhuman-pilot-kit.zip`을 받아 풀고, 서버 주소와 CA를 넣어 직원용 zip을 만듭니다.

```bash
python3 -m zipfile -e withhuman-pilot-kit.zip .      # unzip이 있으면 unzip withhuman-pilot-kit.zip
sudo cp /etc/withhuman/tls/ca.pem . && sudo chown "$USER" ca.pem
bash withhuman-pilot/make-bundle.sh --server https://<서버>:8080 --ca ca.pem -o withhuman-pilot.zip
# 선택: --agent claude,codex  --team dev  --wazuh-password <설치 때 나온 값>
```

저장소에서는 `./pilot/make-bundle.sh …`로 같은 묶음을, `./pilot/make-bundle.sh --kit`로 키트를 만듭니다.

`ca.pem`은 서버의 `/etc/withhuman/tls/ca.pem`입니다. 서버 주소는 묶음의 `pilot.env`에 들어가므로 직원은 키만 넣으면 됩니다.

## 직원: 실행

| OS | 명령 |
| --- | --- |
| Windows | `powershell -ExecutionPolicy Bypass -File .\install.ps1 -Key whk_...` |
| macOS / Linux | `bash install.sh --key whk_...` |

- 관리자 권한은 CA 등록·Wazuh 설치에서만 한 번 묻습니다(Windows UAC, macOS·Linux sudo).
- 서버가 꺼지거나 닿지 않으면 훅은 호출을 막지 않고 통과시킵니다(Claude `--on-unreachable allow`, 그 밖의 에이전트는 설치 때 기록한 엔진 모드). 키를 해지하면 서버가 응답으로 막으므로, 끝낼 때는 해제 후 해지합니다.
- 해제: Windows는 **설정 > 앱 > 설치된 앱 > WithHuman 파일럿 > 제거** (훅·키·환경변수·CA 인증서·Wazuh 에이전트 모두 삭제). 명령으로는 `install.ps1 -Uninstall [-RemoveWazuh]` / `bash install.sh --uninstall [--remove-wazuh]`
- 같은 PC를 지웠다 다시 설치하면 Wazuh 매니저가 같은 이름을 1시간 동안 거절합니다(Disconnected). 서버에서 한 번:
  `sudo sed -i 's#^  </auth>#    <force><enabled>yes</enabled><key_mismatch>yes</key_mismatch><disconnected_time enabled="yes">0</disconnected_time><after_registration_time>0</after_registration_time></force>\n  </auth>#' /var/ossec/etc/ossec.conf && sudo systemctl restart wazuh-manager`
- 옵션: `--agent claude,codex,cursor,copilot,antigravity,hermes,openclaw` (PC에 없는 에이전트는 경고 후 건너뜀), `--team dev`, `--no-ca`, `--no-wazuh`, `--wazuh-manager HOST`, `--wazuh-password PW` (Windows는 `-Agent`, `-NoWazuh` 식)
