#!/usr/bin/env bash
# Builds the zip to hand pilot employees: install.sh, install.ps1, the hooks (client/), the
# server's CA and pilot.env with the server address, so an employee passes only their key.
#
#   ./pilot/make-bundle.sh --server https://<server>:8080 --ca ca.pem [--agent claude,codex]
#                          [--team dev] [--wazuh-password PW] [-o withhuman-pilot.zip]
#   ./pilot/make-bundle.sh --kit [-o withhuman-pilot-kit.zip]
#
# --ca is the server's /etc/withhuman/tls/ca.pem; leave it out when the server's certificate
# comes from a public or corporate CA the PCs already trust. --kit makes the release asset: the
# same files with no server, plus this script, so the bundle can be made on the server from the
# unpacked kit (./withhuman-pilot/make-bundle.sh --server ... --ca /etc/withhuman/tls/ca.pem).
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
# In the repository the hooks are the app's embedded client; in an unpacked kit, client/ beside.
if [ -d "$here/../src-tauri/embedded_client" ]; then
    client="$here/../src-tauri/embedded_client"
else
    client="$here/client"
fi
server="" ca="" agent="" team="" wazuh_password="" out="" kit=0
die() { echo "error: $*" >&2; exit 1; }
while [ $# -gt 0 ]; do
    case "$1" in
        --server) server="${2:?}"; shift ;;
        --ca) ca="${2:?}"; shift ;;
        --agent) agent="${2:?}"; shift ;;
        --team) team="${2:?}"; shift ;;
        --wazuh-password) wazuh_password="${2:?}"; shift ;;
        -o) out="${2:?}"; shift ;;
        --kit) kit=1 ;;
        -h|--help) sed -n '2,13p' "$0"; exit 0 ;;
        *) die "unknown option: $1" ;;
    esac
    shift
done
if [ "$kit" = 1 ]; then
    [ -z "$server$ca$agent$team$wazuh_password" ] || die "--kit takes no server settings"
    out="${out:-withhuman-pilot-kit.zip}"
else
    case "$server" in https://*) ;; *) die "--server https://<server>:8080 is required" ;; esac
    out="${out:-withhuman-pilot.zip}"
fi
[ -z "$ca" ] || [ -f "$ca" ] || die "no such file: $ca"
[ -f "$client/configure.py" ] || die "no hooks client at $client"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
dir="$work/withhuman-pilot"
mkdir -p "$dir"
cp -R "$client" "$dir/client"
find "$dir/client" -name '__pycache__' -prune -exec rm -rf {} +
cp "$here/install.sh" "$here/install.ps1" "$here/pilot_helper.py" "$dir/"
chmod 755 "$dir/install.sh"
if [ "$kit" = 1 ]; then
    cp "$here/make-bundle.sh" "$here/server-setup.sh" "$here/jev-setup.sh" "$here/key.sh" "$here/README.md" "$dir/"
    chmod 755 "$dir/make-bundle.sh" "$dir/server-setup.sh" "$dir/jev-setup.sh" "$dir/key.sh"
fi
[ -z "$ca" ] || cp "$ca" "$dir/ca.pem"
[ "$kit" = 1 ] || {
    echo "WITHHUMAN_SERVER=${server%/}"
    [ -z "$agent" ] || echo "WITHHUMAN_AGENT=$agent"
    [ -z "$team" ] || echo "WITHHUMAN_TEAM=$team"
    [ -z "$wazuh_password" ] || echo "WAZUH_REGISTRATION_PASSWORD=$wazuh_password"
} > "$dir/pilot.env"

case "$out" in /*) ;; *) out="$PWD/$out" ;; esac
rm -f "$out"
# zip is often missing on a fresh server; Python's zipfile writes the same archive.
if command -v zip >/dev/null; then
    (cd "$work" && zip -qr "$out" withhuman-pilot)
else
    (cd "$work" && python3 -m zipfile -c "$out" withhuman-pilot)
fi
echo "$out"
