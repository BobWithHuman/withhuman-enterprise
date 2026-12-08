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
| 서버 주소 | Collector `https://<서버>:8080` | 온보딩 첫 화면에서 입력 |
| 보안담당자 DB | `postgres://withhuman_viewer@<서버>:15432/withhuman?sslmode=require` + 비밀번호(설치 때 출력) | 기존 PG 연결 그대로 |
| 보안팀 관리 API | `/v1/admin/*` + admin 토큰(설치 때 출력) | 키 발급·해지, 기기 중지 |
| 직원 본인 확인 | 사용자 키 `whk_…` (보안담당자가 발급) | 온보딩에서 입력, 키체인 저장 |
| 직원 기록 읽기 | `/v1/me/*` (아래 3절, 응답 모양은 지금 `Store`와 같음) | PG 대신 HTTP로 읽는 백엔드 |
| 훅 설치 | Collector가 키 확인·Client ID 등록 | `hooks::run`/`run_agent`에 서버 주소와 키 전달 |
| 인증서 | 공인 인증서 또는 자체 서명 `ca.pem` | 자체 서명이면 CA 신뢰 설정 (4절) |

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
- 직원이 볼 수 있는 범위: 보안팀이 정한 기기 주인(`owner`)이 우선이고, 없으면 그 기기에 마지막으로 쓴 키의 주인입니다. Client ID 없이 들어온 세션은 직원 누구에게도 보이지 않습니다.

**에러 처리**

| 상태 | 뜻 | 앱 동작 |
|---|---|---|
| 401 | 키 없음·틀림 | 키 다시 입력 |
| 403 | 키 해지됨 | "보안팀 문의" 상태 |
| 404 | 남의 세션이거나 없는 세션 | 없는 것으로 표시 |
| 503 | 엔진이 키를 확인하지 못함 | 잠시 뒤 다시 시도 |

## 4. 인증서 (확정 전)

- 서버에 공인 인증서가 있으면 뷰어가 할 일은 없습니다.
- 자체 서명이면 서버 설치 때 `ca.pem`이 나옵니다. 그때 필요한 것:
  - 앱의 reqwest 요청과 PG 연결이 이 CA를 믿도록 하는 설정(온보딩에서 파일 선택 등)
  - 훅(`configure.py`)도 같은 CA를 쓰도록 넘기기
- 인증서 방식이 정해지면 다시 공유합니다.

## 5. 진행 순서

1. 이 문서의 경로와 JSON 모양에 먼저 합의합니다. 바꾸고 싶은 부분은 서버 구현 전에 알려 주세요.
2. 서버 `/v1/me`가 나오기 전에는 위 응답 모양으로 가짜 서버(mock)를 두고 작업합니다. 응답 모양은 지금 `Store` 반환값과 같으니 `mock/` 데이터를 그대로 써도 됩니다.
3. 서버가 나오면 별도 시험 서버에서 함께 처음부터 끝까지 확인합니다.

## 이번 범위가 아닌 것

- 사람마다 다른 차단 모드
- Wazuh 에이전트 설치(회사가 미리 깔아서 배포)
- 보안담당자의 원격 DB 접속 규칙·TLS(서버 쪽에서 처리)
