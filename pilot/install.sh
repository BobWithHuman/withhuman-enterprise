#!/usr/bin/env bash
# WithHuman pilot workstation setup for macOS and Linux.
#
#   ./install.sh --key whk_...                                  (server from pilot.env)
#   ./install.sh --server https://<server>:8080 --key whk_... [--agent claude,codex] [--team dev]
#   ./install.sh --uninstall                                    (hooks, key and variables out)
#
# 1. checks the key against the server, 2. trusts the server's CA (ca.pem beside this script),
# 3. connects each agent's hooks to the server, 4. installs the Wazuh agent pointed at it.
# Run it as the employee (not with sudo): it asks for sudo only for steps 2 and 4.
#
# Options: --no-ca (CA from public or corporate PKI), --no-wazuh, --wazuh-manager HOST,
# --wazuh-password PW (when the server was installed with --wazuh-enroll-password).
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
wazuh_version="4.14.11"

server="" key="" agents="" team="" wazuh_manager="" wazuh_password=""
# pilot.env is written by make-bundle.sh: WITHHUMAN_SERVER, WITHHUMAN_AGENT, WITHHUMAN_TEAM,
# WAZUH_MANAGER, WAZUH_REGISTRATION_PASSWORD. Read as plain NAME=value lines, never run.
if [ -f "$here/pilot.env" ]; then
    while IFS='=' read -r name value; do
        value="${value%$'\r'}"
        case "$name" in
            WITHHUMAN_SERVER) server="$value" ;;
            WITHHUMAN_AGENT) agents="$value" ;;
            WITHHUMAN_TEAM) team="$value" ;;
            WAZUH_MANAGER) wazuh_manager="$value" ;;
            WAZUH_REGISTRATION_PASSWORD) wazuh_password="$value" ;;
        esac
    done < "$here/pilot.env"
fi
server="${WITHHUMAN_SERVER:-$server}"
key="${WITHHUMAN_KEY:-}"
agents="${WITHHUMAN_AGENT:-${agents:-claude}}"
with_ca=1 with_wazuh=1 uninstall=0

die() { echo "오류: $*" >&2; exit 1; }
step() { printf '\n== %s\n' "$*"; }

while [ $# -gt 0 ]; do
    case "$1" in
        --server) [ $# -ge 2 ] || die "--server 값이 없습니다"; server="$2"; shift ;;
        --key) [ $# -ge 2 ] || die "--key 값이 없습니다"; key="$2"; shift ;;
        --agent) [ $# -ge 2 ] || die "--agent 값이 없습니다"; agents="$2"; shift ;;
        --team) [ $# -ge 2 ] || die "--team 값이 없습니다"; team="$2"; shift ;;
        --wazuh-manager) [ $# -ge 2 ] || die "--wazuh-manager 값이 없습니다"; wazuh_manager="$2"; shift ;;
        --wazuh-password) [ $# -ge 2 ] || die "--wazuh-password 값이 없습니다"; wazuh_password="$2"; shift ;;
        --no-ca) with_ca=0 ;;
        --no-wazuh) with_wazuh=0 ;;
        --uninstall) uninstall=1 ;;
        -h|--help) sed -n '2,14p' "$0"; exit 0 ;;
        *) die "모르는 옵션: $1 (--help)" ;;
    esac
    shift
done

[ "$(id -u)" != 0 ] || die "sudo 없이 직원 계정으로 실행하세요 (훅은 그 계정에 설치됩니다)"
python="$(command -v python3 || true)"
[ -n "$python" ] || die "python3이 없습니다 (3.8 이상 필요)"
"$python" -c 'import sys; sys.exit(sys.version_info < (3, 8))' || die "python3 3.8 이상이 필요합니다"
configure="$here/client/configure.py"
helper="$here/pilot_helper.py"
[ -f "$configure" ] || die "$configure 이(가) 없습니다. 묶음을 통째로 풀었는지 확인하세요"

if [ "$uninstall" = 1 ]; then
    step "훅 해제"
    "$python" "$configure" --reset
    step "환경변수 해제"
    "$python" "$helper" claude-env clear
    "$python" "$helper" env-clear
    rm -f "$HOME/.config/withhuman/key"
    echo
    echo "완료. 열려 있는 터미널·IDE를 모두 닫았다 다시 여세요."
    echo "Wazuh 에이전트는 회사 자산이라 남겨 둡니다. 지우려면:"
    if [ "$(uname -s)" = Darwin ]; then
        echo "  sudo /Library/Ossec/bin/wazuh-control stop && sudo /bin/rm -r /Library/Ossec && sudo pkgutil --forget com.wazuh.pkg.wazuh-agent"
    else
        echo "  sudo systemctl disable --now wazuh-agent && sudo apt-get remove -y wazuh-agent   (RHEL: sudo rpm -e wazuh-agent)"
    fi
    exit 0
fi

[ -n "$server" ] || die "--server https://<서버>:8080 이 필요합니다"
[ -n "$key" ] || die "--key whk_... 가 필요합니다 (보안담당자에게 받은 키)"
case "$server" in https://*) ;; *) die "서버 주소는 https:// 로 시작해야 합니다: $server" ;; esac
server="${server%/}"

ca=""
if [ -f "$here/ca.pem" ]; then
    mkdir -p "$HOME/.withhuman"
    cp "$here/ca.pem" "$HOME/.withhuman/ca.pem"
    chmod 644 "$HOME/.withhuman/ca.pem"
    ca="$HOME/.withhuman/ca.pem"
fi

step "1/4 서버·키 확인"
user="$("$python" "$helper" check --server "$server" --key "$key" ${ca:+--ca "$ca"})"
echo "인증됨: $user"
engine_mode="$("$python" "$helper" mode --server "$server" --key "$key" ${ca:+--ca "$ca"})"
echo "엔진 모드: $engine_mode (서버가 꺼지면 훅은 호출을 막지 않고 통과시킵니다)"

step "2/4 CA 인증서 등록"
if [ -z "$ca" ]; then
    echo "ca.pem이 없어 건너뜁니다 (공인·사내 PKI 인증서 서버)"
elif [ "$with_ca" = 0 ]; then
    echo "--no-ca: 건너뜁니다"
else
    case "$(uname -s)" in
        Darwin)
            sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain "$ca" ;;
        Linux)
            if command -v update-ca-certificates >/dev/null; then
                sudo cp "$ca" /usr/local/share/ca-certificates/withhuman-ca.crt
                sudo update-ca-certificates >/dev/null
            elif command -v update-ca-trust >/dev/null; then
                sudo cp "$ca" /etc/pki/ca-trust/source/anchors/withhuman-ca.crt
                sudo update-ca-trust
            else
                echo "OS 신뢰 저장소를 찾지 못했습니다. 훅은 $ca 를 직접 읽으므로 그대로 진행합니다"
            fi ;;
    esac
    echo "등록됨: $ca"
fi

step "3/4 에이전트 훅 연결 ($agents)"
IFS=',' read -r -a agent_list <<< "$agents"
for agent in "${agent_list[@]}"; do
    agent="$(echo "$agent" | tr -d '[:space:]')"
    [ -n "$agent" ] || continue
    echo "-- $agent"
    # SSL_CERT_FILE only for configure.py's own registration call, never exported.
    if [ -n "$ca" ]; then run_env=(env SSL_CERT_FILE="$ca"); else run_env=(env); fi
    # Claude's hook lets calls through while the engine cannot be reached, so a downed server
    # never stops the user's work; the other agents' bridges follow the engine's mode (step 1).
    unreachable=()
    [ "$agent" = claude ] && unreachable=(--on-unreachable allow)
    "${run_env[@]}" "$python" "$configure" --agent "$agent" --scope user \
        --server "$server" --key "$key" ${team:+--team "$team"} ${unreachable[@]+"${unreachable[@]}"}
    if [ "$agent" = claude ]; then
        "$python" "$helper" claude-env set --key "$key" ${ca:+--ca "$ca"}
        echo "~/.claude/settings.json: WITHHUMAN_KEY${ca:+, NODE_EXTRA_CA_CERTS} 설정"
    fi
done

step "4/4 Wazuh 에이전트 ($wazuh_version)"
wazuh_installed() { [ -x /Library/Ossec/bin/wazuh-control ] || [ -x /var/ossec/bin/wazuh-control ]; }
if [ "$with_wazuh" = 0 ]; then
    echo "--no-wazuh: 건너뜁니다"
elif wazuh_installed; then
    echo "이미 설치되어 있어 건너뜁니다"
else
    manager="${wazuh_manager:-$("$python" "$helper" host --server "$server")}"
    base="https://packages.wazuh.com/4.x"
    work="$(mktemp -d)"
    trap 'rm -rf "$work"' EXIT
    case "$(uname -s)" in
        Darwin)
            [ "$(uname -m)" = arm64 ] && arch=arm64 || arch=intel64
            curl -fL --progress-bar -o "$work/wazuh-agent.pkg" "$base/macos/wazuh-agent-$wazuh_version-1.$arch.pkg"
            { echo "WAZUH_MANAGER='$manager'"
              [ -z "$wazuh_password" ] || echo "WAZUH_REGISTRATION_PASSWORD='$wazuh_password'"
            } | sudo tee /tmp/wazuh_envs >/dev/null
            sudo installer -pkg "$work/wazuh-agent.pkg" -target /
            sudo rm -f /tmp/wazuh_envs
            sudo /Library/Ossec/bin/wazuh-control start ;;
        Linux)
            wazuh_env=(WAZUH_MANAGER="$manager")
            [ -z "$wazuh_password" ] || wazuh_env+=(WAZUH_REGISTRATION_PASSWORD="$wazuh_password")
            if command -v dpkg >/dev/null; then
                arch="$(dpkg --print-architecture)"
                file="$work/wazuh-agent_${wazuh_version}-1_$arch.deb"
                curl -fL --progress-bar -o "$file" "$base/apt/pool/main/w/wazuh-agent/wazuh-agent_${wazuh_version}-1_$arch.deb"
                chmod 644 "$file"; chmod 755 "$work"
                sudo "${wazuh_env[@]}" apt-get install -y "$file"
                sudo apt-mark hold wazuh-agent >/dev/null
            elif command -v rpm >/dev/null; then
                arch="$(uname -m)"
                file="$work/wazuh-agent-$wazuh_version-1.$arch.rpm"
                curl -fL --progress-bar -o "$file" "$base/yum/wazuh-agent-$wazuh_version-1.$arch.rpm"
                sudo "${wazuh_env[@]}" rpm -ihv "$file"
            else
                die "dpkg도 rpm도 없어 Wazuh 에이전트를 설치하지 못했습니다 (--no-wazuh로 건너뛰기)"
            fi
            sudo systemctl daemon-reload
            sudo systemctl enable --now wazuh-agent ;;
        *) die "지원하지 않는 OS: $(uname -s)" ;;
    esac
    echo "설치됨: 매니저 $manager"
fi

echo
echo "완료 ($user). 열려 있는 터미널·IDE를 모두 닫았다 다시 연 뒤 에이전트를 쓰세요."
echo "해제: $0 --uninstall"
