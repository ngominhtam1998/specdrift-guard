/**
 * Dependency & Blocker Critical-Path + Cycle Analyzer.
 * Builds a directed graph of Jira `Blocks` / `Is Blocked By` links, detects circular
 * blocker deadlocks via 3-color DFS, computes critical path depth, and flags stale/unassigned bottlenecks.
 */

function isDoneStatus(issue) {
  const cat = String(issue?.statusCategory || '').toLowerCase();
  const status = String(issue?.status || '').toLowerCase();
  return cat === 'done' || status === 'done' || status === 'closed' || status === 'resolved';
}

function daysBetween(nowIso, pastIso) {
  const a = Date.parse(nowIso);
  const b = Date.parse(pastIso);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.max(0, (a - b) / (1000 * 60 * 60 * 24));
}

function canonicalizeCycle(cycleNodes) {
  // cycleNodes is [A, B, C] (without trailing A)
  if (cycleNodes.length === 0) return '';
  let minIdx = 0;
  for (let i = 1; i < cycleNodes.length; i++) {
    if (cycleNodes[i] < cycleNodes[minIdx]) minIdx = i;
  }
  const rotated = [...cycleNodes.slice(minIdx), ...cycleNodes.slice(0, minIdx)];
  return rotated.join(' -> ');
}

/**
 * Analyzes Jira blocker relationships across a release / sprint issue set.
 *
 * @param {Array<object>} issues
 * @param {object} [options]
 */
export function analyzeDependencyGraph(issues = [], options = {}) {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const staleDays = options.staleDays ?? 3;

  const issueMap = new Map();
  for (const issue of issues) {
    issueMap.set(issue.key, issue);
  }

  // Directed edges: blocker -> blocked
  const adj = new Map();
  const reverseAdj = new Map();
  const edgeSet = new Set();
  const edges = [];
  const externalBlockers = [];

  function ensureNode(key) {
    if (!adj.has(key)) adj.set(key, []);
    if (!reverseAdj.has(key)) reverseAdj.set(key, []);
  }

  for (const issue of issues) {
    ensureNode(issue.key);
  }

  for (const issue of issues) {
    const links = Array.isArray(issue.links) ? issue.links : [];
    for (const link of links) {
      const type = String(link.type || '').toLowerCase().trim();
      const target = link.targetKey;
      if (!target || target === issue.key) continue;

      let from = null;
      let to = null;
      if (type === 'blocks' || type === 'outward:blocks') {
        from = issue.key;
        to = target;
      } else if (type === 'is blocked by' || type === 'inward:is blocked by' || type === 'blocked by') {
        from = target;
        to = issue.key;
      } else {
        continue;
      }

      ensureNode(from);
      ensureNode(to);
      const edgeId = `${from}->${to}`;
      if (!edgeSet.has(edgeId)) {
        edgeSet.add(edgeId);
        adj.get(from).push(to);
        reverseAdj.get(to).push(from);

        const fromIssue = issueMap.get(from);
        const toIssue = issueMap.get(to);
        const active = !isDoneStatus(fromIssue) && !isDoneStatus(toIssue);

        edges.push({
          from,
          to,
          type: 'blocks',
          active,
          external: !fromIssue || !toIssue
        });

        if (!fromIssue && toIssue && !isDoneStatus(toIssue)) {
          externalBlockers.push({
            blockerKey: from,
            blocksKey: to,
            reason: `External blocker ${from} is not tracked inside this release scope`
          });
        }
      }
    }
  }

  // Deterministic ordering
  const sortedKeys = [...adj.keys()].sort();
  for (const k of sortedKeys) {
    adj.get(k).sort();
    reverseAdj.get(k).sort();
  }

  // 1. Detect circular blocker deadlocks using DFS on active (non-Done) edges
  const activeAdj = new Map();
  for (const k of sortedKeys) activeAdj.set(k, []);
  for (const e of edges) {
    if (e.active) activeAdj.get(e.from).push(e.to);
  }

  const color = new Map(); // 0=white, 1=gray, 2=black
  const stack = [];
  const seenCycles = new Map();

  function dfsCycles(node) {
    color.set(node, 1);
    stack.push(node);

    for (const next of activeAdj.get(node) || []) {
      const nextColor = color.get(next) || 0;
      if (nextColor === 1) {
        const idx = stack.indexOf(next);
        if (idx !== -1) {
          const cycleSlice = stack.slice(idx);
          const canon = canonicalizeCycle(cycleSlice);
          if (!seenCycles.has(canon)) {
            seenCycles.set(canon, [...cycleSlice, cycleSlice[0]]);
          }
        }
      } else if (nextColor === 0) {
        dfsCycles(next);
      }
    }

    stack.pop();
    color.set(node, 2);
  }

  for (const k of sortedKeys) {
    if ((color.get(k) || 0) === 0) {
      dfsCycles(k);
    }
  }

  const cycles = [...seenCycles.values()];
  const cycleNodeSet = new Set(cycles.flat());

  // 2. Compute longest simple active blocker chain (critical path), cycle-safe
  let criticalPath = [];

  function dfsLongest(node, visited, path) {
    if (path.length > criticalPath.length) {
      criticalPath = [...path];
    }
    for (const next of activeAdj.get(node) || []) {
      if (!visited.has(next)) {
        visited.add(next);
        path.push(next);
        dfsLongest(next, visited, path);
        path.pop();
        visited.delete(next);
      }
    }
  }

  for (const k of sortedKeys) {
    const issue = issueMap.get(k);
    if (issue && isDoneStatus(issue)) continue;
    if ((activeAdj.get(k) || []).length === 0) continue;
    const visited = new Set([k]);
    dfsLongest(k, visited, [k]);
  }

  const maxChainDepth = criticalPath.length > 0 ? criticalPath.length - 1 : 0;

  // 3. Identify Stale Blockers, Unassigned Blockers, and High Fan-out Bottlenecks
  const staleBlockers = [];
  const unassignedBlockers = [];
  const bottlenecks = [];

  for (const k of sortedKeys) {
    const downstream = activeAdj.get(k) || [];
    if (downstream.length === 0) continue;

    const issue = issueMap.get(k);
    if (!issue || isDoneStatus(issue)) continue;

    const daysStale = Number(daysBetween(nowIso, issue.updatedAt).toFixed(1));
    if (daysStale >= staleDays) {
      staleBlockers.push({
        key: k,
        summary: issue.summary,
        assignee: issue.assignee || 'Unassigned',
        daysStale,
        blocks: downstream
      });
    }

    if (!issue.assignee) {
      unassignedBlockers.push({
        key: k,
        summary: issue.summary,
        blocks: downstream
      });
    }

    if (downstream.length >= 2) {
      bottlenecks.push({
        key: k,
        summary: issue.summary,
        downstreamCount: downstream.length,
        blocks: downstream
      });
    }
  }

  // 4. Score Blocker & Cycle Risk Pillar (0 - 25 points)
  let graphRiskScore = 0;
  graphRiskScore += Math.min(14, cycles.length * 14);
  graphRiskScore += Math.min(6, staleBlockers.length * 3);
  graphRiskScore += maxChainDepth >= 3 ? 4 : maxChainDepth === 2 ? 2 : 0;
  graphRiskScore += Math.min(4, unassignedBlockers.length * 2);
  graphRiskScore += Math.min(3, externalBlockers.length * 2);
  graphRiskScore = Math.min(25, graphRiskScore);

  const nodes = sortedKeys.map((key) => {
    const issue = issueMap.get(key);
    return {
      key,
      summary: issue?.summary || 'External Blocker',
      status: issue?.status || 'External',
      statusCategory: issue?.statusCategory || 'To Do',
      priority: issue?.priority || 'Medium',
      assignee: issue?.assignee || null,
      external: !issue,
      inCycle: cycleNodeSet.has(key),
      onCriticalPath: criticalPath.includes(key),
      blocksCount: (activeAdj.get(key) || []).length,
      blockedByCount: (reverseAdj.get(key) || []).filter((src) => {
        const srcIssue = issueMap.get(src);
        return !srcIssue || !isDoneStatus(srcIssue);
      }).length
    };
  });

  return {
    nodes,
    edges: edges.map((e) => ({
      ...e,
      inCycle: cycleNodeSet.has(e.from) && cycleNodeSet.has(e.to) && e.active,
      onCriticalPath:
        criticalPath.includes(e.from) &&
        criticalPath[criticalPath.indexOf(e.from) + 1] === e.to
    })),
    cycles,
    criticalPath,
    maxChainDepth,
    staleBlockers,
    unassignedBlockers,
    bottlenecks,
    externalBlockers,
    graphRiskScore
  };
}
