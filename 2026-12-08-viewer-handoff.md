# 뷰어 작업 요청: 회사 서버 모드 (앱 하나, 역할 선택)

작성: 2026-12-08 · 서버 쪽 계획: `2026-12-08-withhuman-server-plan.md`

## 배경

- 회사 서버 한 대에 엔진(`withhuman-server`)과 Wazuh 매니저가 올라갑니다. 서버 쪽은 서버 담당이 만듭니다.
- 앱은 **하나만 배포**하고, 온보딩에서 **보안담당자 / 일반 직원**을 고릅니다.
- 보안담당자는 서버 DB에 직접 붙어서 전체 기록을 봅니다.
- 일반 직원은 DB 계정 없이 엔진 API로 **자기 기록만** 봅니다. 본인 확인은 Client ID 입력이 아니라 **사용자 키(`whk_…`)**로 합니다. Client ID를 직접 입력받으면 남의 ID를 넣어 남의 기록을 볼 수 있어서입니다.

## 서버와 맞출 부분 (요약)

| 항목 | 서버가 주는 것 | 뷰어가 할 것 |
|---|---|---|
| 서버 주소 | Collector `https://<서버>:8080` (헬스체크: **`GET /healthz`**) | 온보딩 첫 화면에서 입력 |
| 보안담당자 DB | `postgres://withhuman_viewer@<서버>:15432/withhuman?sslmode=require` + 비밀번호(설치 때 출력) | 기존 PG 연결 그대로 |
| 보안팀 관리 API | `/v1/admin/*` + admin 토큰(설치 때 출력), POST는 `Content-Type: application/json` + `{}` 필수 | 키 발급·해지, 기기 중지 |
| 직원 본인 확인 | 사용자 키 `whk_…` (보안담당자가 발급) | 온보딩에서 입력, 키체인 저장 |
| 직원 기록 읽기 | `/v1/me/*` (아래 3절, 응답 모양은 지금 `Store`와 같음) | PG 대신 HTTP로 읽는 백엔드 |
| 훅 설치 | Collector가 키 확인·Client ID 등록 | `hooks::run`/`run_agent`에 서버 주소와 키 전달 |
| 인증서 | 공인 인증서 또는 2단계 자체 서명 `ca.pem` (`CA:TRUE` + 리프 `CA:FALSE`) | OS 신뢰 저장소(`rustls-native-certs`) 자동 로드 + 선택적 `ca.pem` 지원 (4절) |

## 1. 빌드 구조: admin을 런타임 선택으로

- 지금은 `personal` / `admin`이 cargo feature로 갈라져 있고(`.cargo/config.toml`), developer는 `--developer` 실행 인자입니다.
- 요청:
  - 한 바이너리에 admin 화면까지 넣고, 고른 역할을 설정 파일에 저장해 실행 중에 분기합니다.
  - `#[cfg(feature = "admin")]`로 갈라진 부분(`src/admin/*`, `engine.rs`·`onboard.rs`의 `cfg_attr` 등)을 런타임 분기로 바꿉니다.
  - 릴리스 워크플로의 admin 전용 빌드 job(`VIEWER_APP: admin`)을 정리합니다.
- 정할 것: 개인용(자체 엔진, `Engine::Own`)을 남길지. 남기면 선택지는 개인 / 보안담당자 / 일반 직원 세 개입니다.

## 2. 온보딩 흐름

**공통:** 서버 주소 입력 → 역할 선택

### 보안담당자

| 입력 | 용도 |
|---|---|
| DB 주소 (기본값: 서버 이름 + `:15432`, DB `withhuman`, 사용자 `withhuman_viewer`, `sslmode=require`) | 기록 읽기, 지금 PG 방식 그대로 |
| DB 비밀번호 | 서버 설치가 끝날 때 출력되는 값 |
| admin 토큰 | 키 발급·해지, 기기 중지 (`/v1/admin/*`) |

- 기존 `Engine::Server` 저장 흐름(`save_server`, `save_admin`)을 그대로 씁니다. 비밀번호와 토큰은 키체인에 둡니다.
- 훅은 설치하지 않습니다.
- 키 발급 API: `POST /v1/admin/users/{email}/keys` (응답의 `key`가 `whk_…`). 해지: `POST /v1/admin/keys/{key_id}/revoke`, `POST /v1/admin/users/{email}/revoke`. 목록: `GET /v1/admin/keys`, `GET /v1/admin/users/{email}/keys`. 화면에 버튼으로 넣을지는 뷰어에서 정합니다.

### 일반 직원

| 입력 | 용도 |
|---|---|
| 사용자 키 `whk_…` | 훅 설치와 기록 읽기 모두 |
| 쓸 에이전트 (Claude Code, Codex, Cursor 등) | 훅 설치 |

- 훅 설치는 지금처럼 `hooks::run` / `run_agent`에 서버 주소와 키를 넘깁니다(`--server`, `--key`). 이때 PC의 Client ID가 생기고 키 주인에게 묶입니다.
- 키는 키체인에 저장합니다.
- **DB 비밀번호는 묻지 않습니다.**
- 차단 모드(enforce/shadow/record)는 서버 전체에 하나라서 직원이 고르지 않습니다.

## 3. 일반 직원의 기록 읽기: PG 대신 HTTP

`src/pg.rs`의 `Store` 메서드를 같은 역할의 HTTP 호출로 바꿔 끼우는 백엔드가 필요합니다. 서버는 `Store`의 SQL을 옮겨 가서 **응답 JSON을 지금 `Store`가 돌려주는 모양과 똑같이** 맞춥니다. 모든 요청에 `Authorization: Bearer whk_…`를 붙입니다.

| 지금 `Store` 메서드 | HTTP 호출 |
|---|---|
| (새로 추가) 내 정보 | `GET /v1/me` → `{"user": "...", "clients": [..]}` |
| `sessions(since)` | `GET /v1/me/sessions?since=` |
| `call_facts(since)` | `GET /v1/me/call-facts?since=` |
| `graph(session)` | `GET /v1/me/sessions/{id}/graph` |
| `node(session, seq)` | `GET /v1/me/sessions/{id}/nodes/{seq}` |
| `calls(sessions)` | `POST /v1/me/calls` body `{"sessions": [..]}` |

- `count_sessions`, `session_ids`는 `/v1/me/sessions` 결과로 대신합니다.
- 일반 직원 화면에는 `secrets`, `triage`, `inventory`, `delete_session`이 없습니다(보안담당자 전용). 해당 메뉴를 숨깁니다.
- 직원이 볼 수 있는 범위: **세션 단위**로 제한됩니다(`coalesce(nullif(clients.owner_email, ''), sessions.user_email)`). 보안팀이 정한 기기 주인(`owner_email`)이 우선이고, 없으면 **그 세션을 기록할 때 쓴 키의 주인(`sessions.user_email`)**만 볼 수 있습니다. 남의 Client ID에 본인 키로 이벤트를 보내도 과거 세션은 넘어가지 않습니다. Client ID 없이 들어온 세션과 키 없이 기록된 세션(`owner_email` 미지정)은 직원 누구에게도 보이지 않습니다.

**에러 처리**

| 상태 | 뜻 | 앱 동작 |
|---|---|---|
| 401 | 키 없음·틀림 | 키 다시 입력 |
| 403 | 키 해지됨 | "보안팀 문의" 상태 |
| 404 | 남의 세션이거나 없는 세션 | 없는 것으로 표시 |
| 503 | 엔진이 키를 확인하지 못함 | 잠시 뒤 다시 시도 |

## 4. 인증서 (확정)

- 서버에 공인 인증서(`--cert`/`--key` 또는 Caddy/Let's Encrypt)가 있으면 뷰어가 할 일은 없습니다.
- 사내망 프라이빗 IP 등 자체 서명 환경에서는 `install.sh`가 **2단계 CA(`/etc/withhuman/tls/ca.pem`, `CA:TRUE`) + 서버 리프 인증서(`server.crt`, `CA:FALSE`)**를 생성합니다(`rustls`/`webpki` 호환).
- 권장 클라이언트 처리:
  - 사용자 PC 배포 스크립트(Wazuh 에이전트 설치 시)에서 `ca.pem`을 OS 신뢰 루트 저장소에 등록(`certutil -addstore -f Root ca.pem` 등).
  - 뷰어는 `webpki-roots`뿐 아니라 **OS 신뢰 루트 저장소(`rustls-native-certs`)도 함께 로드**해, 직원이 온보딩에서 매번 `ca.pem`을 선택하지 않도록 합니다(`ca.pem` 파일 선택은 고급 옵션으로 유지).

## 5. 실서버 연동 테스트 피드백 (`riksu12/withhuman_enterprise` 기준, 2026-12-08)

실제 `withhuman-server`(WSL2 Ubuntu systemd + 내장 PG 16 + Wazuh 4.14 + Codex 훅)와 붙여 보며 확인한 수정 필요 항목입니다:

1. **헬스체크 경로**: `/v1/health` → **`/healthz`** (Collector에 `/v1/health` 없음, 토폴로지도 `nativeFetch` 사용 필요).
2. **Admin POST 본문**: `/v1/admin/users/{email}/keys`, `/v1/admin/keys/{id}/revoke`, `/v1/admin/users/{email}/revoke`는 `StrictJson`이라 `Content-Type: application/json` + `{}` 본문이 없으면 415 반환. `GET /v1/admin/keys`는 snake_case(`key_id`, `user`, `created_at`, `last_used_at`, `revoked_at`) 배열 반환.
3. **일반 직원 `/v1/me/*` 매핑**: 서버는 기존 `Store` 모양 그대로 반환하므로 프론트 타입(`SessionRecord`/`ToolCall`)으로 매핑하거나, `langflow.html`에는 `/v1/me/sessions/{id}/graph` 원본 JSON을 그대로 넘겨야 함.
4. **세션 상세 표시(Personal 앱과 차이)**: `pg_load_snapshot`에서 `event_name`("PreToolUse")과 원문 `payload_json`을 그대로 쓰고 `driftScore: 0`, `jevMs: 0`을 고정해 `PreToolUse WebFetch` / `PreToolUse 결과` / `0ms`로 표시됨. 기존 `withhuman-viewer/src/pg.rs`의 `Store::graph`·`Store::node` SQL과 `summary()` 조립 로직을 그대로 쓰면 Personal 앱과 동일한 상세 화면이 나옴.
5. **보안담당자 인벤토리·마크·Mock 제거**: `HttpBackendAdapter`에서 `MockBackendAdapter` 상속/폴백 제거, `getDevices`를 PG `clients` + `edr_devices`(시리얼 → 호스트명 매칭) + 세션 통계 조회로 연결, `getSessionMarks`를 `session_marks` 조회로 연결, `pg_load_snapshot`에서 `COALESCE(MAX(n.client_id), s.client_id)`와 `s.user_email` 반영.
6. **훅 설치(Windows) 및 UX**: `run_hook_configure`는 `async` + `spawn_blocking` + `CREATE_NO_WINDOW`(검은 콘솔 창 방지) + `--no-persist` + 파일 stdio(파이프 행 방지) + `--scope user`(`claude`/`codex`/`cursor`/`copilot`/`antigravity`) 사용. `App.tsx`의 `SHOW_EXTENDED_MODULES`를 켜면 `자산 인벤토리`·`키 관리` 탭 노출.
7. **CA 자동 신뢰**: `src-tauri/Cargo.toml`의 `reqwest`에 `rustls-tls-native-roots`를 켜고 `rustls-native-certs`를 추가해 `src-tauri/src/main.rs`의 `build_rustls_connector`에서도 OS 신뢰 저장소(Windows `certutil`, macOS Keychain, Linux `update-ca-certificates`)를 로드해야 함. 현재처럼 `webpki-roots`만 쓰면 OS에 CA를 등록해도 앱이 인식하지 못함. (참고: Claude Code HTTP 훅은 Node.js라 자체 CA 환경에서는 `NODE_EXTRA_CA_CERTS`도 필요)
8. **온보딩 전환 UX**: 상단에서 "온보딩 전환"을 실수로 눌렀을 때 즉시 `saveConfig(null)`로 기존 설정을 지우지 말고, 뒤로가기/취소 시 기존 화면으로 복귀하고 역할(보안담당자/일반 직원)별 기존 입력값을 유지하는 편이 안전함.

## 6. 보안담당자 전용: 런타임 Jev 엔진 관리 API (2026-12-09 추가)

보안담당자 앱에서 서버 재시작 없이 **TypeSafe API ↔ 로컬·사내 GPU Jev 서버 전환, 모델 변경, 사내 CA 등록, 연결 테스트**를 처리할 수 있도록 서버 Admin API가 추가되었습니다. 모든 요청에 `Authorization: Bearer <WITHHUMAN_ADMIN_TOKEN>`이 필요하며, `PUT`/`POST`는 `Content-Type: application/json`이 필수입니다.

| 메서드 및 경로 | 용도 | 비고 |
|---|---|---|
| `GET /v1/admin/jev` | 현재 적용된 Jev 설정 조회 | `api_key`·CA 원문은 절대 반환하지 않음 (`api_key_set`, `ca_cert_set` 불리언만 반환) |
| `POST /v1/admin/jev/test` | 저장 전 후보 Jev 연결·추론 테스트 | 실제 `/v1/systemone` 프로브 후 `latency_ms`와 성공 여부 반환 |
| `PUT /v1/admin/jev` | 즉시 적용 및 영속 저장 (`WITHHUMAN_HOME/jev.json`, `0600`) | 서버 재시작 없이 즉시 반영, 재부팅 후에도 유지 |
| `DELETE /v1/admin/jev` | 앱 변경분 초기화 | `jev.json` 삭제 후 `server.env` 초기값(`source: "env"`)으로 복귀 |

- **`GET` / `PUT` / `DELETE` 응답 (`JevConfigView`)**:
  ```json
  {
    "provider": "jev",
    "mode": "typesafe | custom | none",
    "url": "http://127.0.0.1:11435",
    "model": "winnow:e4b",
    "timeout_ms": 5000,
    "api_key_set": true,
    "ca_cert_set": false,
    "source": "env | override"
  }
  ```
- **`PUT /v1/admin/jev` · `POST /v1/admin/jev/test` 요청 본문**:
  ```json
  {
    "url": "https://gpu-jev.corp.internal:8443",
    "model": "winnow:e4b",
    "api_key": null,
    "timeout_ms": 5000,
    "ca_cert_pem": null
  }
  ```
  - `url`을 생략하거나 빈 문자열로 보내면 TypeSafe(`https://api.typesafe.ai`)로 선택됩니다.
  - `api_key`를 생략하면 **현재 URL과 같을 때만** 기존 키를 유지합니다(SSRF 방지). 새 커스텀 URL로 바꿀 때 생략하면 `"local"`로 자동 채워지고, TypeSafe로 바꿀 때 기존 TypeSafe 키가 없으면 `400 api_key_required`를 반환합니다.
  - `ca_cert_pem`에 사내 GPU 서버용 CA PEM 문자열을 넣으면 TLS 검증을 끄지 않고 신뢰합니다. 빈 문자열 `""`을 보내면 기존 CA를 제거합니다.
  - 프로덕션 환경에서 `https://` 또는 서버 로컬 `http://127.0.0.1`/`localhost`/`[::1]` 이외의 URL은 `400 insecure_jev_url`로 거부됩니다.
- **`POST /v1/admin/jev/test` 응답 (`TestJevResponse`)**:
  ```json
  { "ok": true, "url": "http://127.0.0.1:11435", "model": "laya:en", "latency_ms": 420 }
  ```
  실패 시 HTTP 200에 `{"ok": false, ..., "error": "Jev returned HTTP 401"}` 형태로 반환되며, 입력값 자체 오류(URL/키/타임아웃/CA PEM)는 HTTP 400(`insecure_jev_url`, `invalid_jev_url`, `api_key_required`, `invalid_api_key`, `invalid_timeout`, `invalid_ca_cert`)으로 반환됩니다.

## 7. 진행 순서

1. 이 문서의 경로와 JSON 모양에 먼저 합의합니다. 바꾸고 싶은 부분은 서버 구현 전에 알려 주세요.
2. 서버 `/v1/me`가 나오기 전에는 위 응답 모양으로 가짜 서버(mock)를 두고 작업합니다. 응답 모양은 지금 `Store` 반환값과 같으니 `mock/` 데이터를 그대로 써도 됩니다.
3. 서버가 나오면 별도 시험 서버에서 함께 처음부터 끝까지 확인합니다.

## 이번 범위가 아닌 것

- 사람마다 다른 차단 모드
- Wazuh 에이전트 설치(회사가 미리 깔아서 배포)
- 보안담당자의 원격 DB 접속 규칙·TLS(서버 쪽에서 처리)
