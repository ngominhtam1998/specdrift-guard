/**
 * Hourly Forge scheduledTrigger handler (`hourly-drift-sweep`).
 * Sweeps all tracked Jira projects using app context (`asApp()`), recomputes
 * Release Risk & Cycle Regressions, and persists delta snapshots into @forge/kvs.
 */

import { createAuditService } from '../services/auditService.js';

export function createScheduledSweep(auditService = createAuditService()) {
  return async function runHourlyDriftSweep() {
    const tracked = await auditService.getTrackedProjects();
    if (!Array.isArray(tracked) || tracked.length === 0) {
      return { sweptProjects: 0, alerts: [] };
    }

    const alerts = [];
    for (const entry of tracked) {
      try {
        const { analysis, brief } = await auditService.auditProjectRelease(
          {
            projectKey: entry.projectKey,
            releaseName: entry.releaseName
          },
          'app'
        );

        await auditService.saveSnapshot({
          projectKey: entry.projectKey,
          analysis
        });

        if (analysis.dependencyGraph.cycles.length > 0 || brief.riskDelta >= 10) {
          alerts.push({
            projectKey: entry.projectKey,
            releaseName: analysis.releaseName,
            verdict: analysis.verdict,
            riskScore: analysis.riskScore,
            riskDelta: brief.riskDelta,
            activeCycles: analysis.dependencyGraph.cycles.length
          });
        }
      } catch (err) {
        alerts.push({
          projectKey: entry.projectKey,
          error: err.message
        });
      }
    }

    return {
      sweptProjects: tracked.length,
      evaluatedAt: new Date().toISOString(),
      alerts
    };
  };
}
