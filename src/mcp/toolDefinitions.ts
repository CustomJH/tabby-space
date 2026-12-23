export interface McpToolDefinition {
    name: string
    description: string
    inputSchema: Record<string, unknown>
}

export const UNIFIED_ADAPTER_TOOL_NAME = 'tabby_space'
export const MCP_TOOL_CATEGORIES = ['space', 'profile', 'tab', 'terminal', 'sftp'] as const
export type McpToolCategory = (typeof MCP_TOOL_CATEGORIES)[number]

export function classifyToolCategory (toolName: string): McpToolCategory {
    if (toolName.startsWith('space_')) {
        return 'space'
    }
    if (toolName === 'profile_list' || toolName === 'quick_connect') {
        return 'profile'
    }
    if (toolName.startsWith('tab_') || toolName.startsWith('pane_')) {
        return 'tab'
    }
    if (toolName.startsWith('sftp_')) {
        return 'sftp'
    }
    return 'terminal'
}

const PANE_INDEX_PROP = {
    type: 'integer',
    minimum: 0,
    description: 'Optional 0-based split pane index (defaults to the focused pane of the tab).',
} as const

export const MCP_TOOL_DEFINITIONS: readonly McpToolDefinition[] = [
    // ── Space Management (6) ─────────────────────────────────────────────────
    {
        name: 'space_list',
        description: 'List all Tabby spaces (user spaces and agent spaces), their ownership state, live activity, approval mode, and tab counts.',
        inputSchema: {
            type: 'object',
            properties: {},
            additionalProperties: false,
        },
    },
    {
        name: 'space_create',
        description: 'Create a dedicated Agent Space for a goal, or resume an existing agent space by spaceId or name. Tabs opened in this space do not steal user focus. Note: approvalMode cannot downgrade a global "approve" policy to "auto".',
        inputSchema: {
            type: 'object',
            properties: {
                name: { type: 'string', description: 'Short descriptive goal name for the agent space (required when creating a new space).' },
                spaceId: { type: 'string', description: 'Existing agent spaceId to resume.' },
                color: { type: 'string', description: 'Optional hex accent color (e.g. #a78bfa).' },
                approvalMode: { type: 'string', enum: ['auto', 'approve'], description: 'Optional per-space approval override.' },
            },
            additionalProperties: false,
        },
    },
    {
        name: 'space_select',
        description: 'Switch the visible Tabby window to a specific spaceId. Never call space_select during background agent work (pass spaceId directly to each action instead); switching the visible space triggers mandatory user approval in Tabby.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Target space ID.' },
            },
            required: ['spaceId'],
            additionalProperties: false,
        },
    },
    {
        name: 'space_hand_off',
        description: 'Delegate control of an Agent Space to the user for manual steps (SSH 2FA, password, sudo, interactive prompt). Stop operating until the user confirms and you call space_take_over.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                reason: { type: 'string', description: 'Clear instruction shown to the user inside Tabby.' },
            },
            required: ['spaceId', 'reason'],
            additionalProperties: false,
        },
    },
    {
        name: 'space_take_over',
        description: 'Resume agent control of an Agent Space after a user hand-off. If the user currently holds direct control (ownership="user"), taking over triggers mandatory user approval in Tabby.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
            },
            required: ['spaceId'],
            additionalProperties: false,
        },
    },
    {
        name: 'space_finish',
        description: 'Close an Agent Space and its agent-created tabs. Pass keep labels/IDs to leave selected tabs for the user. User-origin tabs are never closed.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID to finish.' },
                keep: {
                    type: 'array',
                    items: { type: 'string' },
                    description: 'Optional list of tab labels (e.g. ["t1"]) or tabIds to keep open for the user.',
                },
            },
            required: ['spaceId'],
            additionalProperties: false,
        },
    },

    // ── Profiles & Quick Connect (2) ─────────────────────────────────────────
    {
        name: 'profile_list',
        description: 'List saved Tabby local shell and SSH profiles (metadata only; passwords and private keys are never returned).',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Optional case-insensitive filter on name, host, or group.' },
                type: { type: 'string', description: 'Optional profile type filter (e.g. ssh, local).' },
            },
            additionalProperties: false,
        },
    },
    {
        name: 'quick_connect',
        description: 'Open an ad-hoc SSH, telnet, serial, or socket connection inside an Agent Space using Tabby quick-connect syntax (e.g. "user@host:22", "ssh://ops@10.0.0.5") without stealing focus.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Target Agent Space ID.' },
                query: { type: 'string', description: 'Quick-connect target string (e.g. user@host:2222, ssh://host, telnet://host:23).' },
                label: { type: 'string', description: 'Optional custom tab label (default auto-assigned t1, t2, ...).' },
                waitReadyMs: { type: 'number', description: 'Optional ms to wait for terminal initialization (default 4000).' },
            },
            required: ['spaceId', 'query'],
            additionalProperties: false,
        },
    },

    // ── Tab & Split Pane Management (11) ─────────────────────────────────────
    {
        name: 'tab_list',
        description: 'List tabs with live readiness, SSH/reconnect state, keyboard-interactive prompt metadata, pane counts, and running-command indicators.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Filter tabs to this space ID.' },
                includeUserSpaces: { type: 'boolean', description: 'Include read-only summary of user-space tabs (default false).' },
            },
            additionalProperties: false,
        },
    },
    {
        name: 'tab_open',
        description: 'Open a new local or saved SSH terminal tab inside an Agent Space without stealing focus from the user.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Target Agent Space ID.' },
                profileId: { type: 'string', description: 'Exact Tabby profile ID from profile_list.' },
                profileName: { type: 'string', description: 'Profile name (exact or substring match) when profileId is omitted.' },
                label: { type: 'string', description: 'Optional custom tab label (default auto-assigned t1, t2, ...).' },
                waitReadyMs: { type: 'number', description: 'Optional ms to wait for terminal session initialization (default 4000).' },
            },
            required: ['spaceId'],
            additionalProperties: false,
        },
    },
    {
        name: 'tab_adopt',
        description: 'Adopt an existing Tabby tab into an Agent Space. Never call tab_adopt unless the user explicitly asked to share an already-open tab (prefer tab_open or quick_connect in your Agent Space instead). Adopting a user tab always requires explicit user approval inside Tabby.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Target Agent Space ID.' },
                tabId: { type: 'string', description: 'Tab ID obtained from tab_list(includeUserSpaces=true).' },
                label: { type: 'string', description: 'Optional label inside the agent space.' },
            },
            required: ['spaceId', 'tabId'],
            additionalProperties: false,
        },
    },
    {
        name: 'tab_release',
        description: 'Release an adopted tab from an Agent Space back to its original user space.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'Tab label (e.g. t1) or tabId.' },
            },
            required: ['spaceId', 'tab'],
            additionalProperties: false,
        },
    },
    {
        name: 'tab_close',
        description: 'Close an agent-origin tab inside an Agent Space. Refuses to close user-origin tabs.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'Tab label (e.g. t1) or tabId.' },
            },
            required: ['spaceId', 'tab'],
            additionalProperties: false,
        },
    },
    {
        name: 'tab_select',
        description: 'Mark a tab as active within an Agent Space. Stays in the background by default; setting focusWindow=true switches the user window and triggers mandatory user approval in Tabby.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'Tab label (e.g. t1) or tabId.' },
                focusWindow: { type: 'boolean', description: 'Also switch the visible Tabby window to this space and tab (default false).' },
            },
            required: ['spaceId', 'tab'],
            additionalProperties: false,
        },
    },
    {
        name: 'tab_duplicate',
        description: 'Duplicate an existing tab inside an Agent Space without stealing user focus.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'Source tab label or tabId to duplicate.' },
                label: { type: 'string', description: 'Optional label for the duplicated tab.' },
                waitReadyMs: { type: 'number', description: 'Optional ms to wait for terminal initialization (default 4000).' },
            },
            required: ['spaceId', 'tab'],
            additionalProperties: false,
        },
    },
    {
        name: 'tab_rename',
        description: 'Rename a tab custom display title and/or its short space label inside an Agent Space.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'Tab label (e.g. t1) or tabId.' },
                title: { type: 'string', description: 'New Tabby custom tab title.' },
                label: { type: 'string', description: 'New short label inside this Agent Space (must be unique within the space).' },
            },
            required: ['spaceId', 'tab'],
            additionalProperties: false,
        },
    },
    {
        name: 'tab_split',
        description: 'Split a terminal tab pane horizontally or vertically inside an Agent Space.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'Tab label (e.g. t1) or tabId.' },
                direction: { type: 'string', enum: ['right', 'bottom', 'left', 'top'], description: 'Split placement relative to the target pane (default right).' },
                paneIndex: PANE_INDEX_PROP,
                waitReadyMs: { type: 'number', description: 'Optional ms to wait for the new split pane session (default 3000).' },
            },
            required: ['spaceId', 'tab'],
            additionalProperties: false,
        },
    },
    {
        name: 'pane_list',
        description: 'List all panes inside a tab (including split views) with focus, readiness, SSH, and command-running state.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'Tab label (e.g. t1) or tabId.' },
            },
            required: ['spaceId', 'tab'],
            additionalProperties: false,
        },
    },
    {
        name: 'pane_focus',
        description: 'Focus a specific split pane inside an Agent Space tab by 0-based paneIndex.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'Tab label (e.g. t1) or tabId.' },
                paneIndex: { type: 'integer', minimum: 0, description: '0-based pane index from pane_list.' },
            },
            required: ['spaceId', 'tab', 'paneIndex'],
            additionalProperties: false,
        },
    },

    // ── Terminal Control & Session Lifecycle (9) ─────────────────────────────
    {
        name: 'exec_command',
        description: 'Execute a command inside an Agent Space terminal tab/pane. Supports POSIX sentinel (default), powershell, cmd, and raw modes, background launch for long jobs, soft-detach capped at 55000ms (safely under 60s MCP client timeouts), and optional Ctrl+C abort on timeout.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'Tab label (e.g. t1) or tabId.' },
                command: { type: 'string', description: 'Shell command to execute.' },
                mode: { type: 'string', enum: ['sentinel', 'raw', 'powershell', 'cmd'], description: 'Execution/completion detection mode (default sentinel).' },
                onTimeout: { type: 'string', enum: ['keep', 'abort'], description: 'When timeout elapses, keep running (default) or send Ctrl+C ("abort").' },
                background: { type: 'boolean', description: 'Launch the command detached in the background and return immediately with pid/stillRunning (recommended for jobs > 55s).' },
                paneIndex: PANE_INDEX_PROP,
                timeoutMs: { type: 'number', description: 'Hard wait timeout in ms (default 30000, max 55000 per MCP call).' },
                idleMs: { type: 'number', description: 'Idle wait in ms for raw mode (default 1200).' },
                maxChars: { type: 'number', description: 'Max returned characters (default 32000).' },
                rawOutput: { type: 'boolean', description: 'Keep raw ANSI escape codes (default false).' },
            },
            required: ['spaceId', 'tab', 'command'],
            additionalProperties: false,
        },
    },
    {
        name: 'send_input',
        description: 'Send raw text, Enter, or control signals (SIGINT/EOF/ESC/SIGTSTP) to an Agent Space terminal tab or pane for interactive prompts.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'Tab label (e.g. t1) or tabId.' },
                text: { type: 'string', description: 'Raw text to write to the terminal.' },
                pressEnter: { type: 'boolean', description: 'Append carriage return after text.' },
                signal: { type: 'string', enum: ['SIGINT', 'EOF', 'ESC', 'SIGTSTP'], description: 'Optional control character to send.' },
                paneIndex: PANE_INDEX_PROP,
            },
            required: ['spaceId', 'tab'],
            additionalProperties: false,
        },
    },
    {
        name: 'read_buffer',
        description: 'Read terminal scrollback/viewport lines from an Agent Space tab or pane without running a command.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'Tab label (e.g. t1) or tabId.' },
                tail: { type: 'number', description: 'Return the last N lines (default 120 when offset is omitted).' },
                offset: { type: 'number', description: '0-based starting line index for pagination.' },
                limit: { type: 'number', description: 'Max lines to return from offset (default 120).' },
                paneIndex: PANE_INDEX_PROP,
            },
            required: ['spaceId', 'tab'],
            additionalProperties: false,
        },
    },
    {
        name: 'wait_for_output',
        description: 'Wait for new output in an Agent Space terminal tab or pane until a regex pattern matches or the stream becomes idle.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'Tab label (e.g. t1) or tabId.' },
                pattern: { type: 'string', description: 'Optional JavaScript regex pattern to match.' },
                timeoutMs: { type: 'number', description: 'Hard timeout in ms (default 10000, max 55000).' },
                idleMs: { type: 'number', description: 'Idle completion window in ms when pattern is omitted (default 800).' },
                maxChars: { type: 'number', description: 'Max returned characters (default 32000).' },
                rawOutput: { type: 'boolean', description: 'Keep raw ANSI escape codes (default false).' },
                paneIndex: PANE_INDEX_PROP,
            },
            required: ['spaceId', 'tab'],
            additionalProperties: false,
        },
    },
    {
        name: 'command_status',
        description: 'Inspect active running exec_command status for a tab/pane or across all tabs in an Agent Space.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'Optional tab label or tabId filter.' },
                paneIndex: PANE_INDEX_PROP,
            },
            required: ['spaceId'],
            additionalProperties: false,
        },
    },
    {
        name: 'command_abort',
        description: 'Emergency stop for a running command on an Agent Space tab/pane. Sends Ctrl+C and cancels the active waiter without blocking on approval.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'Tab label (e.g. t1) or tabId.' },
                paneIndex: PANE_INDEX_PROP,
            },
            required: ['spaceId', 'tab'],
            additionalProperties: false,
        },
    },
    {
        name: 'session_reconnect',
        description: 'Reconnect a disconnected or closed SSH/connectable terminal tab inside an Agent Space.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'Tab label (e.g. t1) or tabId.' },
                paneIndex: PANE_INDEX_PROP,
                waitReadyMs: { type: 'number', description: 'Optional ms to wait for reconnection readiness (default 5000).' },
            },
            required: ['spaceId', 'tab'],
            additionalProperties: false,
        },
    },
    {
        name: 'ssh_keyboard_interactive',
        description: 'Respond to or reject an active SSH keyboard-interactive authentication prompt (MFA, TOTP, password) on an SSH tab. Response values are never logged or shown in approval prompts.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'SSH tab label or tabId.' },
                responses: {
                    type: 'array',
                    items: { type: 'string' },
                    description: 'Ordered response values matching the pending prompts.',
                },
                reject: { type: 'boolean', description: 'Set true to cancel/reject the pending keyboard-interactive prompt.' },
                paneIndex: PANE_INDEX_PROP,
            },
            required: ['spaceId', 'tab'],
            additionalProperties: false,
        },
    },
    {
        name: 'session_environment',
        description: 'Passively inspect terminal session metadata (working directory, foreground process, dimensions, SSH host/user, port forwards, readiness) without sending any commands.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'Tab label (e.g. t1) or tabId.' },
                paneIndex: PANE_INDEX_PROP,
            },
            required: ['spaceId', 'tab'],
            additionalProperties: false,
        },
    },

    // ── SFTP & File Transfers (13) ───────────────────────────────────────────
    {
        name: 'sftp_list',
        description: 'List directory entries over SFTP using an active SSH tab inside an Agent Space.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'SSH tab label or tabId.' },
                path: { type: 'string', description: 'Remote directory path (e.g. /etc/nginx).' },
                paneIndex: PANE_INDEX_PROP,
            },
            required: ['spaceId', 'tab', 'path'],
            additionalProperties: false,
        },
    },
    {
        name: 'sftp_stat',
        description: 'Inspect metadata (size, mode, directory/symlink flags, modified time) of a remote path via SFTP.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'SSH tab label or tabId.' },
                path: { type: 'string', description: 'Remote path.' },
                paneIndex: PANE_INDEX_PROP,
            },
            required: ['spaceId', 'tab', 'path'],
            additionalProperties: false,
        },
    },
    {
        name: 'sftp_read',
        description: 'Read a remote file via SFTP on an active SSH tab inside an Agent Space.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'SSH tab label or tabId.' },
                path: { type: 'string', description: 'Remote file path.' },
                encoding: { type: 'string', enum: ['utf8', 'base64'], description: 'Output encoding (default utf8).' },
                maxBytes: { type: 'number', description: 'Maximum bytes to read (default 262144, max 4194304).' },
                paneIndex: PANE_INDEX_PROP,
            },
            required: ['spaceId', 'tab', 'path'],
            additionalProperties: false,
        },
    },
    {
        name: 'sftp_write',
        description: 'Write a remote file via SFTP on an active SSH tab inside an Agent Space. Subject to approval when approval mode is "approve".',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'SSH tab label or tabId.' },
                path: { type: 'string', description: 'Remote file path.' },
                content: { type: 'string', description: 'File contents encoded as utf8 or base64.' },
                encoding: { type: 'string', enum: ['utf8', 'base64'], description: 'Input encoding (default utf8).' },
                paneIndex: PANE_INDEX_PROP,
            },
            required: ['spaceId', 'tab', 'path', 'content'],
            additionalProperties: false,
        },
    },
    {
        name: 'sftp_mkdir',
        description: 'Create a remote directory via SFTP (supports recursive parent creation). Subject to approval when approval mode is "approve".',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'SSH tab label or tabId.' },
                path: { type: 'string', description: 'Remote directory path to create.' },
                recursive: { type: 'boolean', description: 'Create missing parent directories (default false).' },
                paneIndex: PANE_INDEX_PROP,
            },
            required: ['spaceId', 'tab', 'path'],
            additionalProperties: false,
        },
    },
    {
        name: 'sftp_delete',
        description: 'Delete a remote file or directory via SFTP (set recursive=true for non-empty directories). Subject to approval when approval mode is "approve".',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'SSH tab label or tabId.' },
                path: { type: 'string', description: 'Remote file or directory path to delete.' },
                recursive: { type: 'boolean', description: 'Delete directory contents recursively (default false).' },
                paneIndex: PANE_INDEX_PROP,
            },
            required: ['spaceId', 'tab', 'path'],
            additionalProperties: false,
        },
    },
    {
        name: 'sftp_rename',
        description: 'Rename or move a remote file or directory via SFTP. Subject to approval when approval mode is "approve".',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'SSH tab label or tabId.' },
                sourcePath: { type: 'string', description: 'Existing remote path.' },
                destPath: { type: 'string', description: 'Destination remote path.' },
                paneIndex: PANE_INDEX_PROP,
            },
            required: ['spaceId', 'tab', 'sourcePath', 'destPath'],
            additionalProperties: false,
        },
    },
    {
        name: 'sftp_chmod',
        description: 'Change permissions (chmod) of a remote file or directory via SFTP. Subject to approval when approval mode is "approve".',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'SSH tab label or tabId.' },
                path: { type: 'string', description: 'Remote file or directory path.' },
                mode: { type: 'string', description: 'Octal permission mode string such as "0755" or "644".' },
                paneIndex: PANE_INDEX_PROP,
            },
            required: ['spaceId', 'tab', 'path', 'mode'],
            additionalProperties: false,
        },
    },
    {
        name: 'sftp_upload',
        description: 'Stream-upload a local file from disk to a remote SSH path via SFTP. Supports sync=true (default) or async background transfer (sync=false returning transferId).',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'SSH tab label or tabId.' },
                localPath: { type: 'string', description: 'Absolute local file path to upload.' },
                remotePath: { type: 'string', description: 'Destination remote path.' },
                sync: { type: 'boolean', description: 'Wait for upload completion (default true); set false for async background transfer.' },
                maxBytes: { type: 'number', description: 'Optional size limit in bytes (default 104857600, max 536870912).' },
                paneIndex: PANE_INDEX_PROP,
            },
            required: ['spaceId', 'tab', 'localPath', 'remotePath'],
            additionalProperties: false,
        },
    },
    {
        name: 'sftp_download',
        description: 'Stream-download a remote SSH file directly to a local disk path via SFTP. Supports sync=true (default) or async background transfer (sync=false returning transferId).',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'SSH tab label or tabId.' },
                remotePath: { type: 'string', description: 'Source remote file path.' },
                localPath: { type: 'string', description: 'Destination local file path.' },
                sync: { type: 'boolean', description: 'Wait for download completion (default true); set false for async background transfer.' },
                maxBytes: { type: 'number', description: 'Optional size limit in bytes (default 104857600, max 536870912).' },
                paneIndex: PANE_INDEX_PROP,
            },
            required: ['spaceId', 'tab', 'remotePath', 'localPath'],
            additionalProperties: false,
        },
    },
    {
        name: 'sftp_transfer_status',
        description: 'Query progress, byte count, state, and error details of an SFTP upload/download transfer by transferId.',
        inputSchema: {
            type: 'object',
            properties: {
                transferId: { type: 'string', description: 'Transfer ID returned by sftp_upload or sftp_download.' },
            },
            required: ['transferId'],
            additionalProperties: false,
        },
    },
    {
        name: 'sftp_transfer_list',
        description: 'List tracked SFTP file transfers, optionally filtered by spaceId or transfer state.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Optional Agent space ID filter.' },
                status: { type: 'string', enum: ['running', 'completed', 'failed', 'cancelled'], description: 'Optional transfer state filter.' },
            },
            additionalProperties: false,
        },
    },
    {
        name: 'sftp_transfer_cancel',
        description: 'Cancel an active background SFTP upload or download transfer.',
        inputSchema: {
            type: 'object',
            properties: {
                transferId: { type: 'string', description: 'Active transfer ID to cancel.' },
            },
            required: ['transferId'],
            additionalProperties: false,
        },
    },
]

const ADAPTER_ACTION_ENUM: readonly string[] = [
    'help',
    ...MCP_TOOL_DEFINITIONS.map(def => def.name),
]

export const MCP_ADAPTER_TOOL_DEFINITION: McpToolDefinition = {
    name: UNIFIED_ADAPTER_TOOL_NAME,
    description: [
        'Unified Tabby Space & MCP terminal adapter. Approve this single tool once to run all 41 Tabby operations across isolated Agent Spaces (zero interference with user spaces).',
        'Pass { action, params }. Call action="help" (optional params: { action } or { category: "space"|"profile"|"tab"|"terminal"|"sftp" }) for exact JSON schemas.',
        'Workflow: always call space_create -> open dedicated tabs via tab_open or quick_connect -> exec_command/sftp_* -> space_finish.',
        'Isolation rules: Never call tab_adopt unless the user explicitly asked to share an open tab (prefer tab_open/quick_connect). Never call space_select or tab_select(focusWindow=true) during background work unless the user asked to switch their visible screen.',
        'Spaces: space_list(), space_create({name|spaceId,color?,approvalMode?}), space_select({spaceId}), space_hand_off({spaceId,reason}), space_take_over({spaceId}), space_finish({spaceId,keep?}).',
        'Profiles: profile_list({query?,type?}), quick_connect({spaceId,query,label?,waitReadyMs?}).',
        'Tabs/Panes: tab_list({spaceId?,includeUserSpaces?}), tab_open({spaceId,profileId?,profileName?,label?,waitReadyMs?}), tab_adopt({spaceId,tabId,label?}), tab_release({spaceId,tab}), tab_close({spaceId,tab}), tab_select({spaceId,tab,focusWindow?}), tab_duplicate({spaceId,tab,label?,waitReadyMs?}), tab_rename({spaceId,tab,title?,label?}), tab_split({spaceId,tab,direction?,paneIndex?,waitReadyMs?}), pane_list({spaceId,tab}), pane_focus({spaceId,tab,paneIndex}).',
        'Terminal/Sessions: exec_command({spaceId,tab,command,background?,mode?,onTimeout?,paneIndex?,timeoutMs?,idleMs?,maxChars?,rawOutput?}), send_input({spaceId,tab,text?,pressEnter?,signal?,paneIndex?}), read_buffer({spaceId,tab,tail?,offset?,limit?,paneIndex?}), wait_for_output({spaceId,tab,pattern?,timeoutMs?,idleMs?,maxChars?,rawOutput?,paneIndex?}), command_status({spaceId,tab?,paneIndex?}), command_abort({spaceId,tab,paneIndex?}), session_reconnect({spaceId,tab,paneIndex?,waitReadyMs?}), ssh_keyboard_interactive({spaceId,tab,responses?,reject?,paneIndex?}), session_environment({spaceId,tab,paneIndex?}).',
        'SFTP/Transfers: sftp_list({spaceId,tab,path,paneIndex?}), sftp_stat({spaceId,tab,path,paneIndex?}), sftp_read({spaceId,tab,path,encoding?,maxBytes?,paneIndex?}), sftp_write({spaceId,tab,path,content,encoding?,paneIndex?}), sftp_mkdir({spaceId,tab,path,recursive?,paneIndex?}), sftp_delete({spaceId,tab,path,recursive?,paneIndex?}), sftp_rename({spaceId,tab,sourcePath,destPath,paneIndex?}), sftp_chmod({spaceId,tab,path,mode,paneIndex?}), sftp_upload({spaceId,tab,localPath,remotePath,sync?,maxBytes?,paneIndex?}), sftp_download({spaceId,tab,remotePath,localPath,sync?,maxBytes?,paneIndex?}), sftp_transfer_status({transferId}), sftp_transfer_list({spaceId?,status?}), sftp_transfer_cancel({transferId}).',
    ].join('\n'),
    inputSchema: {
        type: 'object',
        properties: {
            action: {
                type: 'string',
                enum: [...ADAPTER_ACTION_ENUM],
                description: 'Action name to run, or "help" to inspect full JSON schemas.',
            },
            params: {
                type: 'object',
                additionalProperties: true,
                description: 'Action parameter object (for action="help", optional { action?, category? }).',
            },
        },
        required: ['action'],
        additionalProperties: true,
    },
}
