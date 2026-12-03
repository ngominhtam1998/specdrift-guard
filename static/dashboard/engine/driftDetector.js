/**
 * Deterministic Acceptance Criteria & Confluence Spec Drift Detector.
 * Detects missing requirements, numeric/SLA threshold mismatches, unchecked criteria
 * on review/release-ready issues, stale spec sync windows, and undocumented orphan scope.
 */

import {
  extractTextFromAdf,
  extractTextFromConfluenceStorage,
  extractRequirementClauses
} from './adf.js';

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'when', 'then', 'given',
  'must', 'shall', 'should', 'will', 'have', 'has', 'are', 'was', 'were', 'been', 'being',
  'all', 'any', 'can', 'not', 'but', 'use', 'using', 'via', 'per', 'only', 'also', 'each',
  'ensure', 'verify', 'support', 'handle', 'system', 'user', 'users', 'issue', 'page'
]);

const REVIEW_OR_RELEASE_STATUSES = [
  'in review',
  'code review',
  'qa',
  'ready for qa',
  'ready for release',
  'staging',
  'done',
  'closed',
  'resolved'
];

export function tokenizeClause(text = '') {
  return String(text)
    .toLowerCase()
    .replace(/[^a-z0-9/_.-]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w));
}

/**
 * Extracts normalized numeric constraints (latency, SLA %, retry counts, sizes, HTTP codes, currency).
 */
export function extractNumericConstraints(text = '') {
  const results = [];
  const regex =
    /(<=|>=|<|>|under|below|at most|max(?:imum)?|at least|min(?:imum)?)?\s*(\$)?(\d+(?:\.\d+)?)\s*(ms|s|sec|seconds?|m|min|minutes?|h|hr|hours?|days?|%|req\/s|rps|rpm|mb|kb|gb|retries|attempts|concurrent)?\b/gi;

  let match;
  while ((match = regex.exec(text)) !== null) {
    const raw = match[0].trim();
    const comparator = normalizeComparator(match[1]);
    const currency = match[2] || '';
    const value = Number.parseFloat(match[3]);
    let unit = (match[4] || '').toLowerCase();

    if (!currency && !unit && !comparator) {
      // Skip bare numbers unless preceded by HTTP/status/p95/p99/version-like keywords
      const prefix = text.slice(Math.max(0, match.index - 12), match.index).toLowerCase();
      if (!/(http|status|code|limit|quota|cap|timeout|retry|retries|p9[59])\s*$/.test(prefix)) {
        continue;
      }
      if (/http|status|code/.test(prefix)) unit = 'http_code';
    }

    if (currency) unit = 'usd';
    if (unit === 'sec' || unit === 'second' || unit === 'seconds') unit = 's';
    if (unit === 'min' || unit === 'minute' || unit === 'minutes') unit = 'm';
    if (unit === 'hr' || unit === 'hour' || unit === 'hours') unit = 'h';
    if (unit === 'day' || unit === 'days') unit = 'd';
    if (unit === 'attempts') unit = 'retries';
    if (unit === 'req/s') unit = 'rps';

    // Convert seconds to ms for apples-to-apples latency comparison
    let normalizedValue = value;
    let normalizedUnit = unit || 'count';
    if (normalizedUnit === 's') {
      normalizedValue = value * 1000;
      normalizedUnit = 'ms';
    }

    results.push({
      raw,
      comparator,
      value,
      unit: unit || 'count',
      normalizedValue,
      normalizedUnit
    });
  }

  return results;
}

function normalizeComparator(raw) {
  if (!raw) return '';
  const c = raw.toLowerCase().trim();
  if (c === '<=' || c === 'at most' || c === 'max' || c === 'maximum') return '<=';
  if (c === '<' || c === 'under' || c === 'below') return '<';
  if (c === '>=' || c === 'at least' || c === 'min' || c === 'minimum') return '>=';
  if (c === '>') return '>';
  return c;
}

/**
 * Extracts API routes & contract identifiers such as `/api/v2/payments` or `POST /webhooks/stripe`.
 */
export function extractEndpoints(text = '') {
  const matches = String(text).match(/(?:(?:GET|POST|PUT|PATCH|DELETE)\s+)?\/[a-zA-Z0-9._:/{}-]{2,}/g) || [];
  return [...new Set(matches.map((m) => m.trim().toLowerCase()))];
}

function clauseSimilarity(aTokens, bTokens, aEndpoints, bEndpoints) {
  const setA = new Set(aTokens);
  const setB = new Set(bTokens);
  if (setA.size === 0 || setB.size === 0) return 0;

  let intersection = 0;
  for (const t of setA) {
    if (setB.has(t)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  let score = intersection / union;

  // Boost when exact API endpoints match
  if (aEndpoints.length > 0 && bEndpoints.length > 0) {
    const epOverlap = aEndpoints.some((ep) => bEndpoints.includes(ep));
    if (epOverlap) score = Math.min(1, score + 0.35);
  }

  return score;
}

function isReviewOrReleaseStatus(status = '') {
  const s = String(status).toLowerCase().trim();
  return REVIEW_OR_RELEASE_STATUSES.some((target) => s === target || s.includes(target));
}

function hoursBetween(laterIso, earlierIso) {
  const a = Date.parse(laterIso);
  const b = Date.parse(earlierIso);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return (a - b) / (1000 * 60 * 60);
}

/**
 * Audits a single Jira issue against its Acceptance Criteria, Sub-tasks, and linked Confluence Spec.
 *
 * @param {object} issue - Normalized Jira issue object
 * @param {object|null} specDoc - Linked Confluence spec { id, title, body, updatedAt, url }
 * @param {object} [options]
 * @returns {object} Detailed deterministic drift audit report
 */
export function analyzeIssueDrift(issue, specDoc = null, options = {}) {
  const staleSpecHours = options.staleSpecHours ?? 12;
  const nowIso = options.nowIso ?? new Date().toISOString();

  const issueText =
    typeof issue.description === 'string'
      ? issue.description
      : extractTextFromAdf(issue.description);

  const acRaw = issue.acceptanceCriteria
    ? `${issue.acceptanceCriteria}\n${issueText}`
    : issueText;

  const jiraClauses = extractRequirementClauses(acRaw).map((c) => ({
    ...c,
    tokens: tokenizeClause(c.text),
    numbers: extractNumericConstraints(c.text),
    endpoints: extractEndpoints(c.text)
  }));

  const subtasks = Array.isArray(issue.subtasks) ? issue.subtasks : [];
  const doneSubtasks = subtasks.filter(
    (st) => String(st.statusCategory || st.status).toLowerCase() === 'done'
  ).length;

  const specText = specDoc
    ? specDoc.format === 'storage' || /<[a-z]+[^>]*>/i.test(specDoc.body || '')
      ? extractTextFromConfluenceStorage(specDoc.body)
      : String(specDoc.body || '')
    : '';

  const specClauses = specDoc
    ? extractRequirementClauses(specText).map((c, idx) => ({
        ...c,
        id: `SPEC-${idx + 1}`,
        tokens: tokenizeClause(c.text),
        numbers: extractNumericConstraints(c.text),
        endpoints: extractEndpoints(c.text)
      }))
    : [];

  const findings = [];
  const matchedPairs = [];
  const matchedJiraIndices = new Set();

  // 1. Compare Confluence Spec Clauses against Jira Acceptance Criteria
  for (const specClause of specClauses) {
    let bestIdx = -1;
    let bestSim = 0;

    jiraClauses.forEach((jc, idx) => {
      const sim = clauseSimilarity(specClause.tokens, jc.tokens, specClause.endpoints, jc.endpoints);
      if (sim > bestSim) {
        bestSim = sim;
        bestIdx = idx;
      }
    });

    if (bestIdx >= 0 && bestSim >= 0.28) {
      matchedJiraIndices.add(bestIdx);
      const jc = jiraClauses[bestIdx];
      matchedPairs.push({
        specClause: specClause.text,
        jiraClause: jc.text,
        similarity: Number(bestSim.toFixed(2)),
        jiraChecked: jc.checked
      });

      // Check for numeric/SLA threshold divergence between matched clauses
      for (const sn of specClause.numbers) {
        const counterpart = jc.numbers.find((jn) => jn.normalizedUnit === sn.normalizedUnit);
        if (counterpart && counterpart.normalizedValue !== sn.normalizedValue) {
          findings.push({
            code: 'NUMERIC_MISMATCH',
            severity: 'CRITICAL',
            penalty: 24,
            issueKey: issue.key,
            title: `SLA / threshold mismatch (${sn.raw} vs ${counterpart.raw})`,
            specClause: specClause.text,
            jiraClause: jc.text,
            remediation: `Align Jira Acceptance Criteria to Confluence Spec value "${sn.raw}" or update the approved PRD.`
          });
        }
      }
    } else {
      findings.push({
        code: 'MISSING_AC',
        severity: 'HIGH',
        penalty: 18,
        issueKey: issue.key,
        title: `Spec requirement missing from Jira Acceptance Criteria`,
        specClause: specClause.text,
        jiraClause: null,
        remediation: `Add an explicit Acceptance Criterion in ${issue.key} covering: "${specClause.text}"`
      });
    }
  }

  // 2. Detect Orphan Scope in Jira AC introducing endpoints/capabilities not in linked Spec
  if (specDoc && specClauses.length > 0) {
    const allSpecEndpoints = new Set(specClauses.flatMap((c) => c.endpoints));
    jiraClauses.forEach((jc, idx) => {
      if (matchedJiraIndices.has(idx)) return;
      const newEndpoints = jc.endpoints.filter((ep) => !allSpecEndpoints.has(ep));
      if (newEndpoints.length > 0 || jc.tokens.length >= 4) {
        findings.push({
          code: 'ORPHAN_SCOPE',
          severity: newEndpoints.length > 0 ? 'HIGH' : 'MEDIUM',
          penalty: newEndpoints.length > 0 ? 14 : 8,
          issueKey: issue.key,
          title:
            newEndpoints.length > 0
              ? `Undocumented endpoint in Jira (${newEndpoints.join(', ')})`
              : `Jira AC scope absent from Confluence Spec`,
          specClause: null,
          jiraClause: jc.text,
          remediation: `Confirm whether "${jc.text}" is approved scope and backfill Confluence spec "${specDoc.title}".`
        });
      }
    });
  }

  // 3. Check Unchecked Acceptance Criteria & Sub-tasks on Review/Release-Ready/Done issues
  const explicitBoxes = jiraClauses.filter((c) => c.explicitCheckbox);
  const checkedCount = explicitBoxes.filter((c) => c.checked).length;
  const uncheckedCount = explicitBoxes.length - checkedCount;
  const inLateStage = isReviewOrReleaseStatus(issue.status);

  if (inLateStage && uncheckedCount > 0) {
    findings.push({
      code: 'UNCHECKED_CRITICAL',
      severity: 'HIGH',
      penalty: Math.min(24, uncheckedCount * 10),
      issueKey: issue.key,
      title: `${uncheckedCount} of ${explicitBoxes.length} acceptance criteria still unchecked in "${issue.status}"`,
      specClause: null,
      jiraClause: explicitBoxes
        .filter((c) => !c.checked)
        .map((c) => c.text)
        .join(' | '),
      remediation: `Complete verification evidence for all unchecked criteria before promoting ${issue.key} to release.`
    });
  }

  if (inLateStage && subtasks.length > 0 && doneSubtasks < subtasks.length) {
    const remaining = subtasks.length - doneSubtasks;
    findings.push({
      code: 'INCOMPLETE_SUBTASKS',
      severity: 'MEDIUM',
      penalty: Math.min(16, remaining * 8),
      issueKey: issue.key,
      title: `${remaining} incomplete sub-task(s) while parent is "${issue.status}"`,
      specClause: null,
      jiraClause: subtasks
        .filter((st) => String(st.statusCategory || st.status).toLowerCase() !== 'done')
        .map((st) => `${st.key}: ${st.summary}`)
        .join(' | '),
      remediation: `Close or descope open sub-tasks under ${issue.key} before release cut.`
    });
  }

  // 4. Stale Spec Sync check (Confluence updated AFTER Jira issue was last updated)
  if (specDoc?.updatedAt && issue.updatedAt) {
    const lagHours = hoursBetween(specDoc.updatedAt, issue.updatedAt);
    if (lagHours >= staleSpecHours) {
      findings.push({
        code: 'STALE_SPEC_SYNC',
        severity: lagHours >= 48 ? 'HIGH' : 'MEDIUM',
        penalty: lagHours >= 48 ? 14 : 8,
        issueKey: issue.key,
        title: `Confluence spec updated ${Math.round(lagHours)}h after Jira issue`,
        specClause: `${specDoc.title} updated ${specDoc.updatedAt}`,
        jiraClause: `${issue.key} last updated ${issue.updatedAt}`,
        remediation: `Re-review "${specDoc.title}" changes and update ${issue.key} ACs to clear spec drift.`
      });
    }
  }

  // 5. Missing Spec Link on High/Highest priority issues
  const priorityLower = String(issue.priority || '').toLowerCase();
  if (!specDoc && (priorityLower === 'highest' || priorityLower === 'high' || priorityLower === 'critical')) {
    findings.push({
      code: 'MISSING_SPEC_LINK',
      severity: 'MEDIUM',
      penalty: 12,
      issueKey: issue.key,
      title: `High-priority release ticket has no linked Confluence specification`,
      specClause: null,
      jiraClause: issue.summary,
      remediation: `Link an approved Confluence PRD or Technical Design Doc to ${issue.key}.`
    });
  }

  // 6. Missing Acceptance Criteria entirely
  if (jiraClauses.length === 0) {
    findings.push({
      code: 'NO_ACCEPTANCE_CRITERIA',
      severity: 'HIGH',
      penalty: 20,
      issueKey: issue.key,
      title: `Zero structured Acceptance Criteria found in ${issue.key}`,
      specClause: null,
      jiraClause: null,
      remediation: `Define testable checklist items (- [ ] ...) in ${issue.key} description before coding or release.`
    });
  }

  const rawScore = findings.reduce((sum, f) => sum + f.penalty, 0);
  const driftScore = Math.min(100, rawScore);
  const severity =
    driftScore >= 60 ? 'CRITICAL' : driftScore >= 35 ? 'HIGH' : driftScore >= 15 ? 'MEDIUM' : 'LOW';

  const totalCheckable = explicitBoxes.length > 0 ? explicitBoxes.length : jiraClauses.length;
  const completionRate =
    explicitBoxes.length > 0
      ? Math.round((checkedCount / explicitBoxes.length) * 100)
      : isReviewOrReleaseStatus(issue.status) && jiraClauses.length > 0
        ? 100
        : 0;

  return {
    issueKey: issue.key,
    summary: issue.summary,
    status: issue.status,
    priority: issue.priority || 'Medium',
    specLinked: Boolean(specDoc),
    specTitle: specDoc?.title || null,
    specUrl: specDoc?.url || null,
    driftScore,
    severity,
    evaluatedAt: nowIso,
    acStats: {
      totalClauses: jiraClauses.length,
      explicitCheckboxes: explicitBoxes.length,
      checked: checkedCount,
      unchecked: uncheckedCount,
      totalCheckable,
      completionRate
    },
    subtaskStats: {
      total: subtasks.length,
      done: doneSubtasks
    },
    specClauseCount: specClauses.length,
    matchedPairs,
    findings
  };
}
