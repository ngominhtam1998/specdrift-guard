import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validate } from '@forge/manifest';

import {
  extractTextFromAdf,
  extractTextFromConfluenceStorage,
  extractRequirementClauses,
  analyzeIssueDrift,
  analyzeDependencyGraph,
  evaluateReleaseReadiness,
  generateReleaseChecklist,
  generatePostmortemBrief
} from '../src/engine/index.js';
import { createAuditService } from '../src/services/auditService.js';
import { createRovoActions } from '../src/rovo/actions.js';
import { createScheduledSweep } from '../src/triggers/scheduledSweep.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('1. ADF parser extracts headings, bullets, and taskList checkbox states accurately', () => {
  const adf = {
    version: 1,
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Acceptance Criteria' }] },
      {
        type: 'taskList',
        attrs: { localId: 't1' },
        content: [
          {
            type: 'taskItem',
            attrs: { localId: 'i1', state: 'DONE' },
            content: [{ type: 'text', text: 'POST /api/v2/charge enforces p95 <= 250ms' }]
          },
          {
            type: 'taskItem',
            attrs: { localId: 'i2', state: 'TODO' },
            content: [{ type: 'text', text: 'Return HTTP 409 on duplicate idempotency key' }]
          }
        ]
      }
    ]
  };

  const text = extractTextFromAdf(adf);
  assert.match(text, /## Acceptance Criteria/);
  assert.match(text, /- \[x\] POST \/api\/v2\/charge enforces p95 <= 250ms/);
  assert.match(text, /- \[ \] Return HTTP 409 on duplicate idempotency key/);

  const clauses = extractRequirementClauses(text);
  assert.equal(clauses.length, 2);
  assert.equal(clauses[0].checked, true);
  assert.equal(clauses[1].checked, false);
});

test('2. Confluence Storage XHTML parser preserves ac:task completion states and strips markup', () => {
  const xhtml = `
    <h2>Requirements</h2>
    <ac:task-list>
      <ac:task><ac:task-id>1</ac:task-id><ac:task-status>complete</ac:task-status><ac:task-body>Verify HMAC signatures within &lt;= 300s tolerance.</ac:task-body></ac:task>
      <ac:task><ac:task-id>2</ac:task-id><ac:task-status>incomplete</ac:task-status><ac:task-body>Enforce 500 req/s tenant rate limit.</ac:task-body></ac:task>
    </ac:task-list>
  `;
  const text = extractTextFromConfluenceStorage(xhtml);
  const clauses = extractRequirementClauses(text);
  assert.equal(clauses.length, 2);
  assert.equal(clauses[0].checked, true);
  assert.match(clauses[0].text, /<= 300s/);
  assert.equal(clauses[1].checked, false);
});

test('3. Drift Detector catches CRITICAL numeric SLA & cross-unit latency/retry mismatches', () => {
  const spec = {
    id: '4401',
    title: 'PRD-214 Checkout SLA',
    updatedAt: '2026-12-01T10:00:00Z',
    body: [
      '## Requirements',
      '- POST /api/v2/payments/charge must enforce idempotency keys with p95 latency <= 250ms.',
      '- Failed upstream gateway calls must perform max 3 retries with exponential backoff.'
    ].join('\n')
  };

  const issue = {
    key: 'PAY-104',
    summary: 'Checkout idempotent retry middleware',
    status: 'In Review',
    priority: 'Highest',
    updatedAt: '2026-12-02T10:00:00Z',
    description: [
      '## Acceptance Criteria',
      '- [x] POST /api/v2/payments/charge must enforce idempotency keys with p95 latency <= 1s.',
      '- [x] Failed upstream gateway calls must perform max 5 retries with exponential backoff.'
    ].join('\n')
  };

  const audit = analyzeIssueDrift(issue, spec, { nowIso: '2026-12-03T12:00:00Z' });
  const numericFindings = audit.findings.filter((f) => f.code === 'NUMERIC_MISMATCH');
  assert.equal(numericFindings.length, 2);
  assert.equal(numericFindings[0].severity, 'CRITICAL');
  assert.ok(audit.driftScore >= 48);
});

test('4. Drift Detector flags MISSING_AC and ORPHAN_SCOPE undocumented endpoints', () => {
  const spec = {
    id: '4402',
    title: 'PRD-221 Webhooks',
    updatedAt: '2026-12-01T08:00:00Z',
    body: [
      '## Requirements',
      '- POST /webhooks/stripe must verify HMAC-SHA256 signatures.',
      '- Return HTTP 429 when burst limit exceeds 500 req/s.'
    ].join('\n')
  };

  const issue = {
    key: 'PAY-106',
    summary: 'Webhook handler + undocumented bulk refund endpoint',
    status: 'In Progress',
    priority: 'High',
    updatedAt: '2026-12-02T08:00:00Z',
    description: [
      '## Acceptance Criteria',
      '- [x] POST /webhooks/stripe must verify HMAC-SHA256 signatures.',
      '- [ ] Expose POST /api/v2/refunds/bulk supporting CSV batch payouts.'
    ].join('\n')
  };

  const audit = analyzeIssueDrift(issue, spec, { nowIso: '2026-12-03T12:00:00Z' });
  assert.ok(audit.findings.some((f) => f.code === 'MISSING_AC'));
  assert.ok(audit.findings.some((f) => f.code === 'ORPHAN_SCOPE'));
});

test('5. Drift Detector flags UNCHECKED_CRITICAL on In Review issues and STALE_SPEC_SYNC lag', () => {
  const spec = {
    id: '4403',
    title: 'PRD-300 Auth',
    updatedAt: '2026-12-03T10:00:00Z',
    body: '- Enforce OAuth2 PKCE verifier check.'
  };

  const issue = {
    key: 'SEC-201',
    summary: 'PKCE verifier check',
    status: 'In Review',
    priority: 'High',
    updatedAt: '2026-11-30T10:00:00Z',
    description: '- [ ] Enforce OAuth2 PKCE verifier check.'
  };

  const audit = analyzeIssueDrift(issue, spec, { nowIso: '2026-12-03T12:00:00Z', staleSpecHours: 12 });
  assert.ok(audit.findings.some((f) => f.code === 'UNCHECKED_CRITICAL'));
  assert.ok(audit.findings.some((f) => f.code === 'STALE_SPEC_SYNC'));
});

test('6. Dependency Graph detects 3-node circular blocker deadlock without infinite recursion', () => {
  const issues = [
    {
      key: 'PAY-102',
      summary: 'Orchestrator',
      status: 'In Progress',
      statusCategory: 'In Progress',
      assignee: 'Marcus',
      updatedAt: '2026-12-02T10:00:00Z',
      links: [{ type: 'Blocks', targetKey: 'PAY-104' }]
    },
    {
      key: 'PAY-104',
      summary: 'Retry middleware',
      status: 'In Review',
      statusCategory: 'In Progress',
      assignee: 'Devon',
      updatedAt: '2026-12-02T10:00:00Z',
      links: [{ type: 'Blocks', targetKey: 'PAY-105' }]
    },
    {
      key: 'PAY-105',
      summary: 'Redis failover',
      status: 'To Do',
      statusCategory: 'To Do',
      assignee: null,
      updatedAt: '2026-11-26T10:00:00Z',
      links: [{ type: 'Blocks', targetKey: 'PAY-102' }]
    }
  ];

  const graph = analyzeDependencyGraph(issues, { nowIso: '2026-12-03T12:00:00Z', staleDays: 3 });
  assert.equal(graph.cycles.length, 1);
  assert.equal(graph.cycles[0].length, 4); // A -> B -> C -> A
  assert.equal(graph.staleBlockers.length, 1);
  assert.equal(graph.staleBlockers[0].key, 'PAY-105');
  assert.equal(graph.unassignedBlockers.length, 1);
  assert.ok(graph.graphRiskScore >= 18);
});

test('7. Dependency Graph computes acyclic critical path, fan-out bottlenecks, and external blockers', () => {
  const issues = [
    {
      key: 'REL-1',
      summary: 'Schema migration',
      status: 'In Progress',
      statusCategory: 'In Progress',
      assignee: 'Ana',
      updatedAt: '2026-12-03T08:00:00Z',
      links: [
        { type: 'Blocks', targetKey: 'REL-2' },
        { type: 'Blocks', targetKey: 'REL-4' },
        { type: 'Is Blocked By', targetKey: 'INFRA-99' }
      ]
    },
    {
      key: 'REL-2',
      summary: 'Service rollout',
      status: 'To Do',
      statusCategory: 'To Do',
      assignee: 'Ben',
      updatedAt: '2026-12-03T08:00:00Z',
      links: [{ type: 'Blocks', targetKey: 'REL-3' }]
    },
    {
      key: 'REL-3',
      summary: 'Canary validation',
      status: 'To Do',
      statusCategory: 'To Do',
      assignee: 'Ben',
      updatedAt: '2026-12-03T08:00:00Z',
      links: []
    },
    {
      key: 'REL-4',
      summary: 'Audit exporter',
      status: 'To Do',
      statusCategory: 'To Do',
      assignee: 'Cara',
      updatedAt: '2026-12-03T08:00:00Z',
      links: []
    }
  ];

  const graph = analyzeDependencyGraph(issues, { nowIso: '2026-12-03T12:00:00Z' });
  assert.equal(graph.cycles.length, 0);
  assert.deepEqual(graph.criticalPath, ['INFRA-99', 'REL-1', 'REL-2', 'REL-3']);
  assert.equal(graph.maxChainDepth, 3);
  assert.equal(graph.bottlenecks.length, 1);
  assert.equal(graph.bottlenecks[0].key, 'REL-1');
  assert.equal(graph.externalBlockers.length, 1);
  assert.equal(graph.externalBlockers[0].blockerKey, 'INFRA-99');
});

test('8. Release Risk Scorer computes 5-pillar score, scope creep %, and flips NO_GO -> GO after remediation', () => {
  const spec = {
    id: 's1',
    title: 'PRD Core',
    updatedAt: '2026-11-28T10:00:00Z',
    body: '- POST /api/v1/revoke must complete <= 100ms.'
  };

  const blockedContext = {
    projectKey: 'CORE',
    releaseName: 'Core v1.0',
    sprintStartDate: '2026-11-23T09:00:00Z',
    specsById: { s1: spec },
    issues: [
      {
        key: 'CORE-1',
        summary: 'Revocation endpoint',
        status: 'In Review',
        statusCategory: 'In Progress',
        priority: 'Highest',
        assignee: 'Minh',
        storyPoints: 5,
        addedToSprintAt: '2026-11-22T09:00:00Z',
        updatedAt: '2026-12-02T10:00:00Z',
        specId: 's1',
        description: '- [ ] POST /api/v1/revoke must complete <= 500ms.',
        links: [{ type: 'Blocks', targetKey: 'CORE-2' }]
      },
      {
        key: 'CORE-2',
        summary: 'Late scope addition',
        status: 'To Do',
        statusCategory: 'To Do',
        priority: 'High',
        assignee: null,
        storyPoints: 5,
        addedToSprintAt: '2026-11-30T09:00:00Z',
        updatedAt: '2026-11-26T10:00:00Z',
        specId: null,
        description: '- [ ] Extra late scope item',
        links: [{ type: 'Blocks', targetKey: 'CORE-1' }]
      }
    ]
  };

  const blocked = evaluateReleaseReadiness(blockedContext, { nowIso: '2026-12-03T12:00:00Z' });
  assert.equal(blocked.verdict, 'NO_GO');
  assert.ok(blocked.riskScore >= 60);
  assert.equal(blocked.metrics.scopeCreepPct, 100);
  assert.equal(blocked.pillars.length, 5);

  // Remediate cycle, align SLA, check boxes, and complete
  const cleanContext = {
    ...blockedContext,
    issues: [
      {
        ...blockedContext.issues[0],
        status: 'Done',
        statusCategory: 'Done',
        description: '- [x] POST /api/v1/revoke must complete <= 100ms with rollback feature flag.',
        links: []
      }
    ]
  };

  const clean = evaluateReleaseReadiness(cleanContext, { nowIso: '2026-12-03T12:00:00Z' });
  assert.equal(clean.verdict, 'GO');
  assert.ok(clean.riskScore < 30);
});

test('9. Checklist & Postmortem Generator builds valid Jira ADF, Confluence XHTML, and snapshot delta', () => {
  const analysis = evaluateReleaseReadiness(
    {
      projectKey: 'PAY',
      releaseName: 'PAY v2.14',
      sprintStartDate: '2026-11-23T09:00:00Z',
      issues: [
        {
          key: 'PAY-1',
          summary: 'Payment retry',
          status: 'Done',
          statusCategory: 'Done',
          priority: 'Medium',
          assignee: 'Linh',
          storyPoints: 3,
          addedToSprintAt: '2026-11-22T09:00:00Z',
          updatedAt: '2026-12-03T09:00:00Z',
          description: '- [x] Verify retry backoff with rollback flag.',
          links: []
        }
      ]
    },
    { nowIso: '2026-12-03T12:00:00Z' }
  );

  const checklist = generateReleaseChecklist(analysis);
  assert.equal(checklist.jiraAdf.version, 1);
  assert.equal(checklist.jiraAdf.type, 'doc');
  assert.ok(checklist.jiraAdf.content.some((n) => n.type === 'taskList'));
  assert.match(checklist.confluenceStorage, /<ac:structured-macro ac:name="tip">/);
  assert.match(checklist.confluenceStorage, /<ac:task-list>/);
  assert.match(checklist.markdown, /SpecDrift Guard — Release Readiness Checklist/);

  const brief = generatePostmortemBrief(analysis, { riskScore: 68 });
  assert.equal(brief.trend, 'IMPROVING');
  assert.ok(brief.riskDelta < 0);
});

test('10. Rovo Agent Actions validate malformed keys and execute cleanly with injected Forge client', async () => {
  const kvStore = new Map();
  const fakeClient = {
    async fetchJiraIssue(key) {
      return {
        key,
        summary: 'Idempotency middleware',
        status: 'In Review',
        statusCategory: 'In Progress',
        priority: 'Highest',
        assignee: 'Devon',
        storyPoints: 5,
        updatedAt: '2026-12-02T10:00:00Z',
        specId: '101',
        description: '- [x] Enforce p95 <= 800ms on /api/v2/charge',
        links: [],
        subtasks: []
      };
    },
    async fetchProjectReleaseIssues() {
      return [await this.fetchJiraIssue('PAY-104')];
    },
    async fetchConfluencePage() {
      return {
        id: '101',
        title: 'PRD-214',
        body: '- Enforce p95 <= 250ms on /api/v2/charge',
        updatedAt: '2026-12-02T12:00:00Z'
      };
    },
    async postJiraComment(issueKey) {
      return { id: `comment-${issueKey}` };
    },
    async saveGateSnapshot(projectKey, snapshot) {
      const storageKey = `snapshot:${projectKey}:1`;
      kvStore.set(storageKey, snapshot);
      kvStore.set(`latest:${projectKey}`, snapshot);
      return { storageKey, snapshot };
    },
    async getLatestSnapshot(projectKey) {
      return kvStore.get(`latest:${projectKey}`) || null;
    },
    async registerTrackedProject(projectKey, releaseName) {
      const list = [{ projectKey, releaseName }];
      kvStore.set('tracked', list);
      return list;
    },
    async getTrackedProjects() {
      return kvStore.get('tracked') || [];
    }
  };

  const service = createAuditService(fakeClient);
  const actions = createRovoActions(service);

  const badRes = await actions.auditIssueDrift({ issueKey: 'invalid!' });
  assert.equal(badRes.ok, false);

  const driftRes = await actions.auditIssueDrift({ issueKey: 'PAY-104' });
  assert.equal(driftRes.ok, true);
  assert.equal(driftRes.action, 'audit-issue-drift');
  assert.ok(driftRes.findings.some((f) => f.code === 'NUMERIC_MISMATCH'));

  const graphRes = await actions.analyzeReleaseGraph({ projectKey: 'PAY' });
  assert.equal(graphRes.ok, true);
  assert.equal(graphRes.projectKey, 'PAY');

  const checklistRes = await actions.generateReleaseChecklist({
    projectKey: 'PAY',
    targetIssueKey: 'PAY-104'
  });
  assert.equal(checklistRes.ok, true);
  assert.equal(checklistRes.postedToJira.commentId, 'comment-PAY-104');

  const snapRes = await actions.snapshotReleaseGate({ projectKey: 'PAY' });
  assert.equal(snapRes.ok, true);
  assert.equal(snapRes.storageKey, 'snapshot:PAY:1');
});

test('11. Hourly Scheduled Trigger sweeps tracked projects via asApp() and flags cycle alerts', async () => {
  const savedSnapshots = [];
  const stubService = {
    async getTrackedProjects() {
      return [{ projectKey: 'PAY', releaseName: 'PAY v2.14' }];
    },
    async auditProjectRelease({ projectKey, releaseName }, mode) {
      assert.equal(mode, 'app');
      return {
        analysis: {
          projectKey,
          releaseName,
          evaluatedAt: '2026-12-03T14:00:00Z',
          verdict: 'NO_GO',
          riskScore: 82,
          metrics: {},
          pillars: [],
          dependencyGraph: { cycles: [['PAY-1', 'PAY-2', 'PAY-1']] }
        },
        brief: { riskDelta: 14 }
      };
    },
    async saveSnapshot(payload) {
      savedSnapshots.push(payload);
      return { storageKey: 'snapshot:PAY:auto' };
    }
  };

  const sweep = createScheduledSweep(stubService);
  const result = await sweep();
  assert.equal(result.sweptProjects, 1);
  assert.equal(savedSnapshots.length, 1);
  assert.equal(result.alerts.length, 1);
  assert.equal(result.alerts[0].activeCycles, 1);
});

test('12. Official Atlassian @forge/manifest schema validates manifest.yml with zero errors', async () => {
  const prevCwd = process.cwd();
  process.chdir(rootDir);
  try {
    const res = await validate(false, path.join(rootDir, 'manifest.yml'));
    assert.equal(
      res.success,
      true,
      `Expected valid Forge manifest, got errors: ${JSON.stringify(res.errors || [])}`
    );
    assert.equal((res.errors || []).length, 0);
  } finally {
    process.chdir(prevCwd);
  }
});
