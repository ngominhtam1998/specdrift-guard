/**
 * SpecDrift Guard Custom UI Application.
 * Dual-mode:
 *  1) Live Atlassian Forge Custom UI inside Jira Cloud (jira:projectPage & jira:issuePanel)
 *  2) Standalone Interactive Sandbox executing the exact same deterministic ./engine/ modules
 */

import {
  evaluateReleaseReadiness,
  generateReleaseChecklist,
  generatePostmortemBrief,
  analyzeIssueDrift,
  extractRequirementClauses
} from './engine/index.js';
import { isForgeEnvironment, getForgeContext, invokeForgeResolver } from './forge-bridge.js';
import { createInitialScenarios } from './sandbox-data.js';

const ROVO_ACTIONS_META = [
  {
    key: 'audit-issue-drift',
    verb: 'GET',
    name: 'Audit Issue Spec Drift',
    desc: 'Compares Jira ACs against linked Confluence PRD for numeric mismatches, missing clauses & stale sync.'
  },
  {
    key: 'analyze-release-graph',
    verb: 'GET',
    name: 'Analyze Release Graph & Risk Score',
    desc: 'Runs 3-color DFS cycle detection, critical-path chain depth, scope creep & 5-pillar risk score.'
  },
  {
    key: 'generate-release-checklist',
    verb: 'CREATE',
    name: 'Generate Release Readiness Checklist',
    desc: 'Creates Go/No-Go checklist & rollback plan in Markdown, Jira ADF, and Confluence Storage XHTML.'
  },
  {
    key: 'snapshot-release-gate',
    verb: 'UPDATE',
    name: 'Save Release Gate Snapshot',
    desc: 'Persists auditable gate snapshot to @forge/kvs and computes Δ risk delta trend.'
  }
];

const ROVO_STARTERS = [
  'Audit PAY-104 for acceptance criteria and Confluence spec drift',
  'Analyze release blocker chains and circular dependencies for project PAY',
  'Generate a Release Readiness and Rollback Checklist for project PAY',
  'Save a Release Gate audit snapshot and compare risk delta for project PAY'
];

const state = {
  forgeMode: false,
  forgeContext: null,
  view: 'control-tower',
  checklistTab: 'formatted',
  scenarios: createInitialScenarios(),
  scenarioId: 'pay_blocked',
  selectedIssueKey: 'PAY-104',
  historyByProject: {},
  postedComments: [],
  rovoMessages: [
    {
      role: 'agent',
      title: 'SpecDrift Release Guardian ready',
      body: 'Connected to 4 deterministic Forge actions (audit-issue-drift, analyze-release-graph, generate-release-checklist, snapshot-release-gate). Click any conversation starter on the left or ask a release question below.',
      trace: null
    }
  ]
};

// Seed initial KVS history per scenario
for (const sc of Object.values(state.scenarios)) {
  state.historyByProject[sc.projectKey] = [...(sc.initialHistory || [])];
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(message) {
  const el = document.getElementById('toastBanner');
  if (!el) return;
  el.textContent = message;
  el.hidden = false;
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    el.hidden = true;
  }, 3200);
}

function getActiveScenario() {
  return state.scenarios[state.scenarioId];
}

function computeActiveData() {
  const sc = getActiveScenario();
  const analysis = evaluateReleaseReadiness(
    {
      projectKey: sc.projectKey,
      releaseName: sc.releaseName,
      sprintStartDate: sc.sprintStartDate,
      issues: sc.issues,
      specsById: sc.specsById
    },
    { nowIso: sc.evaluatedAt }
  );
  const checklist = generateReleaseChecklist(analysis);
  const history = state.historyByProject[sc.projectKey] || [];
  const previousSnapshot = history.length > 0 ? history[history.length - 1] : null;
  const brief = generatePostmortemBrief(analysis, previousSnapshot);
  return { sc, analysis, checklist, history, brief };
}

function riskColor(score) {
  if (score >= 60) return '#ef4444';
  if (score >= 30) return '#f59e0b';
  return '#22c55e';
}

function renderGaugeSvg(score) {
  const radius = 56;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, score));
  const offset = circumference - (clamped / 100) * circumference;
  const color = riskColor(clamped);

  return `
    <div class="gauge-wrap">
      <svg width="140" height="140" viewBox="0 0 140 140" aria-label="Release Risk Score ${clamped} out of 100">
        <circle cx="70" cy="70" r="${radius}" fill="none" stroke="#1e293b" stroke-width="11" />
        <circle cx="70" cy="70" r="${radius}" fill="none" stroke="${color}" stroke-width="11"
          stroke-linecap="round"
          stroke-dasharray="${circumference.toFixed(1)}"
          stroke-dashoffset="${offset.toFixed(1)}"
          transform="rotate(-90 70 70)" />
      </svg>
      <div class="gauge-center">
        <div class="gauge-score" style="color:${color}">${clamped}</div>
        <div class="gauge-label">Risk / 100</div>
      </div>
    </div>
  `;
}

function renderDependencyGraphSvg(graph) {
  const nodes = graph.nodes || [];
  const edges = graph.edges || [];
  if (nodes.length === 0) {
    return `<div class="card-meta">No issues in graph.</div>`;
  }

  // Deterministic 2-row grid layout sized to 680x252 viewBox
  const width = 680;
  const height = 252;
  const cols = nodes.length <= 3 ? Math.max(1, nodes.length) : Math.min(3, Math.max(1, Math.ceil(nodes.length / 2)));
  const positions = new Map();

  nodes.forEach((node, idx) => {
    const row = Math.floor(idx / cols);
    const col = idx % cols;
    const xStep = width / (cols + 1);
    const y = nodes.length <= 3 ? 120 : row === 0 ? 58 : 168;
    const xOffset = row === 1 && nodes.length % 2 === 0 ? 14 : 0;
    const x = xStep * (col + 1) + xOffset;
    positions.set(node.key, { x, y });
  });

  const edgeSvgs = edges
    .map((e) => {
      const a = positions.get(e.from);
      const b = positions.get(e.to);
      if (!a || !b) return '';
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy) || 1;
      const sameRowSkip = Math.abs(dy) < 10 && Math.abs(dx) > 220;
      const padStart = sameRowSkip ? 22 : 52;
      const padEnd = sameRowSkip ? 26 : 56;
      const sx = sameRowSkip ? a.x : a.x + (dx / dist) * padStart;
      const sy = sameRowSkip ? a.y + 25 : a.y + (dy / dist) * Math.min(24, Math.abs(dy) * 0.45);
      const ex = sameRowSkip ? b.x : b.x - (dx / dist) * padEnd;
      const ey = sameRowSkip ? b.y + 27 : b.y - (dy / dist) * Math.min(24, Math.abs(dy) * 0.45);

      const mx = (sx + ex) / 2;
      const my = sameRowSkip ? sy + 52 : (sy + ey) / 2 - (e.inCycle ? 22 : 12);
      const stroke = e.inCycle
        ? '#ef4444'
        : e.onCriticalPath
          ? '#f59e0b'
          : e.active
            ? '#579dff'
            : '#475569';
      const marker = e.inCycle ? 'url(#arrowRed)' : e.onCriticalPath ? 'url(#arrowAmber)' : 'url(#arrowBlue)';
      const dash = e.inCycle ? 'stroke-dasharray="6 3"' : '';

      return `<path d="M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}"
        fill="none" stroke="${stroke}" stroke-width="${e.inCycle ? 2.6 : 1.9}" ${dash} marker-end="${marker}" />`;
    })
    .join('');

  const nodeSvgs = nodes
    .map((n) => {
      const pos = positions.get(n.key);
      const border = n.inCycle
        ? '#ef4444'
        : String(n.statusCategory).toLowerCase() === 'done'
          ? '#22c55e'
          : n.onCriticalPath
            ? '#f59e0b'
            : '#32476b';
      const bg = n.inCycle ? '#2b131b' : '#152238';
      const shortStatus = n.status.length > 13 ? `${n.status.slice(0, 12)}…` : n.status;
      return `
        <g class="graph-node" data-inspect-issue="${escapeHtml(n.key)}" transform="translate(${(pos.x - 56).toFixed(1)}, ${(pos.y - 25).toFixed(1)})">
          <rect width="112" height="50" rx="9" fill="${bg}" stroke="${border}" stroke-width="2" />
          <text x="56" y="21" text-anchor="middle" fill="#f8fafc" font-family="Consolas, monospace" font-size="12.5" font-weight="700">${escapeHtml(n.key)}</text>
          <text x="56" y="38" text-anchor="middle" fill="#94a3b8" font-family="Segoe UI, sans-serif" font-size="10.5">${escapeHtml(shortStatus)}</text>
        </g>
      `;
    })
    .join('');

  return `
    <div class="graph-canvas-wrap">
      <svg class="graph-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Release dependency and blocker graph">
        <defs>
          <marker id="arrowRed" markerWidth="8" markerHeight="8" refX="7" refY="3.5" orient="auto">
            <polygon points="0 0, 8 3.5, 0 7" fill="#ef4444" />
          </marker>
          <marker id="arrowAmber" markerWidth="8" markerHeight="8" refX="7" refY="3.5" orient="auto">
            <polygon points="0 0, 8 3.5, 0 7" fill="#f59e0b" />
          </marker>
          <marker id="arrowBlue" markerWidth="8" markerHeight="8" refX="7" refY="3.5" orient="auto">
            <polygon points="0 0, 8 3.5, 0 7" fill="#579dff" />
          </marker>
        </defs>
        ${edgeSvgs}
        ${nodeSvgs}
      </svg>
    </div>
    <div class="graph-legend">
      <span class="legend-item"><span class="legend-dot" style="background:#ef4444"></span>Circular Deadlock (${graph.cycles.length})</span>
      <span class="legend-item"><span class="legend-dot" style="background:#f59e0b"></span>Critical Path (${graph.criticalPath.length ? graph.criticalPath.join(' → ') : 'None'})</span>
      <span class="legend-item"><span class="legend-dot" style="background:#22c55e"></span>Done</span>
      <span class="legend-item">Click any node to audit in Issue Panel</span>
    </div>
    ${
      graph.cycles.length > 0
        ? `<div class="cycle-alert">CYCLE DEADLOCK DETECTED: ${graph.cycles.map((c) => escapeHtml(c.join(' → '))).join('  |  ')}</div>`
        : ''
    }
  `;
}

function renderChecklistTabContent(checklist, history) {
  if (state.checklistTab === 'adf') {
    return `<pre class="code-viewer">${escapeHtml(JSON.stringify(checklist.jiraAdf, null, 2))}</pre>`;
  }
  if (state.checklistTab === 'confluence') {
    return `<pre class="code-viewer">${escapeHtml(checklist.confluenceStorage)}</pre>`;
  }
  if (state.checklistTab === 'history') {
    if (!history || history.length === 0) {
      return `<div class="card-meta">No @forge/kvs snapshots saved yet.</div>`;
    }
    return `
      <div class="checklist-box">
        ${[...history]
          .reverse()
          .map(
            (snap) => `
          <div class="timeline-item">
            <div>
              <div><strong>${escapeHtml(snap.releaseName)}</strong> <span class="badge verdict-${snap.verdict}">${escapeHtml(snap.verdict)}</span></div>
              <div class="card-meta">${escapeHtml(snap.evaluatedAt)} &bull; Key: <code>${escapeHtml(snap.storageKey)}</code></div>
            </div>
            <div style="text-align:right">
              <div style="font-weight:800;font-size:18px;color:${riskColor(snap.riskScore)}">${snap.riskScore}/100</div>
              <div class="card-meta">Cycles: ${snap.metrics?.activeCycles ?? 0}</div>
            </div>
          </div>
        `
          )
          .join('')}
      </div>
    `;
  }

  return `
    <div class="checklist-box">
      ${checklist.sections
        .map(
          (sec) => `
        <div class="checklist-section">
          <h4>${escapeHtml(sec.title)}</h4>
          ${sec.items
            .map(
              (item) => `
            <div class="check-item">
              <span class="badge sev-${item.severity}">${escapeHtml(item.severity)}</span>
              <span>${item.done ? '✅ ' : '☐ '}${escapeHtml(item.text)}</span>
            </div>
          `
            )
            .join('')}
        </div>
      `
        )
        .join('')}
    </div>
  `;
}

function renderControlTowerView() {
  const { sc, analysis, checklist, history, brief } = computeActiveData();
  const hasCycle = analysis.dependencyGraph.cycles.length > 0;
  const hasPay104Mismatch =
    sc.projectKey === 'PAY' &&
    analysis.issueAudits.some(
      (a) => a.issueKey === 'PAY-104' && a.findings.some((f) => f.code === 'NUMERIC_MISMATCH')
    );

  const deltaLabel =
    brief.previousRiskScore === null
      ? 'Baseline check'
      : `${brief.riskDelta > 0 ? '+' : ''}${brief.riskDelta} vs prior KVS snapshot (${brief.trend})`;

  return `
    <section class="card gate-hero">
      ${renderGaugeSvg(analysis.riskScore)}
      <div>
        <div class="gate-title-row">
          <h1 class="gate-release-name">${escapeHtml(analysis.releaseName)}</h1>
          <span class="verdict-pill verdict-${analysis.verdict}">${escapeHtml(analysis.verdict.replace('_', ' '))}</span>
        </div>
        <p class="gate-summary">${escapeHtml(checklist.executiveSummary)}</p>
        <div class="gate-submeta">
          <span>Project: <strong>${escapeHtml(analysis.projectKey)}</strong></span>
          <span>Issues: <strong>${analysis.metrics.doneIssues}/${analysis.metrics.totalIssues} Done</strong></span>
          <span>Critical Path Depth: <strong>${analysis.metrics.maxChainDepth} hops</strong></span>
          <span>KVS Trend: <strong>${escapeHtml(deltaLabel)}</strong></span>
        </div>
      </div>
      <div class="gate-actions">
        ${
          hasCycle
            ? `<button class="btn btn-primary" data-action="break-cycle">Break Cycle (PAY-105 → PAY-102)</button>`
            : ''
        }
        ${
          hasPay104Mismatch
            ? `<button class="btn btn-success" data-action="sync-pay104">Auto-Sync PAY-104 Spec SLA</button>`
            : ''
        }
        <button class="btn" data-action="save-snapshot">Save @forge/kvs Snapshot</button>
        <button class="btn" data-action="reset-scenario">Reset Scenario State</button>
      </div>
    </section>

    <section class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Spec &amp; AC Drift Findings</div>
        <div class="kpi-value" style="color:${analysis.metrics.criticalFindings > 0 ? '#ef4444' : '#38bdf8'}">${analysis.metrics.totalFindings}</div>
        <div class="kpi-note">${analysis.metrics.criticalFindings} critical SLA/threshold mismatch(es)</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Circular Blocker Deadlocks</div>
        <div class="kpi-value" style="color:${analysis.metrics.activeCycles > 0 ? '#ef4444' : '#22c55e'}">${analysis.metrics.activeCycles}</div>
        <div class="kpi-note">${analysis.metrics.staleBlockers} stale blocker(s) &bull; max depth ${analysis.metrics.maxChainDepth}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Scope Creep Velocity</div>
        <div class="kpi-value" style="color:${analysis.metrics.scopeCreepPct >= 20 ? '#f59e0b' : '#22c55e'}">+${analysis.metrics.scopeCreepPct}%</div>
        <div class="kpi-note">+${analysis.metrics.addedPoints} pts added after sprint start (${analysis.scopeCreepIssues.length} issue)</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">AC Verification Coverage</div>
        <div class="kpi-value" style="color:${analysis.metrics.acCompletionRate < 75 ? '#f59e0b' : '#22c55e'}">${analysis.metrics.acCompletionRate}%</div>
        <div class="kpi-note">Evaluated across ${analysis.metrics.totalIssues} Jira issues &amp; Confluence PRDs</div>
      </div>
    </section>

    <section class="workbench-grid">
      <div class="stack">
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Dependency &amp; Blocker Critical-Path Graph</h2>
            <span class="card-meta">3-Color DFS Cycle Detection + Bottleneck Analysis</span>
          </div>
          ${renderDependencyGraphSvg(analysis.dependencyGraph)}
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">5-Pillar Release Risk Attribution</h2>
            <span class="card-meta">Deterministic 0–100 Weighted Score</span>
          </div>
          <div class="pillar-list">
            ${analysis.pillars
              .map((p) => {
                const pct = Math.round((p.score / p.max) * 100);
                const fill =
                  p.status === 'CRITICAL' ? '#ef4444' : p.status === 'WARNING' ? '#f59e0b' : '#22c55e';
                return `
                  <div>
                    <div class="pillar-row-top">
                      <span><strong>${escapeHtml(p.label)}</strong></span>
                      <span>
                        <span class="badge sev-${p.status}">${p.status}</span>
                        <strong style="margin-left:8px;font-family:var(--mono)">${p.score}/${p.max}</strong>
                      </span>
                    </div>
                    <div class="pillar-track">
                      <div class="pillar-fill" style="width:${pct}%;background:${fill}"></div>
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Release Readiness &amp; Rollback Gate</h2>
          <div style="display:flex;gap:6px">
            <button class="btn btn-sm" data-action="copy-markdown">Copy .md</button>
            <button class="btn btn-sm btn-primary" data-action="post-jira-checklist">Post to Jira</button>
          </div>
        </div>
        <div class="subtabs">
          <button class="subtab-btn ${state.checklistTab === 'formatted' ? 'is-active' : ''}" data-checklist-tab="formatted">Checklist</button>
          <button class="subtab-btn ${state.checklistTab === 'adf' ? 'is-active' : ''}" data-checklist-tab="adf">Jira ADF JSON</button>
          <button class="subtab-btn ${state.checklistTab === 'confluence' ? 'is-active' : ''}" data-checklist-tab="confluence">Confluence XHTML</button>
          <button class="subtab-btn ${state.checklistTab === 'history' ? 'is-active' : ''}" data-checklist-tab="history">KVS Snapshots (${history.length})</button>
        </div>
        ${renderChecklistTabContent(checklist, history)}
      </div>
    </section>

    <section class="card">
      <div class="card-header">
        <h2 class="card-title">Sprint Spec Drift &amp; Confluence Coverage Matrix</h2>
        <span class="card-meta">Click Inspect to edit Acceptance Criteria live in Jira Issue Panel</span>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Issue</th>
              <th>Summary</th>
              <th>Status</th>
              <th>Linked Confluence Spec</th>
              <th>AC Verified</th>
              <th>Drift Score</th>
              <th>Top Finding</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            ${analysis.issueAudits
              .map((a) => {
                const statusCls =
                  String(a.status).toLowerCase() === 'done'
                    ? 'status-done'
                    : String(a.status).toLowerCase().includes('progress') ||
                        String(a.status).toLowerCase().includes('review')
                      ? 'status-progress'
                      : '';
                const topFinding = a.findings[0] ? a.findings[0].title : 'Synchronized with Spec';
                return `
                  <tr>
                    <td class="issue-key">${escapeHtml(a.issueKey)}</td>
                    <td>${escapeHtml(a.summary)}</td>
                    <td><span class="status-pill ${statusCls}">${escapeHtml(a.status)}</span></td>
                    <td class="card-meta">${a.specTitle ? escapeHtml(a.specTitle) : '<span style="color:#f59e0b">Unlinked</span>'}</td>
                    <td style="font-family:var(--mono)">${a.acStats.checked}/${a.acStats.explicitCheckboxes} (${a.acStats.completionRate}%)</td>
                    <td><span class="badge sev-${a.severity}">${a.driftScore}/100</span></td>
                    <td class="card-meta">${escapeHtml(topFinding)}</td>
                    <td><button class="btn btn-sm" data-inspect-issue="${escapeHtml(a.issueKey)}">Inspect</button></td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

function renderIssuePanelView() {
  const sc = getActiveScenario();
  let issue = sc.issues.find((i) => i.key === state.selectedIssueKey);
  if (!issue) {
    issue = sc.issues[0];
    state.selectedIssueKey = issue.key;
  }
  const specDoc = issue.specId ? sc.specsById[issue.specId] || null : null;
  const audit = analyzeIssueDrift(issue, specDoc, { nowIso: sc.evaluatedAt });
  const clauses = extractRequirementClauses(issue.description);

  return `
    <section class="card" style="margin-bottom:16px">
      <div class="card-header" style="margin-bottom:8px">
        <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
          <label class="sr-only" for="issueSelector">Select Jira Issue</label>
          <select id="issueSelector" class="select-input">
            ${sc.issues
              .map(
                (i) =>
                  `<option value="${escapeHtml(i.key)}" ${i.key === issue.key ? 'selected' : ''}>${escapeHtml(i.key)} — ${escapeHtml(i.summary.slice(0, 56))}</option>`
              )
              .join('')}
          </select>
          <span class="status-pill status-progress">${escapeHtml(issue.status)}</span>
          <span class="badge sev-${audit.severity}">Drift Score: ${audit.driftScore}/100 (${audit.severity})</span>
        </div>
        <button class="btn btn-primary" data-action="post-issue-comment">Post Drift Audit Comment (ADF)</button>
      </div>
      <div class="gate-submeta">
        <span>Priority: <strong>${escapeHtml(issue.priority)}</strong></span>
        <span>Assignee: <strong>${escapeHtml(issue.assignee || 'Unassigned')}</strong></span>
        <span>Story Points: <strong>${issue.storyPoints}</strong></span>
        <span>Linked Confluence Spec: <strong>${specDoc ? escapeHtml(specDoc.title) : 'None linked'}</strong></span>
      </div>
    </section>

    <section class="issue-panel-grid">
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Live Jira Acceptance Criteria Editor</h2>
          <span class="card-meta">Toggle checkboxes or edit SLA values — engine re-scores instantly</span>
        </div>

        <div class="ac-editor-list">
          ${clauses
            .map(
              (c, idx) => `
            <label class="ac-checkbox-row">
              <input type="checkbox" data-toggle-ac="${idx}" ${c.checked ? 'checked' : ''} />
              <span>${escapeHtml(c.text)}</span>
            </label>
          `
            )
            .join('')}
        </div>

        <label for="acRawTextarea" class="card-meta" style="display:block;margin-bottom:6px">
          Raw Jira Issue Description / Acceptance Criteria (try changing <code>800ms</code> → <code>250ms</code> and <code>5 retries</code> → <code>3 retries</code>):
        </label>
        <textarea id="acRawTextarea" class="ac-textarea">${escapeHtml(issue.description)}</textarea>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:10px">
          <button class="btn btn-primary" data-action="apply-ac-edit">Apply Edit &amp; Re-Audit Drift</button>
        </div>

        ${
          specDoc
            ? `
          <div style="margin-top:16px;padding-top:14px;border-top:1px solid var(--border)">
            <div class="card-title" style="font-size:13px;margin-bottom:6px">Linked Confluence PRD (${escapeHtml(specDoc.title)})</div>
            <pre class="code-viewer" style="max-height:160px">${escapeHtml(specDoc.body)}</pre>
          </div>
        `
            : ''
        }
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Clause-Level Spec Drift Findings (${audit.findings.length})</h2>
          <span class="card-meta">${audit.matchedPairs.length} spec clause(s) matched</span>
        </div>

        ${
          audit.findings.length === 0
            ? `<div class="check-item"><span class="badge sev-LOW">CLEAN</span><span>Zero spec drift detected! Acceptance criteria align with linked Confluence PRD.</span></div>`
            : audit.findings
                .map(
                  (f) => `
              <div class="finding-card ${f.severity === 'CRITICAL' ? 'is-critical' : f.severity === 'HIGH' ? 'is-high' : ''}">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px">
                  <strong>${escapeHtml(f.title)}</strong>
                  <span class="badge sev-${f.severity}">${escapeHtml(f.code)} (-${f.penalty})</span>
                </div>
                ${
                  f.specClause || f.jiraClause
                    ? `
                  <div class="diff-pair">
                    <div class="diff-box">
                      <div class="diff-box-label">Confluence Spec</div>
                      <div>${escapeHtml(f.specClause || 'Not documented in linked PRD')}</div>
                    </div>
                    <div class="diff-box">
                      <div class="diff-box-label">Jira Issue AC</div>
                      <div>${escapeHtml(f.jiraClause || 'Missing from Jira issue')}</div>
                    </div>
                  </div>
                `
                    : ''
                }
                <div class="card-meta"><strong>Remediation:</strong> ${escapeHtml(f.remediation)}</div>
              </div>
            `
                )
                .join('')
        }

        ${
          state.postedComments.filter((c) => c.issueKey === issue.key).length > 0
            ? `
          <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border)">
            <div class="card-title" style="font-size:13px;margin-bottom:8px">Recent Jira ADF Audit Comments</div>
            ${state.postedComments
              .filter((c) => c.issueKey === issue.key)
              .map(
                (c) => `
              <div class="check-item">
                <span class="badge sev-LOW">POSTED</span>
                <span><strong>${escapeHtml(c.timestamp)}</strong> — ${escapeHtml(c.summary)}</span>
              </div>
            `
              )
              .join('')}
          </div>
        `
            : ''
        }
      </div>
    </section>
  `;
}

function executeSimulatedRovoPrompt(promptText) {
  const { sc, analysis, checklist, brief } = computeActiveData();
  const lower = promptText.toLowerCase();

  // Route prompt to one of the 4 declared Forge Rovo actions
  const issueMatch = promptText.match(/\b([A-Z]{2,8}-\d+)\b/i);

  if (lower.includes('snapshot') || lower.includes('save') || lower.includes('delta')) {
    const storageKey = `snapshot:${sc.projectKey}:${Date.now()}`;
    const snap = {
      storageKey,
      projectKey: sc.projectKey,
      releaseName: analysis.releaseName,
      evaluatedAt: new Date().toISOString(),
      verdict: analysis.verdict,
      riskScore: analysis.riskScore,
      metrics: analysis.metrics
    };
    state.historyByProject[sc.projectKey] = [...(state.historyByProject[sc.projectKey] || []), snap];
    return {
      actionKey: 'snapshot-release-gate',
      actionVerb: 'UPDATE',
      inputs: { projectKey: sc.projectKey },
      result: {
        ok: true,
        storageKey,
        verdict: analysis.verdict,
        riskScore: analysis.riskScore,
        riskDelta: brief.riskDelta,
        trend: brief.trend,
        topActions: brief.topActions
      },
      summary: `Saved immutable gate snapshot to @forge/kvs (${storageKey}). Current Release Gate: ${analysis.verdict} (${analysis.riskScore}/100, trend: ${brief.trend}, Δ ${brief.riskDelta >= 0 ? '+' : ''}${brief.riskDelta}). Top next action: ${brief.topActions[0]}`
    };
  }

  if (lower.includes('checklist') || lower.includes('rollback') || lower.includes('sign-off')) {
    return {
      actionKey: 'generate-release-checklist',
      actionVerb: 'CREATE',
      inputs: { projectKey: sc.projectKey, releaseName: analysis.releaseName },
      result: {
        ok: true,
        verdict: checklist.verdict,
        riskScore: checklist.riskScore,
        sectionsCount: checklist.sections.length,
        totalTasks: checklist.sections.reduce((s, sec) => s + sec.items.length, 0),
        executiveSummary: checklist.executiveSummary
      },
      summary: `Generated Release Readiness & Rollback Checklist for ${checklist.releaseName} (${checklist.verdict}, ${checklist.riskScore}/100) with ${checklist.sections.reduce((s, sec) => s + sec.items.length, 0)} tailored gate tasks ready for Jira ADF comment or Confluence Sign-Off export.`
    };
  }

  if (issueMatch || lower.includes('audit') || lower.includes('drift')) {
    const targetKey = issueMatch ? issueMatch[1].toUpperCase() : sc.issues[0].key;
    const issue = sc.issues.find((i) => i.key === targetKey) || sc.issues[0];
    const specDoc = issue.specId ? sc.specsById[issue.specId] || null : null;
    const audit = analyzeIssueDrift(issue, specDoc, { nowIso: sc.evaluatedAt });
    const findingsSummary =
      audit.findings.length > 0
        ? audit.findings.map((f) => `[${f.severity}] ${f.title}`).join(' • ')
        : 'Zero spec drift findings.';
    return {
      actionKey: 'audit-issue-drift',
      actionVerb: 'GET',
      inputs: { issueKey: issue.key },
      result: {
        ok: true,
        issueKey: issue.key,
        driftScore: audit.driftScore,
        severity: audit.severity,
        specTitle: audit.specTitle,
        acCompletionRate: audit.acStats.completionRate,
        findings: audit.findings.map((f) => ({ code: f.code, severity: f.severity, title: f.title }))
      },
      summary: `Audited ${issue.key} against ${audit.specTitle || 'unlinked spec'}: Drift Score ${audit.driftScore}/100 (${audit.severity}). Findings: ${findingsSummary}`
    };
  }

  // Default: analyze-release-graph
  return {
    actionKey: 'analyze-release-graph',
    actionVerb: 'GET',
    inputs: { projectKey: sc.projectKey },
    result: {
      ok: true,
      projectKey: analysis.projectKey,
      verdict: analysis.verdict,
      riskScore: analysis.riskScore,
      activeCycles: analysis.dependencyGraph.cycles,
      criticalPath: analysis.dependencyGraph.criticalPath,
      staleBlockers: analysis.dependencyGraph.staleBlockers,
      scopeCreepPct: analysis.metrics.scopeCreepPct,
      topActions: brief.topActions
    },
    summary: `Release ${analysis.releaseName} scored ${analysis.riskScore}/100 (${analysis.verdict}). Detected ${analysis.dependencyGraph.cycles.length} circular deadlock(s)${
      analysis.dependencyGraph.cycles.length > 0
        ? ` (${analysis.dependencyGraph.cycles[0].join(' → ')})`
        : ''
    }, ${analysis.dependencyGraph.staleBlockers.length} stale blocker(s), and +${analysis.metrics.scopeCreepPct}% mid-sprint scope creep. Priority unblock: ${brief.topActions[0]}`
  };
}

function renderRovoAgentView() {
  return `
    <section class="rovo-grid">
      <div class="stack">
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">rovo:agent — Release Guardian</h2>
            <span class="badge sev-LOW">4 Actions</span>
          </div>
          <p class="card-meta" style="margin-top:0">
            Manifest key: <code>specdrift-release-guardian</code>. Every answer invokes a deterministic Forge Action — zero hallucinations.
          </p>
          ${ROVO_ACTIONS_META.map(
            (a) => `
            <div class="action-card">
              <div class="action-header">
                <code style="color:#579dff;font-weight:700">${escapeHtml(a.key)}</code>
                <span class="badge sev-MEDIUM">${escapeHtml(a.verb)}</span>
              </div>
              <div class="card-meta">${escapeHtml(a.desc)}</div>
            </div>
          `
          ).join('')}
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Conversation Starters</h2>
          </div>
          ${ROVO_STARTERS.map(
            (s) => `<button class="starter-btn" data-rovo-starter="${escapeHtml(s)}">${escapeHtml(s)}</button>`
          ).join('')}
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Rovo Agent Execution Console</h2>
          <span class="card-meta">Live deterministic action dispatch &amp; payload trace</span>
        </div>

        <div class="chat-log" id="rovoChatLog">
          ${state.rovoMessages
            .map(
              (m, idx) => `
            <div class="chat-msg ${m.role === 'user' ? 'is-user' : 'is-agent'}">
              ${m.title ? `<div style="font-weight:700;margin-bottom:4px;color:#ffffff">${escapeHtml(m.title)}</div>` : ''}
              <div>${escapeHtml(m.body)}</div>
              ${
                m.trace
                  ? `
                <details ${idx === state.rovoMessages.length - 1 ? 'open' : ''} style="margin-top:8px">
                  <summary style="cursor:pointer;font-family:var(--mono);font-size:11.5px;color:#38bdf8">
                    Forge Action Trace: ${escapeHtml(m.trace.actionKey)} [${escapeHtml(m.trace.actionVerb)}]
                  </summary>
                  <pre class="code-viewer" style="margin-top:6px;max-height:220px">${escapeHtml(JSON.stringify(m.trace, null, 2))}</pre>
                </details>
              `
                  : ''
              }
            </div>
          `
            )
            .join('')}
        </div>

        <form id="rovoForm" class="chat-input-row">
          <label class="sr-only" for="rovoPromptInput">Ask SpecDrift Release Guardian</label>
          <input id="rovoPromptInput" class="text-input" type="text" placeholder="Ask e.g. 'Audit PAY-104 for drift' or 'Analyze release blocker cycles'..." />
          <button type="submit" class="btn btn-primary">Run Rovo Action</button>
        </form>
      </div>
    </section>
  `;
}

function render() {
  const main = document.getElementById('appMain');
  if (!main) return;

  // Sync top tab states
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    const active = btn.dataset.view === state.view;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  if (state.view === 'control-tower') {
    main.innerHTML = renderControlTowerView();
  } else if (state.view === 'issue-panel') {
    main.innerHTML = renderIssuePanelView();
  } else {
    main.innerHTML = renderRovoAgentView();
  }

  bindDynamicHandlers();
}

function bindDynamicHandlers() {
  const main = document.getElementById('appMain');
  if (!main) return;

  main.querySelectorAll('[data-inspect-issue]').forEach((el) => {
    el.addEventListener('click', () => {
      state.selectedIssueKey = el.dataset.inspectIssue;
      state.view = 'issue-panel';
      render();
    });
  });

  main.querySelectorAll('[data-checklist-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.checklistTab = btn.dataset.checklistTab;
      render();
    });
  });

  const issueSelect = document.getElementById('issueSelector');
  if (issueSelect) {
    issueSelect.addEventListener('change', (e) => {
      state.selectedIssueKey = e.target.value;
      render();
    });
  }

  main.querySelectorAll('[data-toggle-ac]').forEach((cb) => {
    cb.addEventListener('change', () => {
      const sc = getActiveScenario();
      const issue = sc.issues.find((i) => i.key === state.selectedIssueKey);
      if (!issue) return;
      const targetIdx = Number(cb.dataset.toggleAc);
      let boxCounter = 0;
      const updatedLines = issue.description.split(/\r?\n/).map((line) => {
        if (/^\s*(?:[-*•]\s*)?\[[ xX]\]\s+/.test(line)) {
          if (boxCounter === targetIdx) {
            boxCounter++;
            return line.replace(/\[[ xX]\]/, cb.checked ? '[x]' : '[ ]');
          }
          boxCounter++;
        }
        return line;
      });
      issue.description = updatedLines.join('\n');
      showToast(`Updated Acceptance Criterion on ${issue.key} — re-scored live.`);
      render();
    });
  });

  main.querySelectorAll('[data-action]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const action = btn.dataset.action;
      const { sc, analysis, checklist } = computeActiveData();

      if (action === 'break-cycle') {
        const pay105 = sc.issues.find((i) => i.key === 'PAY-105');
        if (pay105) {
          pay105.links = pay105.links.filter((l) => l.targetKey !== 'PAY-102');
          pay105.assignee = 'Devon Brooks';
          pay105.updatedAt = '2026-12-03T12:00:00Z';
        }
        showToast('Removed circular edge PAY-105 → PAY-102 & assigned owner. Release Gate recalculated!');
        render();
        return;
      }

      if (action === 'sync-pay104') {
        const pay104 = sc.issues.find((i) => i.key === 'PAY-104');
        if (pay104) {
          pay104.updatedAt = '2026-12-03T13:00:00Z';
          pay104.description = [
            '## Acceptance Criteria',
            '- [x] POST /api/v2/payments/charge must enforce idempotency keys with p95 latency <= 250ms.',
            '- [x] Failed upstream gateway calls must perform max 3 retries with exponential backoff.',
            '- [x] Return HTTP 409 Conflict with deterministic replay payload on duplicate idempotency key.',
            '- [x] Feature flag kill-switch must allow instant rollback without database downgrade.'
          ].join('\n');
        }
        showToast('Synced PAY-104 ACs to Confluence PRD-214 (250ms SLA, max 3 retries).');
        render();
        return;
      }

      if (action === 'save-snapshot') {
        if (state.forgeMode) {
          await invokeForgeResolver('saveGateSnapshot', { projectKey: sc.projectKey, analysis });
        }
        const snap = {
          storageKey: `snapshot:${sc.projectKey}:${Date.now()}`,
          projectKey: sc.projectKey,
          releaseName: analysis.releaseName,
          evaluatedAt: new Date().toISOString(),
          verdict: analysis.verdict,
          riskScore: analysis.riskScore,
          metrics: analysis.metrics
        };
        state.historyByProject[sc.projectKey] = [...(state.historyByProject[sc.projectKey] || []), snap];
        state.checklistTab = 'history';
        showToast(`Saved Release Gate snapshot (${analysis.verdict}, ${analysis.riskScore}/100) to @forge/kvs.`);
        render();
        return;
      }

      if (action === 'reset-scenario') {
        const fresh = createInitialScenarios();
        state.scenarios[state.scenarioId] = fresh[state.scenarioId];
        state.historyByProject[sc.projectKey] = [...(fresh[state.scenarioId].initialHistory || [])];
        showToast('Scenario restored to initial sprint state.');
        render();
        return;
      }

      if (action === 'copy-markdown') {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(checklist.markdown).catch(() => {});
        }
        showToast('Release Readiness Checklist (.md) copied to clipboard.');
        return;
      }

      if (action === 'post-jira-checklist') {
        const targetIssueKey = sc.issues[0]?.key || 'PAY-104';
        if (state.forgeMode) {
          await invokeForgeResolver('publishChecklistToJira', { issueKey: targetIssueKey, checklist });
        }
        state.postedComments.unshift({
          issueKey: targetIssueKey,
          timestamp: new Date().toISOString().slice(0, 19).replace('T', ' '),
          summary: `Posted Release Gate ADF Checklist (${checklist.verdict}, ${checklist.riskScore}/100)`
        });
        showToast(`Posted Jira ADF Release Gate Checklist comment to ${targetIssueKey}.`);
        return;
      }

      if (action === 'apply-ac-edit') {
        const ta = document.getElementById('acRawTextarea');
        const issue = sc.issues.find((i) => i.key === state.selectedIssueKey);
        if (ta && issue) {
          issue.description = ta.value;
          issue.updatedAt = sc.evaluatedAt;
          showToast(`Re-audited ${issue.key} against linked Confluence Spec.`);
          render();
        }
        return;
      }

      if (action === 'post-issue-comment') {
        const issue = sc.issues.find((i) => i.key === state.selectedIssueKey);
        if (!issue) return;
        const specDoc = issue.specId ? sc.specsById[issue.specId] || null : null;
        const audit = analyzeIssueDrift(issue, specDoc, { nowIso: sc.evaluatedAt });
        state.postedComments.unshift({
          issueKey: issue.key,
          timestamp: new Date().toISOString().slice(0, 19).replace('T', ' '),
          summary: `Drift Score ${audit.driftScore}/100 (${audit.severity}) — ${audit.findings.length} finding(s)`
        });
        showToast(`Posted SpecDrift ADF audit comment on ${issue.key}.`);
        render();
      }
    });
  });

  main.querySelectorAll('[data-rovo-starter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      handleRovoSubmission(btn.dataset.rovoStarter);
    });
  });

  const rovoForm = document.getElementById('rovoForm');
  if (rovoForm) {
    rovoForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = document.getElementById('rovoPromptInput');
      if (!input || !input.value.trim()) return;
      handleRovoSubmission(input.value.trim());
    });
  }
}

function handleRovoSubmission(promptText) {
  state.rovoMessages.push({ role: 'user', title: 'You', body: promptText, trace: null });
  const exec = executeSimulatedRovoPrompt(promptText);
  state.rovoMessages.push({
    role: 'agent',
    title: `SpecDrift Release Guardian • ${exec.actionKey}`,
    body: exec.summary,
    trace: {
      actionKey: exec.actionKey,
      actionVerb: exec.actionVerb,
      inputs: exec.inputs,
      output: exec.result
    }
  });
  render();
  const chatLog = document.getElementById('rovoChatLog');
  if (chatLog) chatLog.scrollTop = chatLog.scrollHeight;
}

async function init() {
  // Populate scenario dropdown
  const select = document.getElementById('scenarioSelect');
  if (select) {
    select.innerHTML = Object.values(state.scenarios)
      .map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.label)}</option>`)
      .join('');
    select.value = state.scenarioId;
    select.addEventListener('change', (e) => {
      state.scenarioId = e.target.value;
      const sc = getActiveScenario();
      state.selectedIssueKey = sc.issues.find((i) => i.key === 'PAY-104')?.key || sc.issues[0].key;
      render();
    });
  }

  // Bind top view tabs
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.view = btn.dataset.view;
      render();
    });
  });

  // Detect live Atlassian Forge Custom UI runtime automatically
  if (isForgeEnvironment()) {
    state.forgeMode = true;
    const badge = document.getElementById('runtimeBadge');
    if (badge) {
      badge.textContent = 'Forge Cloud Live';
      badge.classList.add('is-forge');
    }
    const ctx = await getForgeContext();
    state.forgeContext = ctx;
    const projectKey = ctx?.extension?.project?.key;
    const issueKey = ctx?.extension?.issue?.key;
    if (ctx?.extension?.type === 'jira:issuePanel') {
      state.view = 'issue-panel';
    }
    if (projectKey) {
      try {
        const liveData = await invokeForgeResolver('getProjectControlTower', { projectKey });
        if (liveData?.analysis && liveData.analysis.issueAudits?.length > 0) {
          const liveIssues = liveData.analysis.issueAudits.map((a) => ({
            key: a.issueKey,
            summary: a.summary,
            status: a.status,
            statusCategory: a.status === 'Done' ? 'Done' : 'In Progress',
            priority: a.priority,
            assignee: null,
            storyPoints: 0,
            updatedAt: a.evaluatedAt,
            specId: null,
            description: a.matchedPairs.map((p) => `- [${p.jiraChecked ? 'x' : ' '}] ${p.jiraClause}`).join('\n'),
            links: [],
            subtasks: []
          }));
          state.scenarios.live_forge = {
            id: 'live_forge',
            label: `${projectKey} — Live Jira Cloud Project`,
            projectKey,
            releaseName: liveData.analysis.releaseName,
            sprintStartDate: liveData.analysis.sprintStartDate,
            evaluatedAt: liveData.analysis.evaluatedAt,
            specsById: {},
            issues: liveIssues,
            initialHistory: liveData.history || []
          };
          state.historyByProject[projectKey] = liveData.history || [];
          state.scenarioId = 'live_forge';
          state.selectedIssueKey = issueKey || liveIssues[0].key;
          if (select) {
            select.innerHTML = Object.values(state.scenarios)
              .map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.label)}</option>`)
              .join('');
            select.value = state.scenarioId;
          }
        }
      } catch {
        showToast('Live Jira project empty or missing scopes — Interactive Sandbox active.');
      }
    }
  }

  render();
}

init();
