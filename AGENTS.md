# AGENTS.md — Pilothouse

Self-hosted AI ops cockpit. A Go server (single binary) runs on the user's own machine; a static React client (web now, Capacitor later) connects to it with URL + bearer token. **No Netlify platform services are used** (no Netlify DB, Identity, Functions) — Netlify only hosts the static client, `install.sh` and the release binaries. Keep it that way; the user asked for this explicitly.

## Layout

```
server/                      Go module `pilothouse` (Go 1.26)
  cmd/pilothouse/main.go     CLI: serve | setup | info | token rotate | install-agent | version; TLS (autocert/sslip)
  internal/app/
    types.go                 All persisted types (State, Project, Resource, Server, Collector, Widget, Task, Alert, ...)
    store.go                 Store (RWMutex + state.json atomic rewrite, 2s debounce) and Metrics (gzip JSON time series)
    hub.go                   Pub/sub for SSE ("global", "session:<id>")
    app.go                   App wiring, tasks ingest (UpsertTask), project summaries
    collectors.go            Scheduler + collectors: http, server, docker, command, ssh_command (push = ingest only)
    ssh.go                   SSH pool (TOFU host keys in Server.Facts["hostKey"]), RunLocal
    alerts.go                Alert engine (Fire/Resolve/rules) + notification channels
    widgets.go               Server-side widget data resolution (ResolveWidget / Board)
    agent.go                 AgentManager: oh-my-pi RPC process per chat session, event mapping, UI requests, system prompt
    tools.go                 Host tools (ph_*) exposed to the agent + their execution
    builtin.go               Fallback OpenAI-compatible tool loop; model discovery (/models)
    http.go                  REST API + SSE + embedded web UI (SPA fallback)
    setup.go                 omp installer script, systemd unit, connection code, go:embed webui
    webui/                   Placeholder; build-release.sh copies web/dist here before `go build`
web/                         Vite + React 18 SPA
  src/lib/                   api.ts (fetch + SSE over fetch), conn.ts (saved connections, ph1: codes), demo.ts (in-browser mock API), queries.ts (TanStack Query hooks), types.ts, format.ts
  src/components/            Shell (rail/tabbar/agent dock), AgentChat, Widget (all widget types), charts (SVG), Topology, CustomWidget (sucrase), ui
  src/pages/                 Connect, Overview (home cockpit), ProjectPage (tabs), Servers, Alerts, AgentPage, Settings
  public/install.sh          One-line installer served by Netlify
scripts/build-release.sh     Netlify build: web build → embed → cross-compile linux amd64/arm64 into web/dist/releases (Go failure is non-fatal)
```

## Key decisions

- **Agent integration = oh-my-pi RPC.** `omp --mode rpc --model pilothouse/<id> --session-dir … --session-id <uuid> --append-system-prompt <file> --approval-mode <mode>`, `PI_CODING_AGENT_DIR=<data>/agent/omp` (isolated config; we write `models.yml` with provider `pilothouse`, `apiKey: PILOTHOUSE_MODEL_KEY` read from env, `disableStrictTools: true`). After `ready`, we send `set_host_tools`, `set_event_filter {messageUpdates:"delta"}`, `set_ask_dialog`. Host tool calls arrive as `host_tool_call` and are answered with `host_tool_result`. `extension_ui_request` select/confirm/input/ask become choice cards in the chat. Protocol reference: `src/modes/rpc/rpc-types.ts` in `@oh-my-pi/pi-coding-agent`.
- **Secrets never reach the model.** Server credentials are collected by `ph_request_server` (a form card posted straight to the server). API keys are masked in API responses (`maskConfig`, `publicSettings`, `publicServer`).
- **Collectors are the unit of repeatable sampling**; the agent explores once, then saves a collector. Metric key = `metricPrefix + name`, stored per project. Overview-board widgets reference other projects via `config.project`.
- **Widgets are resolved server-side** (`ResolveWidget`) so clients only render. New widget types need: a case in `widgets.go`, a renderer in `web/src/components/Widget.tsx` (and `MiniMetric` if pinnable), and docs in the `ph_upsert_widget` tool description.
- **Rules become guarded actions** (`Action.Guard = no_running_tasks`) — enforced in `App.RunAction`, not just in the prompt.
- Persistence is a single JSON file by design (dozens of projects). If it grows, swap `Store` for SQLite behind the same Read/Write API.
- Locks: never call `Store.Write`/`Store.Log`/`SSH.Run` while holding the store lock (the SSH host-key callback writes to the store).
- Client routing uses absolute `base: "/"`; `netlify.toml` has the SPA rewrite. Fonts are bundled via @fontsource (Google Fonts is blocked in mainland China).
- Demo mode (`conn.kind === "demo"`) routes every API call to `web/src/lib/demo.ts`; keep it roughly in sync with API shapes.

## Conventions

- UI copy is Simplified Chinese; code/comments English.
- Design tokens live in `web/src/styles.css` (warm dark "instrument panel": copper accent `--accent`, status colors `--ok/--warn/--down`, validated chart series `--s1..--s8`). Status is always paired with an icon or label, never color alone.
- API errors: Go handlers return `apiError{code,msg}`; client `api()` throws `ApiError` with the server message.
- Run `gofmt` on Go changes. Don't commit `web/dist` or files copied into `server/internal/app/webui` (except the placeholder `index.html`).
