#!/usr/bin/env python3
"""Small steps install.sh and install.ps1 share, so both platforms do them the same way.

  check --server URL --key KEY [--ca PATH]   the key works against the server (GET /v1/me)
  host --server URL                          the server's host name, for WAZUH_MANAGER
  mode --server URL --key KEY [--ca PATH]    the engine's mode (shadow, record, enforce), kept
                                             in ~/.config/withhuman/engine-mode.json where the
                                             hooks read it when the engine cannot answer
  claude-env set --key KEY [--ca PATH]       WITHHUMAN_KEY and NODE_EXTRA_CA_CERTS in Claude
                                             Code's own settings, so an agent started from an
                                             IDE (no shell profile) still sends the key
  claude-env clear                           takes those out again
  env-clear                                  takes WithHuman's variables out of shell profiles
                                             (macOS / Linux) or the user environment (Windows)
"""

import argparse
import json
import os
import re
import shutil
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

CLAUDE_SETTINGS = Path.home() / ".claude" / "settings.json"
OUR_CA = Path.home() / ".withhuman" / "ca.pem"
ENV_NAMES = ("WITHHUMAN_KEY", "WITHHUMAN_CLIENT_ID")
PROFILE_MARKS = ("# WithHuman client ID", "# WithHuman key")
PROFILES = (".zshrc", ".bashrc", ".bash_profile", ".profile")


def check(server, key, ca):
    context = ssl.create_default_context(cafile=ca) if ca else ssl.create_default_context()
    request = urllib.request.Request(
        server.rstrip("/") + "/v1/me", headers={"Authorization": f"Bearer {key}"})
    try:
        with urllib.request.urlopen(request, timeout=10, context=context) as response:
            body = json.load(response)
    except urllib.error.HTTPError as error:
        reason = {401: "키가 틀렸습니다", 403: "해지된 키입니다"}.get(error.code, f"HTTP {error.code}")
        sys.exit(f"서버가 키를 거절했습니다: {reason}")
    except (urllib.error.URLError, OSError, ValueError) as error:
        sys.exit(f"서버에 연결할 수 없습니다 ({server}): {error}")
    print(body.get("user", "?"))


MODE_FILE = Path.home() / ".config" / "withhuman" / "engine-mode.json"


def mode(server, key, ca):
    """Asks the engine its mode and keeps it as the hooks do, so a hook that never reached the
    engine yet still knows a shadow engine lets calls through when it is down."""
    context = ssl.create_default_context(cafile=ca) if ca else ssl.create_default_context()
    server = server.rstrip("/")
    request = urllib.request.Request(
        server + "/v1/hooks/health", headers={"Authorization": f"Bearer {key}"})
    try:
        with urllib.request.urlopen(request, timeout=10, context=context) as response:
            named = response.headers.get("x-withhuman-mode", "")
    except urllib.error.HTTPError as error:
        named = error.headers.get("x-withhuman-mode", "") if error.headers else ""
    except (urllib.error.URLError, OSError, ValueError) as error:
        sys.exit(f"서버에 연결할 수 없습니다 ({server}): {error}")
    named = named.strip().lower()
    if not named:
        print("?")
        return
    try:
        modes = json.loads(MODE_FILE.read_text(encoding="utf-8"))
        if not isinstance(modes, dict):
            modes = {}
    except (OSError, ValueError):
        modes = {}
    modes[server] = named
    MODE_FILE.parent.mkdir(parents=True, exist_ok=True)
    temporary = MODE_FILE.with_suffix(".json.tmp")
    temporary.write_text(json.dumps(modes), encoding="utf-8")
    os.replace(temporary, MODE_FILE)
    print(named)


def host(server):
    name = urllib.parse.urlsplit(server).hostname
    if not name:
        sys.exit(f"서버 주소를 읽을 수 없습니다: {server}")
    print(name)


def load_settings():
    if not CLAUDE_SETTINGS.exists():
        return {}
    try:
        return json.loads(CLAUDE_SETTINGS.read_text(encoding="utf-8") or "{}")
    except ValueError:
        sys.exit(f"{CLAUDE_SETTINGS}을(를) JSON으로 읽을 수 없어 건드리지 않았습니다")


def save_settings(settings):
    CLAUDE_SETTINGS.parent.mkdir(parents=True, exist_ok=True)
    if CLAUDE_SETTINGS.exists():
        shutil.copy2(CLAUDE_SETTINGS, f"{CLAUDE_SETTINGS}.bak-{time.strftime('%Y%m%d%H%M%S')}")
    temporary = CLAUDE_SETTINGS.with_suffix(".json.tmp")
    temporary.write_text(json.dumps(settings, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    os.replace(temporary, CLAUDE_SETTINGS)


def claude_env_set(key, ca):
    settings = load_settings()
    env = settings.setdefault("env", {})
    env["WITHHUMAN_KEY"] = key
    # NODE_EXTRA_CA_CERTS adds to Node's trusted roots; SSL_CERT_FILE would replace them.
    env.pop("SSL_CERT_FILE", None)
    if ca:
        env["NODE_EXTRA_CA_CERTS"] = ca
    save_settings(settings)


def ours(value):
    return isinstance(value, str) and Path(value).expanduser() == OUR_CA


def claude_env_clear():
    settings = load_settings()
    env = settings.get("env")
    if not isinstance(env, dict):
        return
    before = dict(env)
    for name in ENV_NAMES:
        env.pop(name, None)
    for name in ("NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE"):
        if ours(env.get(name)):
            env.pop(name)
    if env == before:
        return
    if not env:
        settings.pop("env")
    save_settings(settings)


def env_clear():
    if os.name == "nt":
        import winreg

        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment", 0,
                            winreg.KEY_READ | winreg.KEY_SET_VALUE) as hive:
            for name in ENV_NAMES + ("SSL_CERT_FILE", "NODE_EXTRA_CA_CERTS"):
                try:
                    value, _ = winreg.QueryValueEx(hive, name)
                except FileNotFoundError:
                    continue
                if name in ENV_NAMES or ours(value):
                    winreg.DeleteValue(hive, name)
                    print(f"사용자 환경변수 {name} 삭제")
        return
    exported = re.compile(r"^\s*export\s+(WITHHUMAN_KEY|WITHHUMAN_CLIENT_ID)=")
    for name in PROFILES:
        path = Path.home() / name
        if not path.exists():
            continue
        lines = path.read_text(encoding="utf-8").splitlines()
        kept = [line for line in lines
                if line.strip() not in PROFILE_MARKS and not exported.match(line)]
        if kept != lines:
            shutil.copy2(path, f"{path}.bak-{time.strftime('%Y%m%d%H%M%S')}")
            path.write_text("\n".join(kept) + "\n", encoding="utf-8")
            print(f"{path}: WithHuman 환경변수 줄 삭제")


def main():
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="command", required=True)
    one = commands.add_parser("check")
    one.add_argument("--server", required=True)
    one.add_argument("--key", required=True)
    one.add_argument("--ca")
    commands.add_parser("host").add_argument("--server", required=True)
    named = commands.add_parser("mode")
    named.add_argument("--server", required=True)
    named.add_argument("--key", required=True)
    named.add_argument("--ca")
    claude = commands.add_parser("claude-env")
    claude.add_argument("action", choices=("set", "clear"))
    claude.add_argument("--key")
    claude.add_argument("--ca")
    commands.add_parser("env-clear")
    args = parser.parse_args()

    if args.command == "check":
        check(args.server, args.key, args.ca)
    elif args.command == "mode":
        mode(args.server, args.key, args.ca)
    elif args.command == "host":
        host(args.server)
    elif args.command == "claude-env" and args.action == "set":
        if not args.key:
            sys.exit("claude-env set needs --key")
        claude_env_set(args.key, args.ca)
    elif args.command == "claude-env":
        claude_env_clear()
    else:
        env_clear()


if __name__ == "__main__":
    main()
