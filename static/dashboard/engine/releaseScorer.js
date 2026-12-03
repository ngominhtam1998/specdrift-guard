/**
 * Release Readiness Risk Scorer (0-100), Scope Creep Velocity Analyzer,
 * Release Readiness & Rollback Checklist Generator, and Pre-Mortem / Gate Delta Brief.
 */

import { buildJiraAdfFromChecklist, buildConfluenceStorageFromChecklist } from './adf.js';
import { analyzeIssueDrift } from './driftDetector.js';
import { analyzeDependencyGraph } from './dependencyGraph.js';

function isDone(issue) {
  const cat = String(issue.statusCategory || '').toLowerCase();
  const st = String(issue.status || '').toLowerCase();
  return cat === 'done' || st === 'done' || st === 'closed' || st === 'resolved';
}

function pillarStatus(score, max) {
  const ratio = max > 0 ? score / max : 0;
  if (ratio >= 0.65) return 'CRITICAL';
  if (ratio >= 0.35) return 'WARNING';
  return 'HEALTHY';
}

/**
 * Evaluates full sprint / release readiness across Jira issues & linked Confluence specs.
 *
 * @param {object} releaseContext
 * @param {string} releaseContext.projectKey
 * @param {string} releaseContext.releaseName
 * @param {string} releaseContext.sprintStartDate - ISO timestamp
 * @param {Array<object>} releaseContext.issues
 * @param {Record<string, object>} [releaseContext.specsById]
 * @param {object} [options]
 */
export function evaluateReleaseReadiness(releaseContext, options = {}) {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const staleDays = options.staleDays ?? 3;
  const staleSpecHours = options.staleSpecHours ?? 12;

  const issues = Array.isArray(releaseContext.issues) ? releaseContext.issues : [];
  const specsById = releaseContext.specsById || {};

  // 1. Per-issue Spec Drift Analysis
  const issueAudits = issues.map((issue) => {
    const specDoc = issue.specId ? specsById[issue.specId] || null : issue.specDoc || null;
    return analyzeIssueDrift(issue, specDoc, { staleSpecHours, nowIso });
  });

  // 2. Blocker & Critical-Path Dependency Graph Analysis
  const dependencyGraph = analyzeDependencyGraph(issues, { nowIso, staleDays });

  // 3. Scope Creep Analysis (issues added after sprintStartDate)
  const sprintStartMs = Date.parse(releaseContext.sprintStartDate || '');
  let baselinePoints = 0;
  let addedPoints = 0;
  const scopeCreepIssues = [];

  for (const issue of issues) {
    const pts = Number(issue.storyPoints || 0);
    const addedTs = Date.parse(issue.addedToSprintAt || issue.createdAt || '');
    const addedAfterStart =
      !Number.isNaN(sprintStartMs) && !Number.isNaN(addedTs) && addedTs > sprintStartMs;

    if (addedAfterStart) {
      addedPoints += pts;
      scopeCreepIssues.push({
        key: issue.key,
        summary: issue.summary,
        storyPoints: pts,
        addedAt: issue.addedToSprintAt || issue.createdAt,
        status: issue.status
      });
    } else {
      baselinePoints += pts;
    }
  }

  const totalPoints = baselinePoints + addedPoints;
  const scopeCreepPct =
    baselinePoints > 0
      ? Math.round((addedPoints / baselinePoints) * 100)
      : scopeCreepIssues.length > 0
        ? 100
        : 0;

  // 4. Compute 5 Auditable Risk Pillars (Total 0 - 100)
  // Pillar A: Spec Drift Risk (0 - 25)
  const avgDrift =
    issueAudits.length > 0
      ? issueAudits.reduce((sum, a) => sum + a.driftScore, 0) / issueAudits.length
      : 0;
  const criticalDriftCount = issueAudits.reduce(
    (sum, a) => sum + a.findings.filter((f) => f.severity === 'CRITICAL').length,
    0
  );
  const specDriftScore = Math.min(
    25,
    Math.round(avgDrift * 0.35 + criticalDriftCount * 5)
  );

  // Pillar B: Blocker & Cycle Graph Risk (0 - 25)
  const blockerGraphScore = dependencyGraph.graphRiskScore;

  // Pillar C: Scope Creep Velocity (0 - 20)
  let scopeCreepScore = 0;
  if (scopeCreepPct >= 30) scopeCreepScore = 18;
  else if (scopeCreepPct >= 20) scopeCreepScore = 13;
  else if (scopeCreepPct >= 10) scopeCreepScore = 8;
  else if (scopeCreepIssues.length > 0) scopeCreepScore = 4;
  if (scopeCreepIssues.some((i) => !isDone(i))) {
    scopeCreepScore = Math.min(20, scopeCreepScore + 2);
  }

  // Pillar D: Verification & AC Completion Gap (0 - 20)
  const totalCheckboxes = issueAudits.reduce((s, a) => s + a.acStats.explicitCheckboxes, 0);
  const uncheckedCheckboxes = issueAudits.reduce((s, a) => s + a.acStats.unchecked, 0);
  const openIssues = issues.filter((i) => !isDone(i));
  const missingRollbackCount = issues.filter(
    (i) =>
      String(i.priority || '').toLowerCase() === 'highest' &&
      !/rollback|feature flag|canary|revert/i.test(
        `${i.description || ''} ${i.acceptanceCriteria || ''}`
      )
  ).length;

  let verificationGapScore = 0;
  if (totalCheckboxes > 0) {
    verificationGapScore += Math.round((uncheckedCheckboxes / totalCheckboxes) * 14);
  }
  verificationGapScore += Math.min(6, missingRollbackCount * 3);
  verificationGapScore = Math.min(20, verificationGapScore);

  // Pillar E: Staleness & Ownership Risk (0 - 10)
  const unassignedOpen = openIssues.filter((i) => !i.assignee);
  const staleOpen = openIssues.filter((i) => {
    const ms = Date.parse(nowIso) - Date.parse(i.updatedAt || '');
    return !Number.isNaN(ms) && ms / (1000 * 60 * 60 * 24) >= staleDays;
  });
  const ownershipStalenessScore = Math.min(
    10,
    unassignedOpen.length * 3 + staleOpen.length * 2
  );

  const riskScore = Math.min(
    100,
    specDriftScore +
      blockerGraphScore +
      scopeCreepScore +
      verificationGapScore +
      ownershipStalenessScore
  );

  // Hard guard: active circular blocker deadlock or >= 60 risk forces NO_GO
  let verdict = 'GO';
  if (riskScore >= 60 || dependencyGraph.cycles.length > 0) {
    verdict = 'NO_GO';
  } else if (riskScore >= 30 || criticalDriftCount > 0) {
    verdict = 'CONDITIONAL_GO';
  }

  const pillars = [
    {
      id: 'specDrift',
      label: 'Spec & AC Drift',
      score: specDriftScore,
      max: 25,
      status: pillarStatus(specDriftScore, 25)
    },
    {
      id: 'blockerGraph',
      label: 'Blocker Chains & Cycles',
      score: blockerGraphScore,
      max: 25,
      status: pillarStatus(blockerGraphScore, 25)
    },
    {
      id: 'scopeCreep',
      label: 'Scope Creep Velocity',
      score: scopeCreepScore,
      max: 20,
      status: pillarStatus(scopeCreepScore, 20)
    },
    {
      id: 'verificationGap',
      label: 'Verification & Rollback Gap',
      score: verificationGapScore,
      max: 20,
      status: pillarStatus(verificationGapScore, 20)
    },
    {
      id: 'ownershipStaleness',
      label: 'Ownership & Staleness',
      score: ownershipStalenessScore,
      max: 10,
      status: pillarStatus(ownershipStalenessScore, 10)
    }
  ];

  const allFindings = issueAudits.flatMap((a) => a.findings);

  return {
    projectKey: releaseContext.projectKey,
    releaseName: releaseContext.releaseName,
    sprintStartDate: releaseContext.sprintStartDate || null,
    evaluatedAt: nowIso,
    riskScore,
    verdict,
    pillars,
    metrics: {
      totalIssues: issues.length,
      openIssues: openIssues.length,
      doneIssues: issues.length - openIssues.length,
      totalFindings: allFindings.length,
      criticalFindings: allFindings.filter((f) => f.severity === 'CRITICAL').length,
      activeCycles: dependencyGraph.cycles.length,
      maxChainDepth: dependencyGraph.maxChainDepth,
      staleBlockers: dependencyGraph.staleBlockers.length,
      scopeCreepPct,
      addedPoints,
      baselinePoints,
      totalPoints,
      acCompletionRate:
        totalCheckboxes > 0
          ? Math.round(((totalCheckboxes - uncheckedCheckboxes) / totalCheckboxes) * 100)
          : 100
    },
    scopeCreepIssues,
    issueAudits,
    dependencyGraph
  };
}

/**
 * Generates an actionable, issue-specific Release Readiness & Rollback Checklist
 * in structured JSON, Markdown, Jira ADF, and Confluence Storage XHTML.
 */
export function generateReleaseChecklist(analysis) {
  const preFlightItems = [];
  const blockerItems = [];
  const rollbackItems = [];

  // 1. Spec Drift Remediation
  for (const audit of analysis.issueAudits) {
    for (const f of audit.findings) {
      if (f.code === 'NUMERIC_MISMATCH' || f.code === 'MISSING_AC' || f.code === 'UNCHECKED_CRITICAL') {
        preFlightItems.push({
          severity: f.severity,
          issueKey: audit.issueKey,
          done: false,
          text: `${audit.issueKey}: ${f.title} — ${f.remediation}`
        });
      }
    }
  }

  if (preFlightItems.length === 0) {
    preFlightItems.push({
      severity: 'LOW',
      issueKey: analysis.projectKey,
      done: true,
      text: `All linked Confluence specs and Jira Acceptance Criteria are synchronized with zero critical drift.`
    });
  }

  // 2. Blocker & Cycle Resolution
  for (const cycle of analysis.dependencyGraph.cycles) {
    blockerItems.push({
      severity: 'CRITICAL',
      issueKey: cycle[0],
      done: false,
      text: `Break circular blocker deadlock: ${cycle.join(' → ')} before release cut.`
    });
  }
  for (const sb of analysis.dependencyGraph.staleBlockers) {
    blockerItems.push({
      severity: 'HIGH',
      issueKey: sb.key,
      done: false,
      text: `Escalate stale blocker ${sb.key} (${sb.daysStale}d stale, owner: ${sb.assignee}) blocking ${sb.blocks.join(', ')}.`
    });
  }
  for (const ext of analysis.dependencyGraph.externalBlockers) {
    blockerItems.push({
      severity: 'HIGH',
      issueKey: ext.blocksKey,
      done: false,
      text: `Track external dependency ${ext.blockerKey} blocking ${ext.blocksKey}.`
    });
  }
  if (analysis.scopeCreepIssues.length > 0) {
    blockerItems.push({
      severity: 'MEDIUM',
      issueKey: analysis.scopeCreepIssues[0].key,
      done: false,
      text: `Confirm QA sign-off for +${analysis.metrics.scopeCreepPct}% mid-sprint scope additions (${analysis.scopeCreepIssues.map((i) => i.key).join(', ')}).`
    });
  }
  if (blockerItems.length === 0) {
    blockerItems.push({
      severity: 'LOW',
      issueKey: analysis.projectKey,
      done: true,
      text: `No circular dependencies or stale blocker chains detected across ${analysis.metrics.totalIssues} release issues.`
    });
  }

  // 3. Rollback & Canary Safety Gate
  rollbackItems.push(
    {
      severity: 'HIGH',
      issueKey: analysis.projectKey,
      done: false,
      text: `Verify feature flags & instant rollback switch for ${analysis.releaseName} prior to 10% canary traffic shift.`
    },
    {
      severity: 'HIGH',
      issueKey: analysis.projectKey,
      done: false,
      text: `Snapshot database schema migrations & verify backward-compatible downgrade script.`
    },
    {
      severity: 'MEDIUM',
      issueKey: analysis.projectKey,
      done: false,
      text: `Confirm on-call release captain, SLO alert thresholds, and 15-minute post-deploy burn-rate check.`
    }
  );

  const sections = [
    { id: 'spec-drift', title: '1. Spec Alignment & Acceptance Criteria Verification', items: preFlightItems },
    { id: 'blockers', title: '2. Dependency Cycles, Blockers & Scope Creep Sign-Off', items: blockerItems },
    { id: 'rollback', title: '3. Canary Deploy & Instant Rollback Readiness', items: rollbackItems }
  ];

  const executiveSummary =
    analysis.verdict === 'GO'
      ? `Release ${analysis.releaseName} passes SpecDrift Guard with low risk (${analysis.riskScore}/100). Ready for controlled rollout.`
      : analysis.verdict === 'CONDITIONAL_GO'
        ? `Release ${analysis.releaseName} carries moderate risk (${analysis.riskScore}/100) with ${analysis.metrics.totalFindings} finding(s). Resolve highlighted items prior to production cut.`
        : `Release ${analysis.releaseName} is BLOCKED (${analysis.riskScore}/100): ${analysis.metrics.activeCycles} blocker cycle(s) and ${analysis.metrics.criticalFindings} critical spec mismatch(es) require immediate resolution.`;

  const base = {
    projectKey: analysis.projectKey,
    releaseName: analysis.releaseName,
    verdict: analysis.verdict,
    riskScore: analysis.riskScore,
    generatedAt: analysis.evaluatedAt,
    executiveSummary,
    pillars: analysis.pillars,
    sections
  };

  const mdLines = [
    `# SpecDrift Guard — Release Readiness Checklist (${analysis.releaseName})`,
    ``,
    `- **Verdict:** \`${analysis.verdict}\``,
    `- **Release Risk Score:** \`${analysis.riskScore}/100\``,
    `- **Active Blocker Cycles:** \`${analysis.metrics.activeCycles}\``,
    `- **Scope Creep Velocity:** \`+${analysis.metrics.scopeCreepPct}%\``,
    `- **Evaluated At:** ${analysis.evaluatedAt}`,
    ``,
    `> ${executiveSummary}`,
    ``
  ];

  for (const sec of sections) {
    mdLines.push(`## ${sec.title}`);
    for (const item of sec.items) {
      mdLines.push(`- [${item.done ? 'x' : ' '}] **[${item.severity}]** ${item.text}`);
    }
    mdLines.push('');
  }

  return {
    ...base,
    markdown: mdLines.join('\n'),
    jiraAdf: buildJiraAdfFromChecklist(base),
    confluenceStorage: buildConfluenceStorageFromChecklist(base)
  };
}

/**
 * Produces a concise Pre-Mortem & Snapshot Delta brief comparing current release evaluation
 * against the most recent @forge/kvs snapshot.
 */
export function generatePostmortemBrief(currentAnalysis, previousSnapshot = null) {
  const riskDelta = previousSnapshot
    ? currentAnalysis.riskScore - previousSnapshot.riskScore
    : 0;

  const trend =
    !previousSnapshot
      ? 'BASELINE'
      : riskDelta < 0
        ? 'IMPROVING'
        : riskDelta > 0
          ? 'DEGRADING'
          : 'STABLE';

  const topActions = [];
  if (currentAnalysis.dependencyGraph.cycles.length > 0) {
    topActions.push(
      `Unblock circular dependency ${currentAnalysis.dependencyGraph.cycles[0].join(' → ')} (eliminates instant NO_GO lock).`
    );
  }
  const firstCritical = currentAnalysis.issueAudits
    .flatMap((a) => a.findings)
    .find((f) => f.severity === 'CRITICAL');
  if (firstCritical) {
    topActions.push(
      `Reconcile ${firstCritical.issueKey} critical drift: ${firstCritical.title}.`
    );
  }
  if (currentAnalysis.dependencyGraph.staleBlockers.length > 0) {
    const sb = currentAnalysis.dependencyGraph.staleBlockers[0];
    topActions.push(`Escalate ${sb.key} (${sb.daysStale}d stale, blocking ${sb.blocks.join(', ')}).`);
  }
  if (topActions.length === 0) {
    topActions.push(`Proceed with staged canary deployment and monitor SLO error budget.`);
  }

  return {
    projectKey: currentAnalysis.projectKey,
    releaseName: currentAnalysis.releaseName,
    evaluatedAt: currentAnalysis.evaluatedAt,
    verdict: currentAnalysis.verdict,
    riskScore: currentAnalysis.riskScore,
    previousRiskScore: previousSnapshot?.riskScore ?? null,
    riskDelta,
    trend,
    topActions
  };
}
