# tabby-space

Multi-space terminal switcher and embedded loopback MCP server for [Tabby Terminal](https://tabby.sh/), inspired by `ego-browser` TaskSpaces.

Organize local shell and SSH tabs into separate user spaces (`Main`, `Space 2`, `Dev`, `Prod`), and let AI coding agents work inside isolated `Agent Spaces` over MCP without stealing your active focus or colliding with your input.

[한국어 안내 바로가기](#tabby-space-한국어)

## Features

### User Multi-Spaces and Profile Console
- Click the 2x2 Spaces grid icon on Tabby's top-right toolbar (next to Sync and Settings) to open a full-window Multi-Space Overview with live 16:10 terminal previews.
- Click `+ 새 스페이스` to create sequential spaces (`Space 2`, `Space 3`, ...) with distinct accent colors and switch directly into them. Rename or recolor any space later from `편집` or by double-clicking the space title. If you prefer naming spaces on creation, enable `스페이스 생성 시 이름·색상 직접 입력` in Settings or the Overview `관리` menu.
- By default, extra spaces created during a session are cleared when Tabby exits (`Reset on exit`). Enable `Keep created spaces on Tabby exit` in Settings or the Overview `Manage` menu if you want them preserved across restarts.
- Empty spaces open a single-row profile console with instant search across profile name, `user@host:port`, and group, plus `All / SSH / Local` filtering and keyboard navigation (`ArrowUp` / `ArrowDown` / `Enter`).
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
- Typing directly into an agent terminal or clicking `직접 제어` immediately switches ownership to the user and blocks agent commands until control is returned.
- For manual steps such as SSH 2FA or sudo passwords, agents call `space_hand_off`, pause until you confirm, and resume with `space_take_over`.
- User-origin tabs adopted into an agent space (`tab_adopt`) cannot be closed by the agent and can only be released (`tab_release`).

### Embedded Loopback MCP Server (Default Port `14232`)
- Runs inside Tabby on `127.0.0.1` only (no external daemon required).
- Change the listening port anytime (`1024-65535`) from `Settings -> Spaces & MCP` with instant restart and client drift detection.
- Supports Streamable HTTP (`http://127.0.0.1:14232/mcp`), legacy SSE (`http://127.0.0.1:14232/sse`), and health checks (`GET /health`).
- Rejects non-loopback `Origin` headers to defend against DNS rebinding, supports an optional Bearer auth token, and strips SSH passwords, passphrases, and private keys from `profile_list`.

### Command Approval Policy
- Switch between `Auto execute (auto)` and `Require approval (approve)` globally in `Settings -> Spaces & MCP` or per space in the agent status bar.
- In `approve` mode, `exec_command`, `send_input`, `sftp_write`, `tab_open`, and `tab_adopt` queue a docked approval card inside Tabby with a live countdown timer and fail-closed timeout (`APPROVAL_TIMEOUT`).

## Installation

### From Tabby Plugin Manager
1. Open Tabby `Settings -> Plugins`.
2. Search for `tabby-space` and click **Install**.
3. Restart Tabby completely (`Cmd + Q` on macOS, then reopen).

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

### One-Click Auto-Install Inside Tabby (Recommended)
Open `Settings -> Spaces & MCP -> 4. MCP Client Auto-Install`. `tabby-space` automatically detects installed clients on your machine and registers or updates them with one click (while preserving all existing servers and comments):

- **Claude Code** (`~/.claude.json`)
- **Codex CLI** (`~/.codex/config.toml`)
- **Antigravity (`agy`)** (`~/.gemini/config/mcp_config.json`)
- **Cursor** (`~/.cursor/mcp.json`)
- **Windsurf** (`~/.codeium/windsurf/mcp_config.json`)
- **VS Code** (`User/mcp.json`)

Click **Install all detected** to configure every detected client at once, or click **Install / Update / Remove** per client. If you change the port or Bearer token later, affected clients are flagged as `Needs update`.

### Manual CLI / JSON Setup

#### Claude Code
```bash
claude mcp add --scope user --transport http tabby-space http://127.0.0.1:14232/mcp
```

#### Codex CLI
```bash
codex mcp add tabby-space --url http://127.0.0.1:14232/mcp
```

#### Antigravity (`agy`)
```bash
agy mcp add tabby-space http://127.0.0.1:14232/mcp
```

#### MCP JSON (Cursor / Antigravity / Other Clients)
```json
{
  "mcpServers": {
    "tabby-space": {
      "type": "http",
      "url": "http://127.0.0.1:14232/mcp"
    }
  }
}
```

## MCP Tools (20)

| Category | Tools |
| --- | --- |
| Space control | `space_list`, `space_create`, `space_select`, `space_hand_off`, `space_take_over`, `space_finish` |
| Profiles and tabs | `profile_list`, `tab_list`, `tab_open`, `tab_adopt`, `tab_release`, `tab_close` |
| Execution and reading | `exec_command`, `send_input`, `read_buffer`, `wait_for_output` |
| SFTP operations | `sftp_list`, `sftp_stat`, `sftp_read`, `sftp_write` |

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

- **사용자 다중 스페이스와 프로필 콘솔**: 우측 상단 툴바의 2x2 격자 아이콘을 누르면 전체 창 멀티 스페이스 오버뷰가 열리고 각 스페이스의 실시간 16:10 터미널 미리보기를 볼 수 있습니다. `+ 새 스페이스`를 누르면 `Space 2`, `Space 3` 순으로 자동 생성되어 바로 전환되며, 필요하면 설정이나 오버뷰 `관리` 메뉴에서 생성 시 이름·색상 입력 모달과 `Tabby 종료 시 생성된 스페이스 유지` 여부(기본값: 종료 시 초기화)를 켜고 끌 수 있습니다. 빈 스페이스에서는 프로필명·`user@host:port`·그룹을 즉시 검색하고 키보드로 실행합니다.
- **Tabby 색상 구성 실시간 연동**: Tabby 설정의 `색상 구성`(다크·라이트·자동·커스텀)과 `외관 -> 테마`를 바꾸면 시작 화면, 멀티 스페이스, 터미널 미리보기, 32px 에이전트 바, 승인 패널, 모달, 측면 레일, 설정 화면 색상이 즉시 함께 바뀝니다. 원하면 `Tabby 색상 구성 연동`을 꺼서 기본 다크 팔레트로 고정할 수 있습니다.
- **영문·한국어 언어 지원 및 사용자 언어 패치(JSON)**: 기본값 `자동 (Tabby)`으로 Tabby 언어 설정을 자동 감지하며, 설정이나 오버뷰 `관리` 메뉴에서 `한국어`·`English`를 바로 전환할 수 있습니다. `Spaces & MCP` 설정에서 `템플릿 복사`로 전체 키 JSON을 내려받아 수정한 뒤 `JSON 불러오기`나 직접 편집으로 사용자 언어 패치를 적용할 수 있습니다.
- **에이전트 전용 스페이스와 제어권 보호**: 에이전트 스페이스 상단에 32px 도킹 상태 바가 표시되고 터미널 영역이 아래로 밀려 출력 행을 가리지 않습니다. 사용자가 에이전트 터미널에 직접 입력하거나 `직접 제어`를 누르면 즉시 사용자 제어로 전환됩니다. SSH 2FA나 비밀번호 입력이 필요할 때는 `space_hand_off`로 사용자에게 넘기고, 완료 후 `space_take_over`로 이어받습니다.
- **내장 루프백 MCP 서버 (기본 포트 `14232`, 사용자 변경 가능)**: 별도 데몬 없이 `127.0.0.1` 루프백 전용으로 Streamable HTTP(`/mcp`), 레거시 SSE(`/sse`), 상태 확인(`/health`)을 제공합니다. 설정 화면에서 포트 번호(`1024~65535`)를 바로 변경·적용할 수 있으며, 비루프백 `Origin` 차단, 선택적 Bearer 인증 토큰, `profile_list` 민감 필드 제거를 지원합니다.
- **명령 승인 정책**: `자동 실행 (auto)`과 `명령 승인 (approve)`을 전역 또는 스페이스별로 전환할 수 있습니다. 승인 모드에서는 실행 명령·입력·SFTP 쓰기 전에 승인 카드와 카운트다운이 표시되며, 제한 시간 초과 시 안전하게 거절됩니다.

### 설치 및 실행

- **Tabby 플러그인 탭 설치**: Tabby `설정 -> 플러그인`에서 `tabby-space`를 검색해 설치한 뒤 Tabby를 완전히 종료(`Cmd + Q`)하고 다시 실행합니다.
- **소스에서 직접 빌드·설치**:
  ```bash
  npm install --legacy-peer-deps
  npm run check
  npm run install:tabby
  ```
- **원클릭 MCP 클라이언트 자동 설치**: `설정 -> Spaces & MCP -> 4. MCP 클라이언트 원클릭 자동 설치`에서 이 기기에 설치된 Claude Code, Codex CLI, Antigravity(`agy`), Cursor, Windsurf, VS Code를 자동 감지하고 `감지된 항목 전체 설치` 또는 개별 `설치 / 업데이트 / 제거` 버튼으로 바로 등록합니다. 기존 설정과 주석은 그대로 보존됩니다.
- **동작 확인**: Tabby 재실행 후 `npm run smoke`로 실제 MCP 연결과 명령 실행을 검증합니다.

## License

MIT
