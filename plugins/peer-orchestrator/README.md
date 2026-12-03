# peer-orchestrator

OpenCode 2 plugin that turns one session into an orchestrator of **independent top-level peer sessions**.
Each peer gets its own root session, its own composer in OpenCode Desktop, and its own tab. They are not
subagents: `parentID` is never set.

Built and tested against **OpenCode Desktop / CLI 2.2.5** (`@opencode/plugin@2.2.5`).

## Parts

| Part | Export | File |
| --- | --- | --- |
| Server | `.` | `src/index.ts` |
| RPC contract | `./rpc` | `src/rpc.ts` |
| Desktop GUI | `./gui-experimental` | `dist/gui-experimental.cjs` |

### Server (`src/index.ts`)

- `Plugin.define({ id: "peer-orchestrator", setup })`
- Registers the `spawn_peers` tool with `ctx.tool.transform`.
- Registers the RPC implementation with `ctx.rpc.register`.

`spawn_peers` input:

```json
{
  "tasks": [
    {
      "title": "Peer A",
      "prompt": "Investigate the parser and report findings.",
      "directory": "optional/working/directory",
      "agent": "4-developer"
    }
  ]
}
```

Behaviour:

1. When `agent` is supplied, resolves that **exact agent ID** with
   `ctx.agent.get({ agentID, location: { directory } })` in the peer's destination directory and
   requires `mode: "primary"` or `"all"`. Missing IDs and subagent-only agents fail that task.
2. Calls `ctx.session.create({ title, location?, agent? })` for every valid task.
   **`parentID` is never passed.** Reads the created session back with `ctx.session.get` and
   requires a root session and, when requested, an exact `session.agent` match **before sending
   any prompt**. A mismatch fails explicitly, names the session ID, and leaves the unprompted
   session for inspection; it never retries with Plan/default or silently changes agents.
3. Sends every initial prompt with `Promise.all` and `ctx.session.prompt(...)`.
   `session.prompt` resolves when the prompt is admitted to the session inbox, so the call does not
   wait for worker turns to finish.
4. Persists the worker inventory in plugin storage and emits the RPC event `spawned`.
5. Returns every admitted root session ID and its verified agent in the tool result, worker
   metadata, storage, and RPC inventory/event. The agent field is optional for older stored workers.

Limit: 8 tasks per call.

`agent` is optional: omitting it preserves OpenCode's default selection (which can be Plan).
It does **not** inherit the orchestrator's agent. Titles and role instructions in `prompt` do not
select an agent. IDs are case-sensitive and are not display names or aliases; whitespace is not
trimmed from IDs. The project file `.opencode/agents/4-developer.md` has runtime ID `4-developer`
(`mode: all`), even though its frontmatter contains `name: developer`; this was verified through
the installed 2.2.5 agent-list API.

In V2 2.2.5, `SessionCreateInput.agent` selects the session's real active agent.
`SessionPromptInput` has no active-agent selector: its `agents` field only attaches mentions and
does not switch agents. This plugin therefore selects at creation and verifies persisted session
state, rather than adding a pretend role to the prompt. Verification is a pre-admission snapshot,
not a lock: a user/plugin can still change a peer's agent later. Mock tests cover fallback detection;
no live worker/model execution is needed to run the tests.

### GUI (`src/gui.tsx` → `dist/gui-experimental.cjs`)

- Subscribes to `rpc.peer-orchestrator.spawned` and calls
  `ctx.tabs.open({ server, id }, { focus: false })` for each new root session.
- Adds the command **Open orchestrator workers**, also available as `/open-workers` in the composer.
  It calls the RPC method `workers` and opens the stored sessions again, so a missed event is recoverable.
- Resolves the Desktop sidecar by preferring the `builtin` server from `ctx.servers`.

## Build

Node and npm are required only for development or rebuilding the GUI; Bun is not needed.
The dependency-free mock test harness requires Node **24+** (`node:module.registerHooks` and
native TypeScript stripping). On Windows with PowerShell script execution disabled, use `npm.cmd`.

```powershell
cd plugins/peer-orchestrator
npm install
npm run typecheck
npm test
npm run build
```

`npm run build` writes the single CommonJS GUI bundle `dist/gui-experimental.cjs` with the
`@opencode/plugin/gui/vite` preset. The built bundle is committed, so a normal install does not
need a build step.

## Load

Register the plugin directory in the global OpenCode config:

`%USERPROFILE%\.config\opencode\opencode.jsonc`

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["C:/path/to/AI/plugins/peer-orchestrator"]
}
```

Use the absolute path of the directory on that machine, with forward slashes on Windows.

OpenCode watches config and plugin files. After a GUI rebuild the Desktop reloads the GUI bundle.
If the window does not pick it up, use **Settings > Extensions > Plugins > Reload** or `/reload`.
After updating the server source, check that the `spawn_peers` tool schema exposes `tasks[].agent`;
use `/reload` if it is still missing. No background service restart or unrelated config edit is needed.
The server loads `src/index.ts` directly; only the Desktop GUI uses `dist`.

## Use on another machine

1. Clone the repository and install the plugin dependencies:

   ```powershell
   git clone https://github.com/dinhtiendung210295/AI.git
   cd AI/plugins/peer-orchestrator
   npm install
   ```

2. Run `npm run build` only if you changed `src/gui.tsx` or `src/rpc.ts`. The committed
   `dist/gui-experimental.cjs` already works with OpenCode Desktop 2.2.x.

3. Add the absolute plugin directory to the global config at
   `%USERPROFILE%\.config\opencode\opencode.jsonc`. Create the file if it does not exist, or add
   one entry to the existing `plugins` array:

   ```jsonc
   {
     "$schema": "https://opencode.ai/config.json",
     "plugins": ["C:/Users/<you>/AI/plugins/peer-orchestrator"]
   }
   ```

   On macOS/Linux use a POSIX path such as `/home/<you>/AI/plugins/peer-orchestrator`.

4. Open **Settings > Extensions > Plugins** and confirm `peer-orchestrator` is active, or run
   `/reload` in the TUI. Ask the agent to call `spawn_peers`, or use `/open-workers` in the
   composer.

## Use

Ask the primary agent to call the tool, for example:

```text
Use spawn_peers with 3 tasks:
1. title "Peer A", prompt "Reply with PEER_A_OK"
2. title "Peer B", prompt "Reply with PEER_B_OK"
3. title "Peer C", prompt "Reply with PEER_C_OK"
```

Or call it directly when a Code Mode tool surface exposes `spawn_peers`.

To create a real Developer peer in the Unity project:

```json
{
  "tasks": [
    {
      "title": "Developer peer",
      "agent": "4-developer",
      "directory": "D:/Unity/UnityProjects/VR Boxing Rougelike",
      "prompt": "Your explicitly authorized development task goes here."
    }
  ]
}
```

Discover IDs for a destination with the read-only API (PowerShell):

```powershell
$directory = [uri]::EscapeDataString('D:/Unity/UnityProjects/VR Boxing Rougelike')
$cli = "$env:LOCALAPPDATA\Programs\ai.opencode.desktop\resources\opencode-cli.exe"
& $cli api get "/api/agent?location%5Bdirectory%5D=$directory"
```

Use `location[directory]`, not a bare `directory` query parameter, to read that project's agents.

Reopen missed worker tabs with:

- the command palette: **Open orchestrator workers**, or
- the composer slash command: `/open-workers`.

## Verify

The returned text lists each worker session ID. To inspect a session with the bundled CLI:

```powershell
$cli = "$env:LOCALAPPDATA\Programs\ai.opencode.desktop\resources\opencode-cli.exe"
& $cli api get "/api/session/<session-id>"
```

A peer session must have **no `parentID` field**, its own `location.directory`, and a normal chat composer
in Desktop. Subagent children do have `parentID` and are not listed as top-level tabs.
For an explicit Developer request, verify `agent: "4-developer"`, not `"plan"`. Later assistant
messages also report their actual `agent`; the plugin does not wait for a worker turn to verify those.

## Notes

- The GUI API is experimental (`./gui-experimental`), per OpenCode 2 documentation.
- RPC events are live-only. The command reads persisted state, which covers a window that missed an event.
- Worker prompts are stored locally in plugin storage to support reopening tabs.
- The tool must be allowed by the orchestrator agent's permissions (`subagent` is not used at all).
