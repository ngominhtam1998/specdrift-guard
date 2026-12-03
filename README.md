# SpecDrift Guard — Atlassian Forge Release Readiness & Rovo Guardian

> **Codegeist 2026 Entry** — *"Build with context. Ship with confidence."*
> **Primary Track:** Apps for Software Teams | **Bonus Eligibility:** Best Rovo Agents (`rovo:agent` + 4 `action` modules) | **Architecture:** 100% Runs on Atlassian (`nodejs22.x`, zero external servers, zero external LLM keys)

**SpecDrift Guard** eliminates silent specification drift, hidden circular blocker deadlocks, and mid-sprint scope creep before code hits production. Running natively inside **Jira Cloud**, **Confluence Cloud**, and **Atlassian Rovo**, it connects Jira Acceptance Criteria, `Blocks / Is Blocked By` dependency graphs, and linked Confluence PRDs to compute a deterministic **5-Pillar Release Risk Score (`0–100`)**, detect SLA/numeric divergence, and generate 1-click **Go/No-Go Release Readiness & Rollback Checklists** directly into Jira ADF comments and Confluence Sign-Off pages.

- **Interactive Live Sandbox (GitHub Pages):** https://ngominhtam1998.github.io/specdrift-guard/
- **Forge Manifest:** Validated against official `@forge/manifest` v13.9.1 (`0` errors, `0` warnings)

---

## Why SpecDrift Guard?

Modern software teams lose hours — and ship avoidable incidents — because release context is fragmented across Jira tickets, Confluence PRDs, and issue link chains:

1. **Silent Spec & SLA Drift:** A Confluence PRD updates an endpoint SLA to `p95 <= 250ms` and `max 3 retries`, while the Jira Acceptance Criteria still read `<= 800ms` and `5 retries` — or drop a required `HTTP 409` idempotency clause altogether.
2. **Circular Blocker Deadlocks & Stale Chains:** `PAY-102 -> PAY-104 -> PAY-105 -> PAY-102` forms a hidden cycle where an unassigned, 5-day-stale infrastructure ticket silently blocks the entire release.
3. **Unreviewed Mid-Sprint Scope Creep:** Tickets added after sprint start introduce new endpoints (`/api/v2/refunds/bulk`) undocumented in any Confluence specification.
4. **Manual Go/No-Go Rituals:** Engineering leads burn release day stitching together checklists, rollback steps, and postmortem deltas by hand.

---

## Architecture (100% Runs on Atlassian)

```mermaid
flowchart LR
  subgraph AtlassianCloud["Atlassian Cloud Site"]
    JiraUI["Jira Issue Panel\n(jira:issuePanel)"]
    ProjectUI["Control Tower\n(jira:projectPage)"]
    RovoChat["Rovo Release Guardian\n(rovo:agent)"]
    Cron["Hourly Drift Sweep\n(scheduledTrigger)"]
  end

  subgraph ForgeRuntime["Atlassian Forge Serverless Runtime (nodejs22.x)"]
    Resolver["Forge Resolver\n(src/resolvers/index.js)"]
    Actions["4 Rovo Actions\n(audit-issue-drift, analyze-release-graph,\ngenerate-release-checklist, snapshot-release-gate)"]
    Engine["Deterministic Core Engine (src/engine/)\n• ADF & Confluence XHTML Parser\n• Spec & Numeric SLA Drift Detector\n• 3-Color DFS Cycle & Critical-Path Graph\n• 5-Pillar Risk Scorer (0-100) + Checklist"]
    Client["Atlassian Product Client\n(@forge/api + @forge/kvs)"]
  end

  subgraph DataLayer["Atlassian Platform APIs & Storage"]
    JiraAPI["Jira REST API v3\n(/search/jql, /issue, /comment, /remotelink)"]
    ConfAPI["Confluence REST API v2\n(/wiki/api/v2/pages)"]
    KVS["Forge Key-Value Store\n(@forge/kvs Snapshots & Audit History)"]
  end

  JiraUI --> Resolver
  ProjectUI --> Resolver
  RovoChat --> Actions
  Cron --> Engine
  Resolver --> Engine
  Actions --> Engine
  Engine --> Client
  Client --> JiraAPI
  Client --> ConfAPI
  Client --> KVS
```

---

## Forge Modules & Permissions (`manifest.yml`)

| Module | Key | Capability |
|---|---|---|
| `jira:issuePanel` | `specdrift-issue-panel` | Live per-issue Drift Score (`0–100`), side-by-side Confluence PRD vs Jira AC clause diff, interactive AC verification, and 1-click ADF audit comment posting. |
| `jira:projectPage` | `specdrift-control-tower` | Full Release Readiness Control Tower with SVG Risk Gauge, 5-Pillar Attribution, interactive Dependency & Cycle Graph, Spec Coverage Matrix, and Checklist/Confluence Sign-Off exporter. |
| `rovo:agent` | `specdrift-release-guardian` | Conversational Rovo Agent backed by 4 deterministic Forge actions and pre-wired conversation starters. |
| `action` (×4) | `audit-issue-drift`, `analyze-release-graph`, `generate-release-checklist`, `snapshot-release-gate` | Grounded `GET`, `CREATE`, and `UPDATE` actions preventing LLM guesswork on release gates. |
| `scheduledTrigger` | `hourly-drift-sweep` | Runs hourly via `asApp()` across tracked projects, persists `@forge/kvs` snapshots, and flags newly introduced cycles or risk spikes (`Δ >= +10`). |

**Declared Scopes:** `read:jira-work`, `write:jira-work`, `read:page:confluence`, `write:page:confluence`, `storage:app`.

---

## Core Deterministic Engine (`src/engine/`)

- **`adf.js`** — Parses Jira REST API v3 Atlassian Document Format (`taskList`, headings, bullets, inline cards) and Confluence Storage XHTML (`<ac:task-list>`) and generates valid Jira ADF & Confluence Storage XHTML checklists.
- **`driftDetector.js`** — Detects 7 structured drift classes: `NUMERIC_MISMATCH` (including cross-unit latency comparison like `250ms` vs `1s`), `MISSING_AC`, `ORPHAN_SCOPE` (undocumented endpoints), `UNCHECKED_CRITICAL`, `INCOMPLETE_SUBTASKS`, `STALE_SPEC_SYNC`, and `MISSING_SPEC_LINK`.
- **`dependencyGraph.js`** — Runs cycle-safe 3-color DFS circular blocker deadlock detection, longest critical-path computation, stale/unassigned blocker detection, fan-out bottleneck analysis (`>= 2` downstream blocked items), and external dependency surfacing.
- **`releaseScorer.js`** — Computes weighted **5-Pillar Release Risk (`0–100`)**: Spec & AC Drift (`0–25`), Blocker Chains & Cycles (`0–25`), Scope Creep Velocity (`0–20`), Verification & Rollback Gap (`0–20`), Ownership & Staleness (`0–10`), plus tailored Release Readiness Checklists and `@forge/kvs` Pre-Mortem Delta Briefs.

---

## Local Verification & Testing

```bash
npm install
npm run verify
```

`npm run verify` executes 3 deterministic checks:
1. `npm run build:ui` — Syncs `src/engine/` into `static/dashboard/engine/` and mirrors `static/dashboard/` to `docs/` (zero bundler, strict Forge CSP compliant).
2. `npm run validate:manifest` — Validates `manifest.yml` against Atlassian's official `@forge/manifest` v13.9.1 schema and checks every handler export in `src/index.js` and every resource directory.
3. `npm test` — Executes all 12 deterministic Node tests covering ADF/XHTML parsing, numeric drift, circular deadlocks, critical path, risk scoring, checklist generation, Rovo actions, scheduled trigger sweeps, and official Forge manifest validation (`12/12 PASS`).

---

## Deploy to Atlassian Cloud (`forge register` -> `forge deploy` -> `forge install`)

Prerequisites: Node.js `>= 20`, an Atlassian Cloud developer site (free at [go.atlassian.com/cloud-dev](https://go.atlassian.com/cloud-dev)), and `@forge/cli`.

```bash
# 1. Install Forge CLI globally (if not already installed)
npm install -g @forge/cli

# 2. Authenticate with your Atlassian developer account (email + API token)
forge login

# 3. Register your unique Forge app ID (updates app.id in manifest.yml)
forge register "SpecDrift Guard"

# 4. Sync UI engine assets and validate manifest + tests
npm run verify

# 5. Lint and deploy to Forge development (or production) environment
forge lint
forge deploy -e production

# 6. Install onto Jira AND Confluence on your Atlassian Cloud site
forge install -e production -p jira
forge install -e production -p confluence

# 7. Generate a public installation link for Codegeist 2026 judges
#    Developer Console -> Your App -> Distribution -> Enable Sharing -> Copy Install Link
```

> **Note for Jira-only sites:** If installed only on Jira, `atlassianClient.fetchConfluencePage()` degrades gracefully so the Jira Issue Panel and Control Tower remain 100% operational without errors.

---

## Project Structure

```text
├── manifest.yml                 # Official Forge manifest (nodejs22.x, 5 modules, 4 Rovo actions)
├── package.json                 # Minimal Forge dependencies (@forge/api, @forge/kvs, @forge/resolver)
├── src/
│   ├── index.js                 # Forge handler entrypoint
│   ├── engine/                  # Pure zero-dep deterministic analysis engine
│   ├── services/                # Real Jira REST v3, Confluence REST v2 & @forge/kvs adapters
│   ├── resolvers/               # Custom UI @forge/resolver definitions
│   ├── rovo/                    # 4 Rovo Agent Action handlers
│   └── triggers/                # Hourly scheduledTrigger sweep
├── static/dashboard/            # Dual-mode Forge Custom UI (strict CSP, zero inline scripts)
├── docs/                        # GitHub Pages interactive sandbox mirror
├── scripts/                     # UI sync & official @forge/manifest schema validator
└── tests/engine.test.mjs        # 12/12 passing deterministic test suite
```

## License

MIT — see [LICENSE](./LICENSE).
