#!/usr/bin/env bash
# The pilot server in one command, on Ubuntu x86_64 (run from the unpacked kit):
#
#   sudo bash withhuman-pilot/server-setup.sh --public-name <server IP or DNS>
#
# It installs the local Jev (Ollaya and the winnow:e4b model, kept loaded), the engine and the
# Wazuh manager (the server release), sets the Jev timeout, warms the model up and checks it,
# lets the Wazuh manager take a PC that enrolls again under the same name, opens the ports when
# ufw is on, and builds the zip every employee PC installs from. It prints the admin token, the
# viewer password and where the zip is.
#
# Options:
#   --public-name NAME   the address employee PCs reach the server at (needed the first time)
#   --server-tar FILE    the server release (default: withhuman-server-linux-x86_64.tar.gz in the
#                        current folder or beside the kit, else downloaded from server-v1.0.1)
#   --jev-url URL        use a Jev that already runs (https://, or http:// on loopback) instead of
#                        installing Ollaya here; --jev-model then names its model
#   --jev-key KEY        that Jev's key (jev-setup.sh prints it)
#   --jev-ca FILE        that Jev's CA certificate, when its certificate is not publicly trusted
#   --jev-model NAME     default winnow:e4b
#   --agent LIST         the agents the zip sets up by default (claude,codex,...)
#   -o FILE              the zip (default: withhuman-pilot.zip in the invoking user's home)
#
# Running it again is safe: what is already there is kept (tokens, certificate, model, data).
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
server_release="https://github.com/BobWithHuman/withhuman-enterprise/releases/download/server-v1.0.1/withhuman-server-linux-x86_64.tar.gz"
public_name="" server_tar="" jev_url="" jev_model="winnow:e4b" jev_key="" jev_ca="" agent="" out=""
die() { echo "오류: $*" >&2; exit 1; }
step() { echo; echo "== $*"; }
while [ $# -gt 0 ]; do
    case "$1" in
        --public-name) [ $# -ge 2 ] || die "--public-name 값이 없습니다"; public_name="$2"; shift ;;
        --server-tar) [ $# -ge 2 ] || die "--server-tar 값이 없습니다"; server_tar="$2"; shift ;;
        --jev-url) [ $# -ge 2 ] || die "--jev-url 값이 없습니다"; jev_url="$2"; shift ;;
        --jev-model) [ $# -ge 2 ] || die "--jev-model 값이 없습니다"; jev_model="$2"; shift ;;
        --jev-key) [ $# -ge 2 ] || die "--jev-key 값이 없습니다"; jev_key="$2"; shift ;;
        --jev-ca) [ $# -ge 2 ] || die "--jev-ca 값이 없습니다"; jev_ca="$2"; shift ;;
        --agent) [ $# -ge 2 ] || die "--agent 값이 없습니다"; agent="$2"; shift ;;
        -o) [ $# -ge 2 ] || die "-o 값이 없습니다"; out="$2"; shift ;;
        -h|--help) sed -n '2,25p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
        *) die "알 수 없는 옵션: $1" ;;
    esac
    shift
done

[ "$(id -u)" = 0 ] || die "sudo로 실행하세요: sudo bash $0 --public-name <서버 주소>"
[ "$(uname -s)-$(uname -m)" = "Linux-x86_64" ] || die "Linux x86_64 서버에서만 됩니다 (지금: $(uname -s) $(uname -m))"
command -v systemctl >/dev/null || die "systemd가 없는 서버입니다"
for tool in curl tar openssl python3; do
    command -v "$tool" >/dev/null || die "$tool 이(가) 없습니다 (sudo apt-get install -y $tool)"
done
env_file=/etc/withhuman/server.env
if [ -n "$jev_ca" ]; then
    [ -f "$jev_ca" ] || die "--jev-ca 파일이 없습니다: $jev_ca"
    jev_ca="$(cd "$(dirname "$jev_ca")" && pwd)/$(basename "$jev_ca")"
fi
case "$jev_url" in
    ""|https://*|http://127.0.0.1*|http://localhost*|http://\[::1\]*) ;;
    *) die "다른 서버의 Jev는 https로만 붙습니다: GPU 서버에서 jev-setup.sh를 실행하고 그 주소를 쓰세요" ;;
esac
[ -n "$public_name" ] || [ -f "$env_file" ] || die "--public-name <직원 PC가 접속할 서버 IP 또는 DNS>를 넣으세요"
owner="${SUDO_USER:-root}"
owner_home="$(getent passwd "$owner" | cut -d: -f6)"
out="${out:-$owner_home/withhuman-pilot.zip}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# 1. Local Jev
if [ -n "$jev_url" ]; then
    step "1/6 Jev: 이미 있는 Jev 사용 ($jev_url)"
else
    jev_url="http://127.0.0.1:11435"
    step "1/6 로컬 Jev (Ollaya + $jev_model)"
    bash "$here/jev-setup.sh" --local --jev-model "$jev_model" | grep -v '^$' | grep -v '^== '
fi

# 2. Engine and Wazuh manager
step "2/6 엔진 + Wazuh 매니저"
if [ -z "$server_tar" ]; then
    for candidate in "$PWD/withhuman-server-linux-x86_64.tar.gz" "$here/../withhuman-server-linux-x86_64.tar.gz"; do
        if [ -f "$candidate" ]; then server_tar="$candidate"; break; fi
    done
fi
if [ -z "$server_tar" ]; then
    echo "서버 릴리스 받는 중: server-v1.0.1"
    server_tar="$work/withhuman-server-linux-x86_64.tar.gz"
    curl -fL --progress-bar -o "$server_tar" "$server_release"
fi
[ -f "$server_tar" ] || die "서버 릴리스를 찾을 수 없습니다: $server_tar"
mkdir -p "$work/server"
tar xzf "$server_tar" -C "$work/server"
installer="$(find "$work/server" -maxdepth 2 -name install.sh | head -n1)"
[ -n "$installer" ] || die "$server_tar 안에 install.sh가 없습니다"
install_args=(--with-wazuh --jev-url "$jev_url" --jev-model "$jev_model")
[ -z "$jev_key" ] || install_args+=(--jev-key "$jev_key")
[ -z "$public_name" ] || install_args+=(--public-name "$public_name")
bash "$installer" "${install_args[@]}" </dev/null >"$work/install.log" 2>&1 || {
    cat "$work/install.log" >&2
    die "엔진 설치 실패"
}
grep -vE '^(viewer password|admin token):' "$work/install.log" | tail -n 5
env_value() { sed -n "s/^$1=//p" "$env_file" | tail -n1; }
admin_token="$(env_value WITHHUMAN_ADMIN_TOKEN)"
viewer_password="$(env_value WITHHUMAN_VIEWER_PASSWORD)"
[ -n "$admin_token" ] || die "$env_file 에 admin token이 없습니다"

# 3. Jev timeout: a cold or busy model gets the longest wait the engine allows.
step "3/6 Jev 대기 시간"
restart=0
if grep -q '^JEV_TIMEOUT_MS=' "$env_file"; then
    echo "그대로 둠: $(grep '^JEV_TIMEOUT_MS=' "$env_file")"
else
    echo "JEV_TIMEOUT_MS=10000" >>"$env_file"
    echo "JEV_TIMEOUT_MS=10000"
    restart=1
fi
if [ -n "$jev_ca" ]; then
    if ! cmp -s "$jev_ca" /etc/withhuman/tls/jev-ca.pem; then
        install -m 644 "$jev_ca" /etc/withhuman/tls/jev-ca.pem
        restart=1
    fi
    if ! grep -q '^JEV_CA_CERT=' "$env_file"; then
        echo "JEV_CA_CERT=/etc/withhuman/tls/jev-ca.pem" >>"$env_file"
        restart=1
    fi
    echo "Jev CA: /etc/withhuman/tls/jev-ca.pem"
fi
[ "$restart" = 0 ] || systemctl restart withhuman-server
for _ in $(seq 1 60); do
    curl -fsk https://127.0.0.1:8080/healthz >/dev/null 2>&1 && break
    sleep 1
done
curl -fsk https://127.0.0.1:8080/healthz >/dev/null 2>&1 || die "엔진이 뜨지 않습니다: sudo journalctl -u withhuman-server -n 50"

# 4. Warm the model up and check it through the engine
step "4/6 Jev 예열과 점검"
jev_ok=0 jev_latency=""
test_body="$(python3 - "$jev_url" "$jev_model" "${jev_key:-local}" "$jev_ca" <<'PY'
import json, sys
url, model, key, ca = sys.argv[1:5]
body = {"url": url, "model": model, "api_key": key}
if ca:
    body["ca_cert_pem"] = open(ca, encoding="utf-8").read()
print(json.dumps(body))
PY
)"
for attempt in 1 2 3; do
    reply="$(curl -sk --max-time 180 -X POST https://127.0.0.1:8080/v1/admin/jev/test \
        -H 'content-type: application/json' -H "Authorization: Bearer $admin_token" \
        -d "$test_body" || true)"
    jev_latency="$(printf '%s' "$reply" | python3 -c 'import json,sys
try: print(json.load(sys.stdin).get("latency_ms",""))
except Exception: print("")')"
    if printf '%s' "$reply" | grep -q '"ok":true'; then
        jev_ok=1
        echo "시도 $attempt: ok, ${jev_latency} ms"
        [ -n "$jev_latency" ] && [ "$jev_latency" -lt 3000 ] && break
    else
        echo "시도 $attempt: ${reply:-응답 없음}"
    fi
done

# 5. Wazuh: take a PC that enrolls again under the same name (a PC uninstalled and installed again)
step "5/6 Wazuh 재등록 허용"
ossec=/var/ossec/etc/ossec.conf
[ -f "$ossec" ] || die "$ossec 이(가) 없습니다 (Wazuh 매니저 설치 실패)"
if sed -n '/<auth>/,/<\/auth>/p' "$ossec" | grep -q '<after_registration_time>0</after_registration_time>'; then
    echo "이미 설정됨"
else
    cp -p "$ossec" "$ossec.bak-withhuman-force"
    python3 - "$ossec" <<'PY'
import re, sys
path = sys.argv[1]
text = open(path, encoding="utf-8").read()
force = ('<force><enabled>yes</enabled><key_mismatch>yes</key_mismatch>'
         '<disconnected_time enabled="yes">0</disconnected_time>'
         '<after_registration_time>0</after_registration_time></force>')
start, end = text.index("<auth>"), text.index("</auth>")
auth = text[start:end]
auth = re.sub(r"\s*<force>.*?</force>", "", auth, flags=re.S)
auth = auth.rstrip() + "\n    " + force + "\n  "
open(path, "w", encoding="utf-8").write(text[:start] + auth + text[end:])
PY
    systemctl restart wazuh-manager
    echo "설정함 (원본: $ossec.bak-withhuman-force)"
fi
if command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q '^Status: active'; then
    for port in 8080 15432 1514 1515; do ufw allow "$port/tcp" >/dev/null; done
    echo "ufw: 8080, 15432, 1514, 1515 열음"
fi

# 6. The zip for employee PCs
step "6/6 직원용 zip"
ca=/etc/withhuman/tls/ca.pem
server_name="$public_name"
if [ -z "$server_name" ]; then
    server_name="$(openssl x509 -in /etc/withhuman/tls/server.crt -noout -ext subjectAltName 2>/dev/null |
        tail -n1 | tr ',' '\n' | sed -n 's/^ *\(DNS\|IP Address\)://p' | head -n1)"
fi
[ -n "$server_name" ] || die "서버 주소를 알 수 없습니다: --public-name을 넣으세요"
bundle_args=(--server "https://$server_name:8080" -o "$work/withhuman-pilot.zip")
[ -f "$ca" ] && bundle_args+=(--ca "$ca")
[ -z "$agent" ] || bundle_args+=(--agent "$agent")
if sed -n '/<auth>/,/<\/auth>/p' "$ossec" | grep -q '<use_password>yes</use_password>' && [ -r /var/ossec/etc/authd.pass ]; then
    bundle_args+=(--wazuh-password "$(head -n1 /var/ossec/etc/authd.pass | tr -d '\r\n')")
fi
bash "$here/make-bundle.sh" "${bundle_args[@]}" >/dev/null
install -m 644 -o "$owner" "$work/withhuman-pilot.zip" "$out"
[ -f "$ca" ] && install -m 644 -o "$owner" "$ca" "$(dirname "$out")/withhuman-ca.pem"

echo
echo "================================================================"
echo "서버 주소        https://$server_name:8080"
echo "admin token      $admin_token"
echo "viewer password  $viewer_password"
if [ "$jev_ok" = 1 ]; then
    echo "Jev              ok, ${jev_latency} ms"
else
    echo "Jev              실패: 호출은 막히지 않고 판정 없이 기록됩니다 (sudo journalctl -u ollaya -n 50)"
fi
echo "직원용 zip       $out"
[ -f "$ca" ] && echo "CA 인증서        $(dirname "$out")/withhuman-ca.pem (보안담당자 앱에 넣음)"
echo "엔진 모드        $(env_value WITHHUMAN_MODE)"
echo "================================================================"
echo "admin token과 viewer password는 $env_file 에도 있습니다."
[ "$jev_ok" = 1 ] || exit 1
