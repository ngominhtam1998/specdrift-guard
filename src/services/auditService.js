/**
 * Application orchestration service bridging live Atlassian Forge APIs
 * with the deterministic SpecDrift Guard core engine.
 */

import {
  analyzeIssueDrift,
  evaluateReleaseReadiness,
  generateReleaseChecklist,
  generatePostmortemBrief
} from '../engine/index.js';
import { createAtlassianClient } from './atlassianClient.js';

export function createAuditService(client = createAtlassianClient()) {
  return {
    async auditSingleIssue(issueKey, mode = 'user') {
      const issue = await client.fetchJiraIssue(issueKey, mode);
      const specDoc = issue.specId
        ? await client.fetchConfluencePage(issue.specId, mode)
        : null;
      const driftAudit = analyzeIssueDrift(issue, specDoc);
      return {
        issue,
        specDoc,
        driftAudit
      };
    },

    async auditProjectRelease({ projectKey, releaseName, fixVersion = '', sprintStartDate }, mode = 'user') {
      const issues = await client.fetchProjectReleaseIssues(projectKey, fixVersion, mode);

      // Hydrate unique linked Confluence specs (bounded for Forge runtime speed)
      const uniqueSpecIds = [...new Set(issues.map((i) => i.specId).filter(Boolean))].slice(0, 12);
      const specsById = {};
      await Promise.all(
        uniqueSpecIds.map(async (pageId) => {
          const doc = await client.fetchConfluencePage(pageId, mode);
          if (doc) specsById[pageId] = doc;
        })
      );

      const effectiveSprintStart =
        sprintStartDate || new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

      const analysis = evaluateReleaseReadiness({
        projectKey,
        releaseName: releaseName || fixVersion || `${projectKey} Active Release`,
        sprintStartDate: effectiveSprintStart,
        issues,
        specsById
      });

      const previousSnapshot = await client.getLatestSnapshot(projectKey);
      const checklist = generateReleaseChecklist(analysis);
      const brief = generatePostmortemBrief(analysis, previousSnapshot);

      return {
        analysis,
        checklist,
        brief,
        previousSnapshot
      };
    },

    async publishChecklistToJira({ issueKey, checklist }, mode = 'user') {
      const comment = await client.postJiraComment(issueKey, checklist.jiraAdf, mode);
      return {
        posted: true,
        issueKey,
        commentId: comment?.id || null
      };
    },

    async publishChecklistToConfluence({ spaceId, parentId, checklist }, mode = 'user') {
      const title = `Release Readiness Gate — ${checklist.releaseName} (${checklist.verdict})`;
      const page = await client.createConfluenceSignOffPage(
        {
          spaceId,
          parentId,
          title,
          storageHtml: checklist.confluenceStorage
        },
        mode
      );
      return {
        published: true,
        pageId: page?.id || null,
        title: page?.title || title
      };
    },

    async saveSnapshot({ projectKey, analysis }) {
      const snapshot = {
        projectKey,
        releaseName: analysis.releaseName,
        evaluatedAt: analysis.evaluatedAt,
        verdict: analysis.verdict,
        riskScore: analysis.riskScore,
        metrics: analysis.metrics,
        pillars: analysis.pillars
      };
      return client.saveGateSnapshot(projectKey, snapshot);
    },

    async getHistory(projectKey) {
      return client.listGateSnapshots(projectKey, 12);
    },

    async trackProject(projectKey, releaseName) {
      return client.registerTrackedProject(projectKey, releaseName);
    },

    async getTrackedProjects() {
      return client.getTrackedProjects();
    }
  };
}
