#!/usr/bin/env bash
# Builds the zip to hand pilot employees: install.sh, install.ps1, the hooks (client/), the
# server's CA and pilot.env with the server address, so an employee passes only their key.
#
#   ./pilot/make-bundle.sh --server https://<server>:8080 --ca ca.pem [--agent claude,codex]
#                          [--team dev] [--wazuh-password PW] [-o withhuman-pilot.zip]
#
# --ca is the server's /etc/withhuman/tls/ca.pem; leave it out when the server's certificate
# comes from a public or corporate CA the PCs already trust.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
server="" ca="" agent="" team="" wazuh_password="" out="withhuman-pilot.zip"
die() { echo "error: $*" >&2; exit 1; }
while [ $# -gt 0 ]; do
    case "$1" in
        --server) server="${2:?}"; shift ;;
        --ca) ca="${2:?}"; shift ;;
        --agent) agent="${2:?}"; shift ;;
        --team) team="${2:?}"; shift ;;
        --wazuh-password) wazuh_password="${2:?}"; shift ;;
        -o) out="${2:?}"; shift ;;
        -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
        *) die "unknown option: $1" ;;
    esac
    shift
done
case "$server" in https://*) ;; *) die "--server https://<server>:8080 is required" ;; esac
[ -z "$ca" ] || [ -f "$ca" ] || die "no such file: $ca"
command -v zip >/dev/null || die "zip is not installed"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
dir="$work/withhuman-pilot"
mkdir -p "$dir"
cp -R "$root/src-tauri/embedded_client" "$dir/client"
find "$dir/client" -name '__pycache__' -prune -exec rm -rf {} +
cp "$root/pilot/install.sh" "$root/pilot/install.ps1" "$root/pilot/pilot_helper.py" "$dir/"
chmod 755 "$dir/install.sh"
[ -z "$ca" ] || cp "$ca" "$dir/ca.pem"
{
    echo "WITHHUMAN_SERVER=${server%/}"
    [ -z "$agent" ] || echo "WITHHUMAN_AGENT=$agent"
    [ -z "$team" ] || echo "WITHHUMAN_TEAM=$team"
    [ -z "$wazuh_password" ] || echo "WAZUH_REGISTRATION_PASSWORD=$wazuh_password"
} > "$dir/pilot.env"

case "$out" in /*) ;; *) out="$PWD/$out" ;; esac
rm -f "$out"
(cd "$work" && zip -qr "$out" withhuman-pilot)
echo "$out"
