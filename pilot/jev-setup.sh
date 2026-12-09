#!/usr/bin/env bash
# The Jev (decision model) server, when it is not the engine's server (run from the unpacked kit):
#
#   sudo bash withhuman-pilot/jev-setup.sh --public-name <this server's IP or DNS>
#
# It installs Ollaya and the model (kept loaded) on 127.0.0.1:11435, and puts an HTTPS entrance in
# front of it (nginx, port 11443) with a certificate of its own and a key: the engine accepts a
# remote Jev over HTTPS only, and a request without the key is refused. It prints the line to run
# on the engine's server.
#
# Options:
#   --public-name NAME   the address the engine's server reaches this server at (needed the first time)
#   --jev-model NAME     default winnow:e4b
#   --port PORT          the HTTPS port, default 11443
#   --local              Ollaya and the model only, no HTTPS entrance (server-setup.sh uses this
#                        when the engine and the Jev share one server)
#
# Running it again is safe: the certificate, the key and the model are kept.
set -euo pipefail

public_name="" jev_model="winnow:e4b" port=11443 local_only=0
die() { echo "오류: $*" >&2; exit 1; }
step() { echo; echo "== $*"; }
while [ $# -gt 0 ]; do
    case "$1" in
        --public-name) [ $# -ge 2 ] || die "--public-name 값이 없습니다"; public_name="$2"; shift ;;
        --jev-model) [ $# -ge 2 ] || die "--jev-model 값이 없습니다"; jev_model="$2"; shift ;;
        --port) [ $# -ge 2 ] || die "--port 값이 없습니다"; port="$2"; shift ;;
        --local) local_only=1 ;;
        -h|--help) sed -n '2,19p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
        *) die "알 수 없는 옵션: $1" ;;
    esac
    shift
done

[ "$(id -u)" = 0 ] || die "sudo로 실행하세요: sudo bash $0 --public-name <이 서버 주소>"
[ "$(uname -s)" = Linux ] || die "Linux 서버에서만 됩니다"
command -v systemctl >/dev/null || die "systemd가 없는 서버입니다"
for tool in curl openssl python3; do
    command -v "$tool" >/dev/null || die "$tool 이(가) 없습니다 (sudo apt-get install -y $tool)"
done
conf=/etc/withhuman-jev
if [ "$local_only" = 0 ] && [ -z "$public_name" ] && [ ! -f "$conf/server.crt" ]; then
    die "--public-name <엔진 서버가 이 서버에 접속할 IP 또는 DNS>를 넣으세요"
fi
ollaya_url="http://127.0.0.1:11435"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

install_packages() {  # install_packages DEB_NAMES... (the RPM names are the same here but libgomp)
    [ $# -gt 0 ] || return 0
    echo "패키지 설치: $*"
    if command -v apt-get >/dev/null; then
        DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "$@" >/dev/null ||
            { apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "$@" >/dev/null; } ||
            die "$* 설치 실패 (sudo apt-get install $*)"
    elif command -v dnf >/dev/null; then
        dnf install -y -q "${@/libgomp1/libgomp}" >/dev/null || die "$* 설치 실패"
    else
        die "$* 을(를) 설치하세요"
    fi
}

# 1. Ollaya and the model
step "Ollaya + $jev_model"
if curl -fs --max-time 3 "$ollaya_url/api/version" >/dev/null 2>&1; then
    echo "Ollaya 실행 중: $ollaya_url"
else
    # A fresh Ubuntu lacks both: Ollaya ships as .tar.zst, and GGUF models need OpenMP.
    need=()
    command -v zstd >/dev/null || need+=(zstd)
    ldconfig -p | grep -q 'libgomp\.so\.1' || need+=(libgomp1)
    install_packages "${need[@]+"${need[@]}"}"
    if ! command -v ollaya >/dev/null && [ ! -x /usr/local/bin/ollaya ]; then
        curl -fsSL https://ollaya.dev/install.sh -o "$work/ollaya-install.sh"
        sh "$work/ollaya-install.sh" || die "Ollaya 설치 실패 (위 메시지 참고)"
    fi
fi
PATH="/usr/local/bin:$PATH"
if [ -f /etc/systemd/system/ollaya.service ]; then
    # Keep the model loaded: after an idle spell an unloaded model lets the next calls through
    # without a decision while it loads again.
    dropin=/etc/systemd/system/ollaya.service.d/keep-alive.conf
    if [ ! -f "$dropin" ]; then
        mkdir -p "$(dirname "$dropin")"
        printf '[Service]\nEnvironment="OLLAYA_KEEP_ALIVE=-1"\n' >"$dropin"
        systemctl daemon-reload
        systemctl restart ollaya
    fi
    systemctl enable ollaya >/dev/null 2>&1 || true
    systemctl is-active -q ollaya || systemctl start ollaya
fi
for _ in $(seq 1 30); do
    curl -fs "$ollaya_url/api/version" >/dev/null 2>&1 && break
    sleep 1
done
curl -fs "$ollaya_url/api/version" >/dev/null 2>&1 || die "Ollaya가 뜨지 않습니다 (sudo journalctl -u ollaya -n 50)"
has_model() {
    curl -fs "$ollaya_url/api/tags" | python3 -c 'import json, sys
sys.exit(0 if sys.argv[1] in [m.get("name") for m in json.load(sys.stdin).get("models", [])] else 1)' "$jev_model"
}
if has_model; then
    echo "모델 있음: $jev_model"
else
    echo "모델 받는 중: $jev_model (8 GB)"
    ollaya pull "$jev_model" || die "모델 받기 실패: $jev_model"
    has_model || die "모델이 목록에 없습니다: $jev_model"
fi
[ "$local_only" = 0 ] || exit 0

# 2. Certificate and key
step "인증서와 키"
mkdir -p "$conf" && chmod 755 "$conf"
if [ -f "$conf/server.crt" ] && [ -f "$conf/server.key" ] && [ -f "$conf/ca.pem" ]; then
    echo "그대로 둠: $conf"
    if [ -n "$public_name" ] && ! openssl x509 -in "$conf/server.crt" -noout -ext subjectAltName 2>/dev/null | grep -qF "$public_name"; then
        echo "경고: 지금 인증서는 $public_name 용이 아닙니다. 새로 만들려면 $conf 를 지우고 다시 실행하세요" >&2
    fi
else
    case "$public_name" in
        *[!0-9.]*) san="DNS:$public_name" ;;
        *) san="IP:$public_name" ;;
    esac
    case "$public_name" in *:*) san="IP:$public_name" ;; esac
    (
        umask 077
        openssl req -x509 -newkey rsa:3072 -nodes -days 3650 -subj "/CN=WithHuman Jev CA" \
            -keyout "$conf/ca.key" -out "$conf/ca.pem" \
            -addext "basicConstraints=critical,CA:true" -addext "keyUsage=critical,keyCertSign,cRLSign" 2>/dev/null
        openssl req -newkey rsa:3072 -nodes -subj "/CN=$public_name" \
            -keyout "$conf/server.key" -out "$work/server.csr" 2>/dev/null
        printf 'subjectAltName=%s\nbasicConstraints=CA:false\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n' "$san" >"$work/ext"
        openssl x509 -req -in "$work/server.csr" -CA "$conf/ca.pem" -CAkey "$conf/ca.key" \
            -CAcreateserial -days 825 -extfile "$work/ext" -out "$conf/server.crt" 2>/dev/null
    )
    chmod 644 "$conf/ca.pem" "$conf/server.crt"
    echo "만듦: $san"
fi
if [ ! -s "$conf/key" ]; then
    (umask 077; openssl rand -hex 32 >"$conf/key")
fi
key="$(tr -d '\r\n' <"$conf/key")"

# 3. HTTPS entrance
step "HTTPS 입구 (nginx, $port)"
fresh_nginx=0
if ! command -v nginx >/dev/null; then
    install_packages nginx
    fresh_nginx=1
fi
# nginx installed here serves nothing else: drop its welcome page on port 80.
[ "$fresh_nginx" = 0 ] || rm -f /etc/nginx/sites-enabled/default
cat >/etc/nginx/conf.d/withhuman-jev.conf <<EOF
# WithHuman Jev: HTTPS and the key in front of Ollaya (written by jev-setup.sh)
server {
    listen $port ssl;
    listen [::]:$port ssl;
    ssl_certificate     $conf/server.crt;
    ssl_certificate_key $conf/server.key;
    ssl_protocols TLSv1.2 TLSv1.3;
    client_max_body_size 8m;
    location / {
        if (\$http_authorization != "Bearer $key") { return 401; }
        proxy_set_header Authorization "";
        proxy_pass $ollaya_url;
        proxy_read_timeout 300s;
        proxy_buffering off;
    }
}
EOF
chmod 600 /etc/nginx/conf.d/withhuman-jev.conf
nginx -t -q || die "nginx 설정 오류 (sudo nginx -t)"
systemctl enable nginx >/dev/null 2>&1 || true
systemctl restart nginx
if command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q '^Status: active'; then
    ufw allow "$port/tcp" >/dev/null
    echo "ufw: $port 열음"
fi

# 4. Check: with the key through the certificate, and without the key
step "점검"
name="$public_name"
if [ -z "$name" ]; then
    name="$(openssl x509 -in "$conf/server.crt" -noout -ext subjectAltName 2>/dev/null |
        tail -n1 | tr ',' '\n' | sed -n 's/^ *\(DNS\|IP Address\)://p' | head -n1)"
fi
code_with="$(curl -s -o /dev/null -w '%{http_code}' --cacert "$conf/ca.pem" --resolve "$name:$port:127.0.0.1" \
    -H "Authorization: Bearer $key" "https://$name:$port/api/version" || true)"
code_without="$(curl -s -o /dev/null -w '%{http_code}' --cacert "$conf/ca.pem" --resolve "$name:$port:127.0.0.1" \
    "https://$name:$port/api/version" || true)"
echo "키 있음: $code_with, 키 없음: $code_without"
[ "$code_with" = 200 ] || die "HTTPS 입구가 Ollaya에 닿지 않습니다 (sudo tail /var/log/nginx/error.log)"
[ "$code_without" = 401 ] || die "키 없는 요청이 막히지 않습니다"

owner="${SUDO_USER:-root}"
owner_home="$(getent passwd "$owner" | cut -d: -f6)"
install -m 644 -o "$owner" "$conf/ca.pem" "$owner_home/withhuman-jev-ca.pem"

echo
echo "================================================================"
echo "Jev 주소   https://$name:$port"
echo "Jev 키     $key"
echo "Jev CA     $owner_home/withhuman-jev-ca.pem"
echo "================================================================"
echo "withhuman-jev-ca.pem을 엔진 서버로 복사한 뒤, 엔진 서버에서:"
echo
echo "  sudo bash withhuman-pilot/server-setup.sh --public-name <엔진 서버 주소> \\"
echo "    --jev-url https://$name:$port --jev-key $key --jev-ca withhuman-jev-ca.pem"
echo
echo "방화벽: 엔진 서버 → 이 서버 TCP $port 만 엽니다 (11435는 열지 않음)."
