#!/usr/bin/env python3
"""A stand-in for withhuman-server that answers only what the pilot install scripts and hooks
ask: /v1/me, /v1/hooks/health, /v1/clients/register and the hook routes. Every request is
appended to requests.log beside this file, so a test can check what reached the server.

  python3 mock_server.py CERT KEY [PORT]
"""
import http.server
import json
import os
import ssl
import sys

LOG = os.path.join(os.path.dirname(os.path.abspath(__file__)), "requests.log")


class Handler(http.server.BaseHTTPRequestHandler):
    def answer(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("x-withhuman-mode", "shadow")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def note(self, body=b""):
        with open(LOG, "a", encoding="utf-8") as log:
            auth = "key" if self.headers.get("Authorization", "").startswith("Bearer whk_") else "nokey"
            log.write(f"{self.command} {self.path} {auth} {body[:200].decode('utf-8', 'replace')}\n")

    def do_GET(self):
        self.note()
        if self.path == "/v1/me":
            auth = self.headers.get("Authorization", "")
            if not auth.startswith("Bearer whk_"):
                return self.answer(401, {"error": "key_required"})
            # The tests' revoked key.
            if "_ffffffffffffffff_" in auth:
                return self.answer(403, {"error": "key_revoked"})
            return self.answer(200, {"user": "pilot@test.example", "clients": []})
        return self.answer(200, {"status": "ok"})

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        self.note(body)
        parts = self.path.split("/")
        # /v1/hooks/<agent>/<event> with an empty event: the probe a bridge's check sends.
        if self.path.startswith("/v1/hooks/") and len(parts) == 5 and body.strip() in (b"", b"{}"):
            return self.answer(400, {"error": "invalid_hook"})
        return self.answer(200, {})

    def log_message(self, *args):
        pass


def main():
    cert, key = sys.argv[1], sys.argv[2]
    port = int(sys.argv[3]) if len(sys.argv) > 3 else 8443
    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(cert, key)
    server.socket = context.wrap_socket(server.socket, server_side=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
