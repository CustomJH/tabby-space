# tabby-space

Multi-space terminal switcher and embedded loopback MCP server for [Tabby Terminal](https://tabby.sh/), inspired by `ego-browser` TaskSpaces.

Organize local shell and SSH tabs into separate user spaces (`Main`, `Space 2`, `Dev`, `Prod`), and let AI coding agents work inside isolated `Agent Spaces` over MCP without stealing your active focus or colliding with your input.

[한국어 안내 바로가기](#tabby-space-한국어)

## Features

### User Multi-Spaces and Profile Console
- Click the 2x2 Spaces grid icon on Tabby's top-right toolbar (next to Sync and Settings) to open a full-window Multi-Space Overview with live 16:10 terminal previews.
- Click `+ 새 스페이스` to create sequential spaces (`Space 2`, `Space 3`, ...) with distinct accent colors and switch directly into them. Rename or recolor any space later from `편집` or by double-clicking the space title. If you prefer naming spaces on creation, enable `스페이스 생성 시 이름·색상 직접 입력` in Settings or the Overview `관리` menu.
- By default, extra spaces created during a session are cleared when Tabby exits (`Reset on exit`). Enable `Keep created spaces on Tabby exit` in Settings or the Overview `Manage` menu if you want them preserved across restarts.
- Empty spaces open a single-row profile console with instant search across profile name, `user@host:port`, and group, `All / SSH / Local` filtering, one-click group filter chips with live counts, a `List / Grouped` collapsible section view, and keyboard navigation (`ArrowUp` / `ArrowDown` / `Enter`).
- Enable an optional 54px side rail (`left` or `right`) and move tabs across spaces via the tab context menu (`Move to Space`).

### Tabby Color Scheme and Theme Sync
- Follows Tabby's active `Color scheme` (`dark`, `light`, `auto`, and custom schemes) and `Appearance -> Theme` automatically with contrast-checked tokens across the Start Page, Multi-Space Overview, terminal previews, 32px agent strip, approval cards, modal, side rail, toolbar icon, and `Spaces & MCP` settings.
- Toggle `Tabby 색상 구성 연동` / `Sync Tabby color scheme` off at any time in Settings or the Overview Manage menu to return to the built-in dark flight-console palette.

### Bilingual UI (English / Korean) and Custom Language Patch
- Built-in English and Korean UI translations automatically follow Tabby's language setting (`Auto (Tabby)`), or can be switched explicitly between `English` and `한국어` in Settings and the Overview Manage menu.
- Users can export the full JSON key template (`Copy template`), edit strings or add another language, and load it directly via `Import JSON` or the inline JSON editor in `Settings -> Spaces & MCP`.

### Isolated AI Agent Spaces
- AI agents create dedicated `Agent Spaces` and run shell, SSH, or SFTP tasks in the background without stealing your active tab or window focus.
- Inside an `Agent Space`, a docked 32px top status bar shows the active tool and ownership state (`running`, `delegated`, or `user takeover`) while shifting the terminal viewport down so no terminal line is covered.
- Active Agent Spaces display a theme-aware, non-obstructive perimeter aurora frame and subtle edge curtains (`pointer-events: none`) that intensify while executing, shift to amber when delegated to the user, turn off when you take control, and honor both OS `prefers-reduced-motion` and Tabby's `no-animations` setting.
- While an `Agent Space` is under AI control, user keyboard input, paste, hotkeys, and terminal/tab controls are locked so accidental input never disrupts running commands; clicking `직접 제어` (`Take control`) immediately unlocks full user control and pauses agent commands until control is returned.
- For manual steps such as SSH 2FA or sudo passwords, agents call `space_hand_off`, pause until you confirm, and resume with `space_take_over`.
- User-origin tabs adopted into an agent space (`tab_adopt`) cannot be closed by the agent and can only be released (`tab_release`).

### Embedded Loopback MCP Server (Default Port `14232`)
- Runs inside Tabby on `127.0.0.1` only (no external daemon required).
- **Single Adapter Mode (default)**: exposes a single unified `tabby_space` tool (`{ action, params }`) covering all 41 operations plus `action: "help"`. Approve `tabby_space` once in `agy`, Claude Code, Codex, or Cursor to use every action without repeated per-tool approval prompts. Direct calls to all 41 tool names remain supported, and you can switch to exposing all 41 individual tools anytime in `Settings -> Spaces & MCP` (or per request via `?tools=individual`).
- Change the listening port anytime (`1024-65535`) from `Settings -> Spaces & MCP` with instant restart and client drift detection.
- **Streamable HTTP (Recommended)**: `http://127.0.0.1:14232/space` is the primary transport enabled out of the box (`/mcp` is also accepted as a backwards-compatible alias), with `GET /health` for status checks and an optional Legacy SSE (`/sse`) fallback toggle in Settings for older SSE-only clients.
- Rejects non-loopback `Origin` headers to defend against DNS rebinding, supports an optional Bearer auth token, and strips SSH passwords, passphrases, and private keys from `profile_list`.

### Command Approval Policy
- Switch between `Auto execute (auto)` and `Require approval (approve)` globally in `Settings -> Spaces & MCP` or per space in the agent status bar.
- In `approve` mode, mutating commands (`exec_command`, `send_input`, `tab_open`, `quick_connect`, `tab_adopt`, `tab_duplicate`, `tab_split`, `session_reconnect`, `ssh_keyboard_interactive`, and mutating `sftp_*` tools) queue a docked approval card inside Tabby with a live countdown timer and fail-closed timeout (`APPROVAL_TIMEOUT`). Emergency `command_abort` and read-only status/inspection tools remain available without blocking.

## Installation

### From Tabby Plugin Manager
1. Open Tabby `Settings -> Plugins`.
2. Search for `space` (Tabby strips the `tabby-` prefix; on Tabby `v1.0.238`, newly published plugins may appear near the bottom of `Available` until search-relevance sorting ships).
3. Click **Get** and restart Tabby completely (`Cmd + Q` on macOS, then reopen).

Or install directly into Tabby's plugins directory from npm:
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

`npm run install:tabby` copies only `package.json` (without `devDependencies`) and `dist/` into your local Tabby plugins directory so Tabby never loads duplicate Angular or `tabby-core` copies. Restart Tabby completely after installing.

## Connect MCP Clients (Default Port `14232`)

**Streamable HTTP (Recommended):** `http://127.0.0.1:14232/space`

### One-Click Auto-Install Inside Tabby (Recommended)
Open `Settings -> Spaces & MCP -> 2. MCP Client Connect & Auto-Install`. `tabby-space` automatically detects installed clients on your machine and registers the Streamable HTTP endpoint (`http://127.0.0.1:14232/space`) with one click (while preserving all existing servers and comments):

- **Claude Code** (`~/.claude.json`)
- **Codex CLI** (`~/.codex/config.toml`)
- **Antigravity (`agy`)** (`~/.gemini/config/mcp_config.json`)
- **Cursor** (`~/.cursor/mcp.json`)
- **Windsurf** (`~/.codeium/windsurf/mcp_config.json`)
- **VS Code** (`User/mcp.json`)

Click **Register AI** on the Start Page, Multi-Space Overview (`Manage` menu or top bar), or `Settings -> Spaces & MCP` (right next to the `/space` endpoint URL or in Section 2) to register or re-sync every detected AI client at once, or click **Install / Update / Remove** per client. If you change the port or Bearer token later, affected clients are flagged as `Needs update`.

### Manual CLI / JSON Setup

#### Claude Code
```bash
claude mcp add --scope user --transport http tabby-space http://127.0.0.1:14232/space
```

#### Codex CLI
```bash
codex mcp add tabby-space --url http://127.0.0.1:14232/space
```

#### Antigravity (`agy`)
```bash
agy mcp add tabby-space http://127.0.0.1:14232/space
```

#### MCP JSON (Cursor / Antigravity / Other Clients)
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

## MCP Tools (Single `tabby_space` Adapter + 41 Operations)

By default, `tools/list` exposes one unified `tabby_space` tool (`{ "action": "<operation>", "params": { ... } }`, plus `action: "help"` to inspect exact JSON schemas) so MCP clients only ask for tool approval once. Switch **MCP tool exposure** to **Individual (41)** in Settings (or connect with `?tools=individual`) to list all 41 tools separately.

| Category | Actions / Tools |
| --- | --- |
| Space control (6) | `space_list`, `space_create`, `space_select`, `space_hand_off`, `space_take_over`, `space_finish` |
| Profiles and quick connect (2) | `profile_list`, `quick_connect` |
| Tabs and split panes (11) | `tab_list`, `tab_open`, `tab_adopt`, `tab_release`, `tab_close`, `tab_select`, `tab_duplicate`, `tab_rename`, `tab_split`, `pane_list`, `pane_focus` |
| Terminal control and sessions (9) | `exec_command` (`sentinel`/`powershell`/`cmd`/`raw`, `onTimeout`), `send_input`, `read_buffer`, `wait_for_output`, `command_status`, `command_abort`, `session_reconnect`, `ssh_keyboard_interactive`, `session_environment` |
| SFTP and file transfers (13) | `sftp_list`, `sftp_stat`, `sftp_read`, `sftp_write`, `sftp_mkdir`, `sftp_delete`, `sftp_rename`, `sftp_chmod`, `sftp_upload`, `sftp_download`, `sftp_transfer_status`, `sftp_transfer_list`, `sftp_transfer_cancel` |

## Development and Verification

```bash
npm run check            # typecheck + unit tests + production webpack bundle
npm run smoke            # live MCP smoke test against running Tabby on 127.0.0.1:14232
npm run smoke -- --keep  # keep the test Agent Space open in Tabby for visual inspection
```

---

## tabby-space (한국어)

Tabby 터미널에 사용자 다중 스페이스와 AI 에이전트 전용 스페이스(내장 MCP 서버)를 추가하는 플러그인입니다.

`ego-browser`의 TaskSpace 구조를 터미널에 맞게 옮겼습니다. 사용자는 여러 스페이스로 로컬 셸과 SSH 탭을 나눠 쓰고, AI 에이전트는 별도 `Agent Space`에서 사용자 포커스를 빼앗지 않고 터미널·SSH·SFTP 작업을 수행합니다.

### 주요 기능

- **사용자 다중 스페이스와 프로필 콘솔**: 우측 상단 툴바의 2x2 격자 아이콘을 누르면 전체 창 멀티 스페이스 오버뷰가 열리고 각 스페이스의 실시간 16:10 터미널 미리보기를 볼 수 있습니다. `+ 새 스페이스`를 누르면 `Space 2`, `Space 3` 순으로 자동 생성되어 바로 전환되며, 필요하면 설정이나 오버뷰 `관리` 메뉴에서 생성 시 이름·색상 입력 모달과 `Tabby 종료 시 생성된 스페이스 유지` 여부(기본값: 종료 시 초기화)를 켜고 끌 수 있습니다. 빈 스페이스에서는 프로필명·`user@host:port`·그룹을 즉시 검색하고, 원클릭 그룹 필터 바와 `목록 / 그룹별` 접이식 섹션 보기로 원하는 프로필을 빠르게 찾아 키보드로 실행합니다.
- **Tabby 색상 구성 실시간 연동**: Tabby 설정의 `색상 구성`(다크·라이트·자동·커스텀)과 `외관 -> 테마`를 바꾸면 시작 화면, 멀티 스페이스, 터미널 미리보기, 32px 에이전트 바, 승인 패널, 모달, 측면 레일, 설정 화면 색상이 즉시 함께 바뀝니다. 원하면 `Tabby 색상 구성 연동`을 꺼서 기본 다크 팔레트로 고정할 수 있습니다.
- **영문·한국어 언어 지원 및 사용자 언어 패치(JSON)**: 기본값 `자동 (Tabby)`으로 Tabby 언어 설정을 자동 감지하며, 설정이나 오버뷰 `관리` 메뉴에서 `한국어`·`English`를 바로 전환할 수 있습니다. `Spaces & MCP` 설정에서 `템플릿 복사`로 전체 키 JSON을 내려받아 수정한 뒤 `JSON 불러오기`나 직접 편집으로 사용자 언어 패치를 적용할 수 있습니다.
- **에이전트 전용 스페이스, 오로라 효과 및 제어권 보호**: 에이전트 스페이스 상단에 32px 도킹 상태 바가 표시되고 터미널 영역이 아래로 밀려 출력 행을 가리지 않습니다. 에이전트가 동작 중인 스페이스에서는 터미널 본문을 가리지 않는 테마 연동 오로라 테두리와 가장자리 커튼이 표시되며, 수동 위임 시 앰버 톤으로 바뀌고 사용자 제어 시 꺼집니다. AI 제어 중에는 터미널 입력·붙여넣기·단축키·탭 조작이 잠겨 오입력을 막으며, 사용자가 `직접 제어`를 눌렀을 때만 사용자 제어로 전환됩니다. SSH 2FA나 비밀번호 입력이 필요할 때는 `space_hand_off`로 사용자에게 넘기고, 완료 후 `space_take_over`로 이어받습니다.
- **내장 루프백 MCP 서버 (기본 포트 `14232`, Streamable HTTP 기본·단일 어댑터 기본값)**: 별도 데몬 없이 `127.0.0.1` 루프백 전용으로 **Streamable HTTP (권장): `http://127.0.0.1:14232/space`**(기존 `/mcp` 경로도 하위 호환 지원)와 상태 확인(`/health`)을 기본 제공하며, 구버전 전용 레거시 SSE(`/sse`)는 필요할 때만 설정에서 켤 수 있습니다. 기본값인 **단일 어댑터 모드(`tabby_space` 1개 도구)**를 쓰면 Antigravity(`agy`), Claude Code, Codex, Cursor에서 도구 허용을 한 번만 승인해도 41개 기능 전체(`action` + `params`, `action: "help"` 포함)를 반복 팝업 없이 사용할 수 있으며, 설정에서 41개 개별 도구 노출로 언제든 전환할 수 있습니다.
- **명령 승인 정책**: `자동 실행 (auto)`과 `명령 승인 (approve)`을 전역 또는 스페이스별로 전환할 수 있습니다. 승인 모드에서는 명령 실행, 입력 전송, 연결·분할, SSH 인증 응답, SFTP 변경·전송 전에 승인 카드와 카운트다운이 표시되며 제한 시간 초과 시 안전하게 거절됩니다. 긴급 중단(`command_abort`)과 읽기 전용 상태 조회는 승인 없이 바로 동작합니다.
- **41개 내장 MCP 기능**: 스페이스 제어(6), 프로필·빠른 연결(2), 탭·분할 패인 관리(11), 터미널 실행·다중 셸(`sentinel`/`powershell`/`cmd`/`raw`)·재연결·SSH MFA 응답·환경 조회(9), SFTP 파일 조작·스트리밍 업로드/다운로드·유휴 채널 자동 복구(13)를 모두 Agent Space 격리 모델 위에서 제공합니다.

### 설치 및 실행

- **Tabby 플러그인 탭 설치**: Tabby `설정 -> 플러그인`에서 `space`를 찾아 설치한 뒤 Tabby를 완전히 종료(`Cmd + Q`)하고 다시 실행합니다. Tabby `v1.0.238`에서는 신규 플러그인이 `Available` 목록 아래쪽에 표시될 수 있으며, 터미널에서 Tabby 플러그인 폴더로 이동해 `npm install tabby-space`로 바로 설치할 수도 있습니다.
- **소스에서 직접 빌드·설치**:
  ```bash
  npm install --legacy-peer-deps
  npm run check
  npm run install:tabby
  ```
- **원클릭 AI 클라이언트 일괄 등록**: 시작 화면 우측 상단, 멀티 스페이스 오버뷰(상단 바 및 `관리` 메뉴), `설정 -> Spaces & MCP` 상단(`http://127.0.0.1:14232/space` 복사 옆 `AI 일괄 등록`)과 `2. MCP 클라이언트 연결 및 원클릭 설치` 어디서든 클릭 한 번으로 Claude Code, Codex CLI, Antigravity(`agy`), Cursor, Windsurf, VS Code 중 이 PC에 감지된 도구를 모두 일괄 등록·재동기화합니다. 기존 설정과 주석은 그대로 보존됩니다.
- **동작 확인**: Tabby 재실행 후 `npm run smoke`로 실제 MCP 연결과 명령 실행을 검증합니다.

## License

MIT
