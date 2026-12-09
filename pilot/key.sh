#!/usr/bin/env bash
# Employee keys on the pilot server, without copying the admin token around:
#
#   sudo bash withhuman-pilot/key.sh new kim@company.com      # prints the new whk_... key
#   sudo bash withhuman-pilot/key.sh revoke kim@company.com   # revokes every key of that employee
#   sudo bash withhuman-pilot/key.sh list
#
# It reads the admin token from /etc/withhuman/server.env and talks to the engine on this server.
set -euo pipefail

die() { echo "오류: $*" >&2; exit 1; }
usage() { sed -n '2,7p' "$0" | sed 's/^# \{0,1\}//'; exit "${1:-0}"; }
[ $# -ge 1 ] || usage 1
action="$1"; shift
case "$action" in -h|--help) usage 0 ;; esac
[ "$(id -u)" = 0 ] || die "sudo로 실행하세요: sudo bash $0 $action $*"
env_file=/etc/withhuman/server.env
[ -r "$env_file" ] || die "$env_file 이(가) 없습니다. 먼저 server-setup.sh로 서버를 설치하세요"
token="$(sed -n 's/^WITHHUMAN_ADMIN_TOKEN=//p' "$env_file" | tail -n1)"
[ -n "$token" ] || die "$env_file 에 admin token이 없습니다"
base="https://127.0.0.1:8080/v1/admin"

call() {  # call METHOD PATH
    local args=(-sk --max-time 30 -X "$1" -H "Authorization: Bearer $token" -w '\n%{http_code}')
    [ "$1" = POST ] && args+=(-H 'Content-Type: application/json' -d '{}')
    local out code
    out="$(curl "${args[@]}" "$base$2")" || die "엔진에 닿지 않습니다 (sudo systemctl status withhuman-server)"
    code="${out##*$'\n'}"
    body="${out%$'\n'*}"
    case "$code" in 2*) ;; *) die "엔진 응답 $code: $body" ;; esac
}
email_arg() {
    [ $# -ge 1 ] && [ -n "$1" ] || die "직원 이메일을 넣으세요: sudo bash $0 $action kim@company.com"
    case "$1" in *@*) ;; *) die "이메일이 아닙니다: $1" ;; esac
    python3 -c 'import sys, urllib.parse; print(urllib.parse.quote(sys.argv[1], safe="@"))' "$1"
}

case "$action" in
    new)
        email="$(email_arg "$@")"
        call POST "/users/$email/keys"
        key="$(printf '%s' "$body" | python3 -c 'import json, sys; print(json.load(sys.stdin)["key"])')"
        echo "$1 의 키:"
        echo "$key"
        ;;
    revoke)
        email="$(email_arg "$@")"
        call POST "/users/$email/revoke"
        echo "$1 의 키를 모두 해지했습니다"
        ;;
    list)
        call GET "/keys"
        printf '%s' "$body" | python3 -c "$(cat <<'PY'
import json, sys, time
def when(ms):
    return time.strftime("%Y-%m-%d %H:%M", time.localtime(ms / 1000)) if ms else "-"
data = json.load(sys.stdin)
keys = data.get("keys", []) if isinstance(data, dict) else data
print(f"{'직원':32} {'상태':6} 마지막 사용")
for k in sorted(keys, key=lambda k: (k.get("user") or "", -(k.get("created_at") or 0))):
    state = "해지됨" if k.get("revoked_at") else "사용 중"
    print(f"{k.get('user') or '-':32} {state:6} {when(k.get('last_used_at'))}")
PY
)"
        ;;
    *) usage 1 ;;
esac
