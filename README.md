# tabby-space

Multi-space terminal switcher, Agent Activity Timeline, and loopback MCP server for [Tabby Terminal](https://tabby.sh/), inspired by `ego-browser` TaskSpaces.

Organize local shells and SSH sessions into separate user spaces (`Main`, `Space 2`, `Dev`, `Prod`). AI coding agents work inside isolated `Agent Spaces` over MCP without stealing active window focus, colliding with typing, or bypassing SFTP and SSH safety checks.

[English](#tabby-space) | [한국어 안내](#tabby-space-한국어) | [MP4 Walkthrough](docs/assets/agent-workflow-demo.mp4)

![tabby-space three-step workflow demo](docs/assets/agent-workflow-demo.gif)

Three-step workflow (`9s`, `30fps` source rendered from `dist/.audit/demo/index.html`): live command streaming in the Manipulation HUD, Activity Timeline drawer with burst grouping and redacted output, and a mandatory approval gate blocking a sensitive SFTP upload even in `auto` mode.

---

## Feature Walkthrough

### Multi-Space Overview and Profile Console

Click the 2x2 Spaces grid icon on Tabby's top-right toolbar (or press `Cmd/Ctrl + Shift + O`) to open the Multi-Space Overview with live 16:10 terminal previews, agent status borders, and access to closed-space audit logs.

![Multi-Space Overview showing isolated user and AI spaces](docs/assets/overview-spaces.png)

- Click `+ New Space` to create sequential spaces (`Space 2`, `Space 3`, ...) with distinct accent colors, and rename or recolor any space from `Edit` or by double-clicking the title. Enable `Prompt for name & color when creating a space` to name spaces up front.
- Extra spaces created during a session reset on Tabby exit by default (`Reset on exit`). Enable `Keep created spaces on Tabby exit` in Settings or the Overview `Manage` menu to persist them across restarts.
- Empty spaces open a single-row profile console with instant search across name, `user@host:port`, and group, `All / SSH / Local` filtering, group chips with live counts, `List / Grouped` collapsible sections, and keyboard navigation (`ArrowUp` / `ArrowDown` / `Enter`).
- Optional 54px side rail (`left` or `right`), automatic Tabby `Color scheme` and `Appearance -> Theme` contrast sync, and built-in English / Korean UI plus custom JSON locale patches.

### Isolated AI Agent Spaces and Manipulation HUD

AI agents run shell, SSH, and SFTP operations inside dedicated `Agent Spaces` without stealing your active tab or window focus.

![Agent Mode showing docked top bar, perimeter aurora, and Manipulation HUD](docs/assets/agent-hud-live.png)

- A docked 32px top status bar shows the active tool and ownership state (`running`, `delegated`, or `user takeover`) while shifting the terminal viewport down so no line is covered.
- A theme-aware WebGL perimeter aurora (`pointer-events: none`) intensifies during active runs, turns amber when delegated to the user, turns off during user takeover, and respects both OS `prefers-reduced-motion` and Tabby's `no-animations` setting.
- While an `Agent Space` is under AI control, stray keyboard input, paste, hotkeys, and tab-close controls are locked so accidental typing does not corrupt running commands. Click `Take control` (`직접 제어`) to unlock full user control immediately.
- When the agent needs human intervention (such as SSH 2FA or `sudo` passwords), it calls `space_hand_off`, waits for confirmation, and resumes with `space_take_over`.
- The bottom-right **Manipulation HUD** displays the active command (`$ terraform plan -out=tfplan`), inline keycap signals (`Ctrl+C`, `Enter`), elapsed timing, and SFTP upload/download progress.
- Long-running commands support `background: true` (returns immediately with `pid`), and blocking MCP waits cap at `55s` with soft-detach and automatic lock release on client disconnect so 60s MCP client timeouts do not trigger false failures or `EXEC_BUSY` locks.

### Activity Timeline and 7-Day Local Audit Log

Click the history button (`History N` / `기록 N`) in the Agent Bar, Overview, or `Settings -> Spaces & MCP` to slide open the right-hand Activity Timeline drawer without interrupting the terminal session.

![Activity Timeline Drawer with burst grouping, filter counters, and command details](docs/assets/timeline-drawer.png)

- **Primary-first log stream**: Each hairline row surfaces the `$ command`, directory plus highlighted basename for file operations, inline keycaps for keyboard signals, crisp stroke action icons, and `RUN` / `ERR` / `WARN` badges while keeping `OK` entries quiet.
- **Burst grouping**: Consecutive successful `sftp_*` or buffer-read operations collapse into `×N` burst groups (toggleable anytime), while commands and errors stay flat and visible.
- **Independent scrolling**: Scroll via mouse wheel, trackpad, or keyboard (`ArrowUp` / `ArrowDown` / `PageUp` / `PageDown` / `Home` / `End`) without leaking keystrokes into the locked SSH terminal view. Sticky date headers, live filter counts (`All / Ops / Files / Errors`), search clear (`×`), and a `Top` jump button keep long sessions readable.
- **Closed-space retention**: Activity history is stored locally as `0600` JSONL (`activity-log.jsonl` inside Tabby's data directory) with configurable retention (default **7 days**), periodic compaction, and startup recovery that marks interrupted `running` entries as `cancelled`. Disabling persistent logging keeps the in-memory Manipulation HUD active.

### MCP Client Registration and Settings

Open `Settings -> Spaces & MCP` to manage the loopback server port, tool exposure mode, Bearer token, AI client registrations, approval policy, and closed-space audit logs from one panel.

![Settings tab showing Streamable HTTP endpoint, client registration, and conflict detection](docs/assets/settings-spaces-mcp.png)

- **Streamable HTTP (Recommended)**: `http://127.0.0.1:14232/space` (`/mcp` remains supported as a backwards-compatible alias), plus `GET /health` and an optional Legacy SSE (`/sse`) toggle for older SSE-only clients.
- **Single Adapter Mode (default)**: Exposes one unified `tabby_space` tool (`{ action, params }`, including `action: "help"`) covering all 41 operations so MCP clients approve tool usage once instead of prompting per action. Direct calls to all 41 names remain supported, and you can switch to **Individual (41)** anytime in Settings or via `?tools=individual`.
- **Drift and conflict detection**: Warns when a client entry's port or token is outdated (`Needs update`), or when another Tabby MCP plugin or `:5555` entry is co-installed.

---

## Security Controls (SFTP, SSH, and Loopback MCP)

`tabby-space` enforces four boundary layers between local MCP clients, Tabby UI state, SFTP/SSH channels, and the local activity log.

![tabby-space security architecture diagram](docs/assets/security-architecture.svg)

[Interactive Security Architecture Diagram (HTML)](docs/diagrams/security.architecture.html)

### 1. Client Config Guard (`clientInstaller.ts`)
- Writes AI client configs atomically via temp file (`flag: 'wx'`) and rename while preserving existing entries and comments.
- Refuses to overwrite symbolic-link configuration targets (`lstatSync().isSymbolicLink()`).
- Enforces POSIX `0700` parent directories and `0600` file permissions whenever a Bearer auth token is configured.

### 2. Loopback MCP Perimeter (`httpServer.ts`)
- Binds strictly to `127.0.0.1` only (never `0.0.0.0` or LAN interfaces).
- Counts raw `Host` headers and rejects missing, duplicate, non-loopback, port-mismatched, or userinfo-smuggled `Host` headers.
- Validates `Origin` headers to reject empty strings, `null`, non-loopback origins, and embedded userinfo credentials.
- Requires `Content-Type: application/json` on `POST` requests, supports constant-time SHA-256 `timingSafeEqual` Bearer authentication, throttles repeated authentication failures (`429` + `Retry-After` + `Connection: close`) without locking out valid Bearer clients, and emits `X-Content-Type-Options: nosniff` and `Cache-Control: no-store`.
- Redacts unauthenticated `GET /health` responses when a Bearer token is configured (`{ ok: true, name: 'tabby-space', authRequired: true }`) so internal endpoints, versions, tool modes, and session counts are not exposed during reconnaissance, and sanitizes unexpected HTTP 500 error bodies.
- Defends against concurrent request floods and batch amplification with a `4 MiB` body cap, `15s` `headersTimeout` and `15s` request body timeout (HTTP `408`, while keeping streaming `requestTimeout = 0` for SSE), a `32`-item JSON-RPC batch limit, a `32`-slot concurrent in-flight RPC cap returning HTTP `429` backpressure, a unified `256` active session cap across Streamable HTTP and legacy SSE, and a `4`-stream cap per `Mcp-Session-Id`.

### 3. Workspace Isolation, Reference Monitor, and Mandatory Approval Gate (`referenceMonitor.ts`, `bridgeHelpers.ts`, `tabbyBridge.ts`)
- Global and per-space approval modes (`auto` vs `approve`). Agents cannot downgrade a global `approve` setting to `auto`, and mandatory approval cards treat `allow_space` as single-action `allow`.
- Enforces an AI-independent `ReferenceMonitor` with monotonic per-space `controlEpoch` fencing (including global and override approval tightening), ownership checks at entry on `space_hand_off`, `space_finish`, and `tab_release`, `tabId` shadowing prevention in `renameTabLabel`/`resolveTabInSpace`, and post-approval verification of `tabId`, `paneRef`, source space, and single- or multi-pane SSH target fingerprints (`STATE_CHANGED` on drift) to block `tab_rename` label swaps, `space_hand_off` to `space_take_over` bypasses, and ABA takeover-return races.
- Serializes mutating SFTP operations per tab and transfers (`sftp_upload`/`sftp_download`) across both tab and canonical physical local path (`realpath`) locks for the full duration of sync and `sync: false` transfers using sorted, deadlock-free async mutexes.
- Even when approval mode is `auto`, Tabby forces an explicit UI confirmation card for:
  - `tab_adopt` on user-origin tabs or user-controlled spaces,
  - `space_take_over` on user-controlled spaces,
  - `space_select` or `tab_select` (`focusWindow: true`) switching away from your active space,
  - `quick_connect` to an unconfigured host (saved Tabby profiles follow the space's `auto`/`approve` policy),
  - SFTP operations targeting sensitive **local** paths (`~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.kube`, `~/.docker`, `~/.netrc`, `~/.npmrc`, `~/.pypirc`, `~/.git-credentials`, shell RC/profile files, `~/Library/LaunchAgents`, `~/Library/Keychains`, `/etc/`, `/root/`, `/private/var/root/`, `.env` and `.env.*` excluding `.env.example`/`.sample`/`.template`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.kdbx`, `id_rsa*`, `id_ed25519*`, `authorized_keys`),
  - SFTP operations targeting sensitive **remote** paths (`/.ssh/`, `authorized_keys`, `id_*`, `.env` / `.env.*` except examples, `*.pem`, `*.key`, `/etc/shadow`, `/etc/gshadow`, `/etc/passwd`, `/etc/sudoers*`, `/etc/ssh`, `/etc/pam.d`, `/etc/cron*`, `/etc/systemd`, `/root/.ssh`),
  - `sftp_chmod` requesting SUID (`4xxx`), SGID (`2xxx`), or world-writable (`xx2`) bits.
- Emergency `command_abort` and read-only inspection calls stay responsive without blocking.

### 4. SFTP, SSH Quick-Connect, and Activity Log (`sftpOperations.ts`, `activityLog.ts`)
- **Remote SFTP path validation**: Rejects empty paths, ASCII control characters / NUL bytes, parent traversal (`..`, `../...`), and mutating operations against `/`.
- **Local SFTP blocks**: Requires absolute local paths; rejects Windows UNC/network shares (`\\server\share` and `//server/share`), POSIX `/dev`, `/proc`, and `/sys` paths, macOS `/System/Volumes/Data` firmlink aliases, and Tabby's runtime configuration and plugin directories (including NTFS ADS `::$DATA` and trailing-dot variants).
- **Symlink and TOCTOU checks**: Validates both lexical paths and closest-existing-ancestor `realpath` results, rejects symbolic links on upload and download targets via `lstat`, opens upload files with `O_RDONLY | O_NOFOLLOW | O_NONBLOCK` plus post-open `fh.stat().isFile()`, writes downloads atomically via exclusive `wx` `0600` temp files, and re-validates the destination path before `rename`.
- **Payload bounds**: Both `sftp_read` and `sftp_write` enforce a `4 MiB` bound (`decodeSftpWritePayload` validates base64 length and characters in O(n) time).
- **SSH `quick_connect` guard**: Rejects control characters, embedded whitespace, leading-dash flags (`-oProxyCommand=...`), out-of-range ports, and plaintext `user:<secret>@host` URI credentials before any profile is resolved.
- **Credential redaction and `0600` JSONL log**: `maskSensitiveText` redacts key/value secrets, Bearer tokens, CLI secret flags (`--api-key`, `--password`, `--token`, etc.), URI userinfo passwords, PEM/OpenSSH private key blocks (`[REDACTED PRIVATE KEY]`), and common provider token prefixes before writing to disk. `ActivityLogStore` creates its directory with `0700`, refuses symlinked log files (`lstatSync`), and compacts atomically using `flag: 'wx'` and mode `0600`.
- **`profile_list` scrubbing**: Strips SSH passwords, passphrases, and private keys before returning saved profile summaries to MCP clients.

---

## Installation

### From Tabby Plugin Manager
1. Open Tabby `Settings -> Plugins`.
2. Search for `space` (Tabby strips the `tabby-` prefix; on Tabby `v1.0.238`, newly published plugins may appear near the bottom of `Available`).
3. Click **Get** and restart Tabby completely (`Cmd + Q` on macOS, then reopen).

Or install from npm inside Tabby's plugins directory:
```bash
# macOS
cd "$HOME/Library/Application Support/tabby/plugins" && npm install tabby-space
```

### From Source (Local Build)
```bash
git clone https://github.com/CustomJH/tabby-space.git
cd tabby-space
npm install --legacy-peer-deps
npm run check
npm run install:tabby
```

`npm run install:tabby` copies only `package.json` (without `devDependencies`) and `dist/` into your local Tabby plugins directory so Tabby never loads duplicate Angular or `tabby-core` instances.

---

## Connect MCP Clients (Default Port `14232`)

**Streamable HTTP (Recommended):** `http://127.0.0.1:14232/space`

Open `Settings -> Spaces & MCP -> Client Connections` to detect and register supported clients with one click:
- `~/.claude.json` (CLI JSON)
- `~/.codex/config.toml` (TOML)
- `~/.gemini/config/mcp_config.json` (JSON)
- `~/.cursor/mcp.json` (JSON)
- `~/.codeium/windsurf/mcp_config.json` (JSON)
- `Code/User/mcp.json` (JSON)

### Generic MCP JSON Snippet
```json
{
  "mcpServers": {
    "tabby-space": {
      "type": "http",
      "url": "http://127.0.0.1:14232/space"
    }
  }
}
```

---

## MCP Tool Catalog (41 Operations)

By default, `tools/list` exposes a single `tabby_space` adapter (`{ "action": "<operation>", "params": { ... } }`, plus `action: "help"`). Direct calls to any of the 41 operation names remain supported, and **Individual (41)** mode can be toggled in Settings or per session via `?tools=individual`.

| Category | Operations |
| --- | --- |
| Space control (6) | `space_list`, `space_create`, `space_select`, `space_hand_off`, `space_take_over`, `space_finish` |
| Profiles and quick connect (2) | `profile_list`, `quick_connect` |
| Tabs and split panes (11) | `tab_list`, `tab_open`, `tab_adopt`, `tab_release`, `tab_close`, `tab_select`, `tab_duplicate`, `tab_rename`, `tab_split`, `pane_list`, `pane_focus` |
| Terminal control and sessions (9) | `exec_command` (`sentinel`/`powershell`/`cmd`/`raw`, `background`, `onTimeout`, 55s soft-detach), `send_input`, `read_buffer`, `wait_for_output`, `command_status`, `command_abort`, `session_reconnect`, `ssh_keyboard_interactive`, `session_environment` |
| SFTP and file transfers (13) | `sftp_list`, `sftp_stat`, `sftp_read`, `sftp_write`, `sftp_mkdir`, `sftp_delete`, `sftp_rename`, `sftp_chmod`, `sftp_upload`, `sftp_download`, `sftp_transfer_status`, `sftp_transfer_list`, `sftp_transfer_cancel` |

---

## Development, Media Generation, and Verification

```bash
npm run check                        # tsc --noEmit + 81 unit tests + production webpack bundle
npm run audit:layout                 # headless KO/EN layout audit across 58 checks
npm run audit:layout -- --screenshots # save rendered UI screenshots under dist/.audit/shots
npm run verify:design                # Forseti v10 (edge/layout/preference/motion), freyja-gate, slop, freyja-demo, asgard-arch
npm run docs:media                   # regenerate architecture HTML/SVG, demo MP4/GIF, and screenshot crops
npm run smoke                        # live MCP smoke test against running Tabby on 127.0.0.1:14232
npm run smoke -- --keep              # keep the test Agent Space open for visual inspection
```

---

## tabby-space (한국어)

Tabby 터미널에 사용자 다중 스페이스, AI 작업 타임라인, 내장 루프백 MCP 서버를 추가하는 플러그인입니다.

`ego-browser`의 TaskSpace 구조를 터미널에 맞게 옮겼습니다. 사용자는 여러 스페이스로 로컬 셸과 SSH 탭을 분리해 사용하고, AI 에이전트는 격리된 `Agent Space`에서 사용자 포커스를 빼앗거나 입력을 방해하지 않으며 터미널·SSH·SFTP 작업을 수행합니다.

[MP4 데모 보기](docs/assets/agent-workflow-demo.mp4)

![tabby-space 3단계 워크플로우 데모](docs/assets/agent-workflow-demo.gif)

3단계 워크플로우(`9s`, `dist/.audit/demo/index.html`에서 `30fps`로 렌더링): 조작 HUD 실시간 명령 스트리밍, 연속 묶음·마스킹이 적용된 활동 타임라인, `auto` 모드에서도 민감한 SFTP 업로드를 막는 필수 승인 게이트.

### 주요 화면과 기능

#### 1. 멀티 스페이스 오버뷰 및 프로필 콘솔

우측 상단 툴바의 2x2 격자 아이콘을 누르거나 `Cmd/Ctrl + Shift + O`를 누르면 전체 창 멀티 스페이스 오버뷰가 열립니다. 각 스페이스의 실시간 16:10 터미널 미리보기와 종료된 스페이스의 작업 기록 버튼(`기록 N`)을 확인할 수 있습니다.

![멀티 스페이스 오버뷰 화면](docs/assets/overview-spaces.png)

- `+ 새 스페이스`를 누르면 `Space 2`, `Space 3` 순으로 고유 색상과 함께 생성되어 바로 전환됩니다. 필요하면 `관리` 메뉴나 설정에서 생성 시 이름·색상 입력 모달과 `Tabby 종료 시 생성된 스페이스 유지` 옵션(기본값: 종료 시 초기화)을 조정할 수 있습니다.
- 빈 스페이스에서는 프로필명, `user@host:port`, 그룹을 즉시 검색하고 `전체 / SSH / 로컬` 필터, 그룹 칩, `목록 / 그룹별` 접이식 섹션, 키보드(`ArrowUp` / `ArrowDown` / `Enter`)로 바로 실행합니다.
- 좌·우 54px 측면 레일, Tabby `색상 구성` 및 `외관 -> 테마` 자동 연동, 한국어·English 전환 및 사용자 정의 JSON 언어 패치를 지원합니다.

#### 2. 격리된 AI 에이전트 스페이스와 조작 HUD

에이전트 스페이스 안에서는 상단 32px 도킹 상태 바와 테마 연동 WebGL 오로라 테두리(`pointer-events: none`)가 현재 소유권과 실행 중인 도구를 표시합니다.

![에이전트 모드 상단 바, 오로라 효과 및 조작 HUD](docs/assets/agent-hud-live.png)

- AI 제어 중에는 터미널 키보드 입력, 붙여넣기, 단축키, 탭 닫기가 잠겨 오입력을 방지합니다. 사용자가 `직접 제어`를 누르면 즉시 제어권이 돌아옵니다.
- 2FA나 `sudo` 비밀번호처럼 사람 개입이 필요한 단계에서는 `space_hand_off`로 사용자에게 넘긴 뒤 완료 후 `space_take_over`로 이어받습니다.
- 우측 하단 **조작 HUD**에는 지금 실행 중인 명령(`$ terraform plan -out=tfplan`), 전송한 키캡(`Ctrl+C`, `Enter`), 경과 시간, SFTP 업로드·다운로드 진행률이 표시됩니다.
- 장기 실행 명령은 `background: true`로 즉시 PID와 함께 반환하며, 동기 대기 시간은 최대 `55초`에서 안전 분리되고 클라이언트 연결 종료 시 탭 잠금을 즉시 해제해 60초 MCP 타임아웃 오판과 연쇄 `EXEC_BUSY`를 막습니다.

#### 3. 활동 타임라인 드로어 및 7일 로컬 감사 로그

에이전트 바, 오버뷰, `설정 -> Spaces & MCP`의 `기록 N` 버튼을 누르면 우측 슬라이드오버 타임라인 드로어가 열립니다.

![활동 타임라인 드로어 화면](docs/assets/timeline-drawer.png)

- **핵심 정보 우선 로그 스트림**: 각 행은 `$ 명령어`, 파일 경로(디렉터리 + 파일명 강조), 인라인 키캡, 선명한 선형 동작 아이콘으로 구성되며 정상 항목은 배지를 숨겨 차분하게 두고 실행 중(`RUN`)과 오류(`ERR`)만 또렷하게 강조합니다.
- **연속 작업 묶음**: 연속된 정상 SFTP 작업이나 버퍼 읽기를 `×N` 그룹으로 접어 보여 주며(`연속 묶음` 토글 지원), 명령 실행과 오류는 항상 펼쳐진 상태로 유지됩니다.
- **독립 스크롤과 키보드 탐색**: 마우스 휠, 트랙패드, 방향키·`PageUp`/`PageDown`/`Home`/`End` 스크롤이 AI 잠금 터미널로 새지 않고 타임라인 안에서만 동작합니다. 날짜 고정 헤더, 실시간 필터 건수(`전체 / 조작 / 파일 / 오류`), 검색어 지우기(`×`), 상단 이동 버튼을 제공합니다.
- **7일 로컬 `0600` JSONL 보관**: 작업 기록은 Tabby 데이터 디렉터리의 `activity-log.jsonl`에 기본 7일간 보관되며 스페이스를 닫거나 Tabby를 재시작해도 유지됩니다. 기록 저장을 꺼도 메모리 기반 조작 HUD는 계속 동작합니다.

#### 4. MCP 클라이언트 등록 및 설정

`설정 -> Spaces & MCP`에서 서버 포트, 도구 노출 방식(`단일 어댑터 1개` / `개별 도구 41개`), Bearer 토큰, 승인 정책, 종료된 스페이스 이력을 한곳에서 관리합니다.

![Spaces & MCP 설정 탭 화면](docs/assets/settings-spaces-mcp.png)

- **Streamable HTTP(권장)**: 기본 주소는 `http://127.0.0.1:14232/space`입니다. 구버전 `/mcp` 별칭과 상태 확인(`/health`)도 함께 제공합니다.
- **단일 어댑터 모드(기본값)**: `tabby_space` 도구 1개로 41개 작업(`action: "help"` 포함)을 모두 실행하므로 클라이언트에서 도구 승인을 한 번만 거치면 됩니다.
- **드리프트 및 충돌 감지**: 포트나 토큰이 바뀐 클라이언트는 `업데이트 필요`로 표시하며, 다른 Tabby MCP 플러그인이나 `:5555` 항목이 함께 설치되어 있으면 경고 배너를 띄웁니다.

### 보안 통제 항목 (SFTP / SSH / 루프백 MCP)

![tabby-space 보안 아키텍처 다이어그램](docs/assets/security-architecture.svg)

[인터랙티브 보안 아키텍처 다이어그램 (HTML)](docs/diagrams/security.architecture.html)

| 경계 계층 | 적용된 통제 항목 |
| --- | --- |
| 1. 클라이언트 설정 보호 (`clientInstaller.ts`) | 심링크 설정 파일 덮어쓰기 거부(`lstatSync`), `flag: 'wx'` 원자적 임시 파일 쓰기, 인증 토큰 포함 시 `0700` 디렉터리 및 `0600` 권한 적용 |
| 2. 루프백 MCP 경계 (`httpServer.ts`) | `127.0.0.1` 전용 바인딩, raw `Host` 헤더 단일성 및 DNS 리바인딩 검증, `Origin`의 빈 값·`null`·비루프백·userinfo 위조 차단, `application/json` 검사, SHA-256 `timingSafeEqual` Bearer 인증, 유효 토큰 요청을 막지 않는 인증 실패 폭주 제한(`429` + `Connection: close`, 고정 크기 윈도우), Bearer 설정 시 비인증 `GET /health` 최소 응답화 및 HTTP 500 내부 오류 숨김, `nosniff`·`no-store`, `4 MiB` 본문 상한, `15s` `headersTimeout`·본문 타임아웃(`408`), JSON-RPC 배치 `32`개 상한, 동시 실행 RPC 슬롯 `32`개 상한(`429` 역압력), Streamable HTTP·레거시 SSE 통합 `256` 세션 상한 및 세션당 SSE 스트림 `4`개 상한 |
| 3. 참조 모니터 및 필수 사용자 승인 게이트 (`referenceMonitor.ts`, `bridgeHelpers.ts`, `tabbyBridge.ts`) | `space_hand_off`·`space_finish`·`tab_release` 진입 시 소유권 검사, 전역·개별 승인 정책 강화를 포함한 단조 증가 `controlEpoch` 펜싱, `tabId` 우선 조회 및 라벨의 `tabId` 가림 금지, 승인 대기 중 `tabId`·`paneRef`·원본 스페이스·단일/분할 탭 전체 SSH 호스트 지문 불일치 시 `STATE_CHANGED` 차단(`tab_rename` 바꿔치기 및 ABA 인계 경합 방지), 필수 승인 카드의 `allow_space` 단일 허용 강제, 탭별 원격 SFTP 변이 및 정규화된 물리 로컬 경로(`realpath`) 통합 잠금(`sync: false` 전송 완료·취소 시까지 유지). `auto` 모드에서도 사용자 탭 편입(`tab_adopt`), 사용자 제어 스페이스 인계(`space_take_over`), 화면 전환(`space_select`/`tab_select`), 비등록 호스트로의 `quick_connect`(저장된 Tabby 프로필은 스페이스의 `auto`/`approve` 정책을 따름), 민감 로컬·원격 SFTP 경로(`.ssh`, `.aws`, `.gnupg`, `.kube`, `.env*`, `*.pem`, `*.key`, `/etc/shadow`, `/etc/sudoers*`, `/etc/cron*`, `/private/var/root/`, `authorized_keys` 등), 위험한 `sftp_chmod`(SUID `4xxx`, SGID `2xxx`, 기타 쓰기 `xx2`)는 반드시 Tabby UI 승인을 요구 |
| 4. SFTP·SSH·감사 로그 (`sftpOperations.ts`, `activityLog.ts`) | 절대 경로 필수, Windows UNC/SMB 공유 및 `/dev`·`/proc`·`/sys`·`/System/Volumes/Data` 차단, Tabby 설정·플러그인(`config.yaml`, `plugins/`, `tabby-space/`, NTFS ADS·trailing dot 변형 포함) 자가 수정 차단, `lstat`+`realpath` 심링크 거부, 업로드 시 `O_RDONLY \| O_NOFOLLOW \| O_NONBLOCK` + `fh.stat().isFile()` 검증, 다운로드 `wx` `0600` 원자적 임시 파일 및 이름 변경 직전 재검증, `sftp_read`/`sftp_write` `4 MiB` 상한(선형 base64 검증), 원격 `..` 탐색·`/` 변경 차단, `quick_connect`의 `-oProxyCommand` 플래그·포트 범위·제어문자·평문 `user:<secret>@host` 차단, 로그 저장 전 비밀값·URI 자격 증명·CLI 플래그·개인키 블록 자동 마스킹, `0600` 심링크 거부 JSONL 로그 |

### 설치 및 실행

- **Tabby 플러그인 탭 설치**: `설정 -> 플러그인`에서 `space`를 검색해 설치한 뒤 Tabby를 완전히 종료(`Cmd + Q`)하고 다시 실행합니다.
- **소스에서 빌드 및 설치**:
  ```bash
  npm install --legacy-peer-deps
  npm run check
  npm run audit:layout
  npm run verify:design
  npm run install:tabby
  ```
- **시각 에셋 재생성 및 라이브 점검**:
  ```bash
  npm run audit:layout -- --screenshots
  npm run docs:media
  npm run smoke
  ```

### 라이선스

MIT
