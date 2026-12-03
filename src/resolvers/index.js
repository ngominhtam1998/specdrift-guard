/**
 * Forge Custom UI Resolver definitions backing both jira:issuePanel and jira:projectPage.
 */

import ResolverPkg from '@forge/resolver';
import { createAuditService } from '../services/auditService.js';

const Resolver = ResolverPkg.default || ResolverPkg;

export function buildResolver(auditService = createAuditService()) {
  const resolver = new Resolver();

  resolver.define('getIssueAudit', async ({ payload, context }) => {
    const issueKey = payload?.issueKey || context?.extension?.issue?.key;
    if (!issueKey) {
      throw new Error('Missing issueKey in resolver payload or Jira issue context.');
    }
    return auditService.auditSingleIssue(issueKey, 'user');
  });

  resolver.define('getProjectControlTower', async ({ payload, context }) => {
    const projectKey = payload?.projectKey || context?.extension?.project?.key;
    if (!projectKey) {
      throw new Error('Missing projectKey in resolver payload or Jira project context.');
    }
    const result = await auditService.auditProjectRelease(
      {
        projectKey,
        releaseName: payload?.releaseName,
        fixVersion: payload?.fixVersion || '',
        sprintStartDate: payload?.sprintStartDate
      },
      'user'
    );
    const history = await auditService.getHistory(projectKey);
    return { ...result, history };
  });

  resolver.define('publishChecklistToJira', async ({ payload, context }) => {
    const issueKey = payload?.issueKey || context?.extension?.issue?.key;
    if (!issueKey || !payload?.checklist) {
      throw new Error('issueKey and checklist payload are required.');
    }
    return auditService.publishChecklistToJira({ issueKey, checklist: payload.checklist }, 'user');
  });

  resolver.define('publishChecklistToConfluence', async ({ payload }) => {
    if (!payload?.spaceId || !payload?.checklist) {
      throw new Error('spaceId and checklist payload are required.');
    }
    return auditService.publishChecklistToConfluence(
      {
        spaceId: payload.spaceId,
        parentId: payload.parentId,
        checklist: payload.checklist
      },
      'user'
    );
  });

  resolver.define('saveGateSnapshot', async ({ payload, context }) => {
    const projectKey = payload?.projectKey || context?.extension?.project?.key;
    if (!projectKey || !payload?.analysis) {
      throw new Error('projectKey and analysis payload are required.');
    }
    await auditService.trackProject(projectKey, payload.analysis.releaseName);
    return auditService.saveSnapshot({ projectKey, analysis: payload.analysis });
  });

  resolver.define('getGateHistory', async ({ payload, context }) => {
    const projectKey = payload?.projectKey || context?.extension?.project?.key;
    if (!projectKey) {
      throw new Error('projectKey is required.');
    }
    return auditService.getHistory(projectKey);
  });

  return resolver.getDefinitions();
}
