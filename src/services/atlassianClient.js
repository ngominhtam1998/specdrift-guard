/**
 * Real Atlassian Forge API Client for Jira REST API v3, Confluence REST API v2,
 * and Forge Key-Value Storage (@forge/kvs).
 */

import apiPkg, { route } from '@forge/api';
import { kvs, WhereConditions } from '@forge/kvs';
import { extractTextFromAdf } from '../engine/adf.js';

const api = apiPkg?.asUser ? apiPkg : apiPkg?.default || apiPkg;

const CONFLUENCE_PAGE_URL_REGEX = /\/pages\/(\d+)(?:\/|$|\?)/i;
const TRACKED_PROJECTS_KEY = 'specdrift:tracked-projects';

/**
 * Normalizes a raw Jira REST API v3 issue JSON payload into the deterministic engine schema.
 */
export function normalizeJiraIssue(raw, remoteLinks = []) {
  const fields = raw?.fields || {};
  const descriptionText =
    typeof fields.description === 'string'
      ? fields.description
      : extractTextFromAdf(fields.description);

  const links = [];
  for (const link of fields.issuelinks || []) {
    if (link.outwardIssue && link.type?.outward) {
      links.push({
        type: link.type.outward,
        targetKey: link.outwardIssue.key
      });
    }
    if (link.inwardIssue && link.type?.inward) {
      links.push({
        type: link.type.inward,
        targetKey: link.inwardIssue.key
      });
    }
  }

  const subtasks = (fields.subtasks || []).map((st) => ({
    key: st.key,
    summary: st.fields?.summary || '',
    status: st.fields?.status?.name || 'To Do',
    statusCategory: st.fields?.status?.statusCategory?.name || 'To Do'
  }));

  let specPageId = null;
  let specUrl = null;
  for (const rl of remoteLinks) {
    const url = rl?.object?.url || '';
    const match = url.match(CONFLUENCE_PAGE_URL_REGEX);
    if (match) {
      specPageId = match[1];
      specUrl = url;
      break;
    }
  }

  // Fallback: check inline Confluence page URL inside description text
  if (!specPageId) {
    const inlineMatch = descriptionText.match(/https?:\/\/[^\s)]+\/pages\/(\d+)[^\s)]*/i);
    if (inlineMatch) {
      specPageId = inlineMatch[1];
      specUrl = inlineMatch[0];
    }
  }

  const storyPoints =
    Number(fields.customfield_10016 ?? fields.customfield_10026 ?? fields.storyPoints ?? 0) || 0;

  return {
    key: raw.key,
    id: raw.id,
    summary: fields.summary || raw.key,
    description: descriptionText,
    status: fields.status?.name || 'To Do',
    statusCategory: fields.status?.statusCategory?.name || 'To Do',
    priority: fields.priority?.name || 'Medium',
    assignee: fields.assignee?.displayName || null,
    createdAt: fields.created || null,
    updatedAt: fields.updated || null,
    storyPoints,
    fixVersions: (fields.fixVersions || []).map((v) => v.name),
    labels: fields.labels || [],
    links,
    subtasks,
    specId: specPageId,
    specUrl
  };
}

export function createAtlassianClient(deps = {}) {
  const forgeApi = deps.api || api;
  const forgeKvs = deps.kvs || kvs;

  function productClient(mode = 'user') {
    return mode === 'app' ? forgeApi.asApp() : forgeApi.asUser();
  }

  return {
    async fetchJiraIssue(issueKey, mode = 'user') {
      const client = productClient(mode);
      const issueRes = await client.requestJira(
        route`/rest/api/3/issue/${issueKey}?fields=summary,description,status,priority,assignee,created,updated,issuelinks,subtasks,fixVersions,labels,customfield_10016`,
        { headers: { Accept: 'application/json' } }
      );
      if (!issueRes.ok) {
        throw new Error(`Jira issue fetch failed (${issueRes.status}) for ${issueKey}`);
      }
      const rawIssue = await issueRes.json();

      let remoteLinks = [];
      try {
        const rlRes = await client.requestJira(route`/rest/api/3/issue/${issueKey}/remotelink`, {
          headers: { Accept: 'application/json' }
        });
        if (rlRes.ok) {
          remoteLinks = await rlRes.json();
        }
      } catch {
        remoteLinks = [];
      }

      return normalizeJiraIssue(rawIssue, remoteLinks);
    },

    async fetchProjectReleaseIssues(projectKey, fixVersion = '', mode = 'user') {
      const client = productClient(mode);
      const safeProject = String(projectKey).replace(/[^A-Za-z0-9_-]/g, '');
      const versionFilter = fixVersion
        ? ` AND fixVersion = "${String(fixVersion).replace(/"/g, '')}"`
        : '';
      const jql = `project = "${safeProject}"${versionFilter} ORDER BY priority DESC, updated DESC`;

      const res = await client.requestJira(route`/rest/api/3/search/jql`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          jql,
          maxResults: 50,
          fields: [
            'summary',
            'description',
            'status',
            'priority',
            'assignee',
            'created',
            'updated',
            'issuelinks',
            'subtasks',
            'fixVersions',
            'labels',
            'customfield_10016'
          ]
        })
      });

      if (!res.ok) {
        throw new Error(`Jira JQL search failed (${res.status}) for project ${safeProject}`);
      }

      const data = await res.json();
      const rawIssues = data.issues || [];
      return rawIssues.map((raw) => normalizeJiraIssue(raw, []));
    },

    async fetchConfluencePage(pageId, mode = 'user') {
      if (!pageId) return null;
      try {
        const client = productClient(mode);
        const res = await client.requestConfluence(
          route`/wiki/api/v2/pages/${pageId}?body-format=storage`,
          { headers: { Accept: 'application/json' } }
        );
        if (!res.ok) return null;
        const page = await res.json();
        return {
          id: String(page.id),
          title: page.title || `Confluence Page ${pageId}`,
          body: page.body?.storage?.value || '',
          format: 'storage',
          updatedAt: page.version?.createdAt || null,
          url: page._links?.webui ? `/wiki${page._links.webui}` : null
        };
      } catch {
        // Graceful degradation when app is installed on Jira-only sites
        return null;
      }
    },

    async postJiraComment(issueKey, adfBody, mode = 'user') {
      const client = productClient(mode);
      const res = await client.requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ body: adfBody })
      });
      if (!res.ok) {
        throw new Error(`Failed to post Jira comment (${res.status}) on ${issueKey}`);
      }
      return res.json();
    },

    async createConfluenceSignOffPage({ spaceId, title, storageHtml, parentId }, mode = 'user') {
      const client = productClient(mode);
      const payload = {
        spaceId: String(spaceId),
        status: 'current',
        title,
        body: {
          representation: 'storage',
          value: storageHtml
        }
      };
      if (parentId) payload.parentId = String(parentId);

      const res = await client.requestConfluence(route`/wiki/api/v2/pages`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });
      if (!res.ok) {
        throw new Error(`Failed to create Confluence sign-off page (${res.status})`);
      }
      return res.json();
    },

    async saveGateSnapshot(projectKey, snapshot) {
      const safeKey = String(projectKey).toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      const tsKey = `snapshot:${safeKey}:${Date.now()}`;
      await forgeKvs.set(tsKey, snapshot);
      await forgeKvs.set(`latest:${safeKey}`, snapshot);
      return { storageKey: tsKey, snapshot };
    },

    async getLatestSnapshot(projectKey) {
      const safeKey = String(projectKey).toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      return (await forgeKvs.get(`latest:${safeKey}`)) || null;
    },

    async listGateSnapshots(projectKey, limit = 10) {
      const safeKey = String(projectKey).toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      const result = await forgeKvs
        .query()
        .where('key', WhereConditions.beginsWith(`snapshot:${safeKey}:`))
        .limit(limit)
        .getMany();
      return (result?.results || [])
        .map((entry) => ({ storageKey: entry.key, ...entry.value }))
        .sort((a, b) => Date.parse(b.evaluatedAt || 0) - Date.parse(a.evaluatedAt || 0));
    },

    async registerTrackedProject(projectKey, releaseName = 'Active Release') {
      const safeKey = String(projectKey).toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      const current = (await forgeKvs.get(TRACKED_PROJECTS_KEY)) || [];
      const filtered = current.filter((p) => p.projectKey !== safeKey);
      const updated = [
        ...filtered,
        { projectKey: safeKey, releaseName, updatedAt: new Date().toISOString() }
      ];
      await forgeKvs.set(TRACKED_PROJECTS_KEY, updated);
      return updated;
    },

    async getTrackedProjects() {
      return (await forgeKvs.get(TRACKED_PROJECTS_KEY)) || [];
    }
  };
}
