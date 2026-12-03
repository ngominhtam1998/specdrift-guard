/**
 * Rovo Agent Action Handlers (`action` modules invoked by `rovo:agent` SpecDrift Release Guardian).
 * Every action validates inputs, executes deterministic Forge logic, and returns structured JSON.
 */

import { createAuditService } from '../services/auditService.js';

export function createRovoActions(auditService = createAuditService()) {
  return {
    /**
     * Action: audit-issue-drift (GET)
     */
    async auditIssueDrift(payload = {}) {
      const issueKey = String(payload.issueKey || '').trim().toUpperCase();
      if (!/^[A-Z][A-Z0-9_]+-\d+$/.test(issueKey)) {
        return {
          ok: false,
          error: 'Invalid Jira issueKey format. Expected format like PAY-104.'
        };
      }

      const { issue, specDoc, driftAudit } = await auditService.auditSingleIssue(issueKey, 'user');
      return {
        ok: true,
        action: 'audit-issue-drift',
        issueKey: issue.key,
        summary: issue.summary,
        status: issue.status,
        specLinked: Boolean(specDoc),
        specTitle: specDoc?.title || null,
        driftScore: driftAudit.driftScore,
        severity: driftAudit.severity,
        acCompletionRate: driftAudit.acStats.completionRate,
        findingsCount: driftAudit.findings.length,
        findings: driftAudit.findings.map((f) => ({
          code: f.code,
          severity: f.severity,
          title: f.title,
          remediation: f.remediation
        }))
      };
    },

    /**
     * Action: analyze-release-graph (GET)
     */
    async analyzeReleaseGraph(payload = {}) {
      const projectKey = String(payload.projectKey || '').trim().toUpperCase();
      if (!/^[A-Z][A-Z0-9_]+$/.test(projectKey)) {
        return {
          ok: false,
          error: 'Invalid projectKey format. Expected Jira project key like PAY or CORE.'
        };
      }

      const { analysis, brief } = await auditService.auditProjectRelease(
        {
          projectKey,
          fixVersion: payload.fixVersion || '',
          releaseName: payload.releaseName || payload.fixVersion || `${projectKey} Release`
        },
        'user'
      );

      return {
        ok: true,
        action: 'analyze-release-graph',
        projectKey: analysis.projectKey,
        releaseName: analysis.releaseName,
        verdict: analysis.verdict,
        riskScore: analysis.riskScore,
        pillars: analysis.pillars,
        activeCycles: analysis.dependencyGraph.cycles,
        criticalPath: analysis.dependencyGraph.criticalPath,
        staleBlockers: analysis.dependencyGraph.staleBlockers,
        scopeCreepPct: analysis.metrics.scopeCreepPct,
        topActions: brief.topActions
      };
    },

    /**
     * Action: generate-release-checklist (CREATE)
     */
    async generateReleaseChecklist(payload = {}) {
      const projectKey = String(payload.projectKey || '').trim().toUpperCase();
      if (!/^[A-Z][A-Z0-9_]+$/.test(projectKey)) {
        return {
          ok: false,
          error: 'Invalid projectKey format.'
        };
      }

      const { analysis, checklist } = await auditService.auditProjectRelease(
        {
          projectKey,
          fixVersion: payload.fixVersion || '',
          releaseName: payload.releaseName || payload.fixVersion || `${projectKey} Release`
        },
        'user'
      );

      let postedComment = null;
      if (payload.targetIssueKey && /^[A-Z][A-Z0-9_]+-\d+$/i.test(payload.targetIssueKey)) {
        postedComment = await auditService.publishChecklistToJira(
          {
            issueKey: payload.targetIssueKey.toUpperCase(),
            checklist
          },
          'user'
        );
      }

      return {
        ok: true,
        action: 'generate-release-checklist',
        projectKey: analysis.projectKey,
        releaseName: checklist.releaseName,
        verdict: checklist.verdict,
        riskScore: checklist.riskScore,
        executiveSummary: checklist.executiveSummary,
        postedToJira: postedComment,
        markdownChecklist: checklist.markdown
      };
    },

    /**
     * Action: snapshot-release-gate (UPDATE)
     */
    async snapshotReleaseGate(payload = {}) {
      const projectKey = String(payload.projectKey || '').trim().toUpperCase();
      if (!/^[A-Z][A-Z0-9_]+$/.test(projectKey)) {
        return {
          ok: false,
          error: 'Invalid projectKey format.'
        };
      }

      const { analysis, brief } = await auditService.auditProjectRelease(
        {
          projectKey,
          fixVersion: payload.fixVersion || '',
          releaseName: payload.releaseName || payload.fixVersion || `${projectKey} Release`
        },
        'user'
      );

      await auditService.trackProject(projectKey, analysis.releaseName);
      const saved = await auditService.saveSnapshot({ projectKey, analysis });

      return {
        ok: true,
        action: 'snapshot-release-gate',
        storageKey: saved.storageKey,
        verdict: analysis.verdict,
        riskScore: analysis.riskScore,
        riskDelta: brief.riskDelta,
        trend: brief.trend,
        topActions: brief.topActions
      };
    }
  };
}
