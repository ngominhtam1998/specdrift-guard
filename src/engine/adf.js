/**
 * Atlassian Document Format (ADF) & Confluence Storage Format utilities.
 * Zero external dependencies — runs identically in Forge Node.js 22.x and browsers.
 */

const HTML_ENTITIES = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
  '&le;': '<=',
  '&ge;': '>='
};

export function decodeHtmlEntities(str = '') {
  return String(str).replace(/&[a-zA-Z0-9#]+;/g, (m) => HTML_ENTITIES[m] ?? m);
}

/**
 * Recursively extracts readable, line-structured text from Jira ADF JSON
 * while preserving taskList checkbox states (`- [x]` / `- [ ]`).
 */
export function extractTextFromAdf(doc) {
  if (doc == null) return '';
  if (typeof doc === 'string') return doc;

  const lines = [];

  function inlineText(node) {
    if (!node) return '';
    if (node.type === 'text') return node.text || '';
    if (node.type === 'hardBreak') return '\n';
    if (node.type === 'inlineCard') return node.attrs?.url || '';
    if (node.type === 'mention') return node.attrs?.text || '';
    if (node.type === 'emoji') return node.attrs?.shortName || '';
    if (Array.isArray(node.content)) {
      return node.content.map(inlineText).join('');
    }
    return '';
  }

  function walk(node, depth = 0) {
    if (!node) return;
    if (Array.isArray(node)) {
      node.forEach((child) => walk(child, depth));
      return;
    }

    switch (node.type) {
      case 'doc':
      case 'blockquote':
      case 'panel':
      case 'table':
      case 'tableRow':
      case 'tableCell':
      case 'tableHeader':
        walk(node.content, depth);
        break;
      case 'heading': {
        const text = inlineText(node).trim();
        if (text) lines.push(`${'#'.repeat(Math.min(6, node.attrs?.level || 2))} ${text}`);
        break;
      }
      case 'paragraph': {
        const text = inlineText(node).trim();
        if (text) lines.push(text);
        break;
      }
      case 'codeBlock': {
        const text = inlineText(node).trim();
        if (text) lines.push(text);
        break;
      }
      case 'bulletList':
      case 'orderedList':
        (node.content || []).forEach((item, idx) => {
          const prefix = node.type === 'orderedList' ? `${idx + 1}. ` : '- ';
          const text = (item.content || []).map(inlineText).join(' ').trim();
          if (text) lines.push(`${prefix}${text}`);
        });
        break;
      case 'taskList':
        (node.content || []).forEach((item) => {
          if (item.type === 'taskItem') {
            const mark = item.attrs?.state === 'DONE' ? 'x' : ' ';
            const text = inlineText(item).trim();
            if (text) lines.push(`- [${mark}] ${text}`);
          } else {
            walk(item, depth + 1);
          }
        });
        break;
      case 'taskItem': {
        const mark = node.attrs?.state === 'DONE' ? 'x' : ' ';
        const text = inlineText(node).trim();
        if (text) lines.push(`- [${mark}] ${text}`);
        break;
      }
      default: {
        const text = inlineText(node).trim();
        if (text) lines.push(text);
        break;
      }
    }
  }

  walk(doc);
  return lines.join('\n');
}

/**
 * Extracts clean line-oriented text from Confluence Storage Format XHTML,
 * preserving Confluence <ac:task> completion states.
 */
export function extractTextFromConfluenceStorage(xhtml = '') {
  if (!xhtml || typeof xhtml !== 'string') return '';

  // Convert <ac:task> blocks to markdown checkbox lines before stripping tags
  let normalized = xhtml.replace(
    /<ac:task>[\s\S]*?<ac:task-status>(complete|incomplete)<\/ac:task-status>[\s\S]*?<ac:task-body>([\s\S]*?)<\/ac:task-body>[\s\S]*?<\/ac:task>/gi,
    (_, status, body) => {
      const mark = status.toLowerCase() === 'complete' ? 'x' : ' ';
      const cleanBody = body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      return `\n- [${mark}] ${cleanBody}\n`;
    }
  );

  // Preserve block boundaries
  normalized = normalized
    .replace(/<(?:h[1-6]|p|li|tr|div|br)\b[^>]*>/gi, '\n')
    .replace(/<\/(?:h[1-6]|p|li|tr|div)>/gi, '\n')
    .replace(/<t[dh]\b[^>]*>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ');

  return decodeHtmlEntities(normalized)
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

/**
 * Extracts structured Acceptance Criteria / Requirement clauses from plain text.
 */
export function extractRequirementClauses(rawText = '') {
  const text = typeof rawText === 'string' ? rawText : extractTextFromAdf(rawText);
  if (!text.trim()) return [];

  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const clauses = [];
  let inAcSection = false;

  for (const line of lines) {
    if (/^#{1,6}\s*/.test(line)) {
      const heading = line.replace(/^#{1,6}\s*/, '').toLowerCase();
      inAcSection =
        heading.includes('acceptance') ||
        heading.includes('requirement') ||
        heading.includes('criteria') ||
        heading.includes('specification') ||
        heading.includes('sla') ||
        heading.includes('non-functional') ||
        heading.includes('contract');
      continue;
    }

    const checkboxMatch = line.match(/^(?:[-*•]\s*)?\[([ xX])\]\s+(.+)$/);
    if (checkboxMatch) {
      clauses.push({
        id: `AC-${clauses.length + 1}`,
        text: checkboxMatch[2].trim(),
        checked: checkboxMatch[1].toLowerCase() === 'x',
        explicitCheckbox: true
      });
      continue;
    }

    const acPrefixMatch = line.match(/^(?:AC[-\s]?\d+|REQ[-\s]?\d+)[:.)-]?\s+(.+)$/i);
    if (acPrefixMatch) {
      clauses.push({
        id: `AC-${clauses.length + 1}`,
        text: acPrefixMatch[1].trim(),
        checked: false,
        explicitCheckbox: false
      });
      continue;
    }

    const bulletOrNum = line.match(/^(?:[-*•]|\d+[.)])\s+(.+)$/);
    if (bulletOrNum) {
      const content = bulletOrNum[1].trim();
      const isRequirementLike =
        inAcSection ||
        /\b(must|shall|should|verify|ensure|return|limit|latency|timeout|retry|rollback|auth|audit|when|then|given)\b/i.test(
          content
        ) ||
        /\/api\/|\d+\s*(?:ms|s|%|req\/s|rpm|mb|kb|retries|hours?|days?)/i.test(content);

      if (isRequirementLike && content.length >= 10) {
        clauses.push({
          id: `AC-${clauses.length + 1}`,
          text: content,
          checked: false,
          explicitCheckbox: false
        });
      }
      continue;
    }

    if (
      inAcSection &&
      line.length >= 14 &&
      /\b(must|shall|given|when|then|return|support|enforce)\b/i.test(line)
    ) {
      clauses.push({
        id: `AC-${clauses.length + 1}`,
        text: line,
        checked: false,
        explicitCheckbox: false
      });
    }
  }

  return clauses;
}

function escapeXml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Converts a Release Readiness Checklist report into valid Jira REST API v3 ADF JSON.
 */
export function buildJiraAdfFromChecklist(checklist) {
  const verdictEmoji =
    checklist.verdict === 'GO' ? '✅' : checklist.verdict === 'CONDITIONAL_GO' ? '⚠️' : '🛑';

  const content = [
    {
      type: 'heading',
      attrs: { level: 2 },
      content: [
        {
          type: 'text',
          text: `${verdictEmoji} SpecDrift Guard — Release Readiness Gate (${checklist.releaseName})`
        }
      ]
    },
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Verdict: ', marks: [{ type: 'strong' }] },
        { type: 'text', text: `${checklist.verdict}  |  ` },
        { type: 'text', text: 'Release Risk Score: ', marks: [{ type: 'strong' }] },
        { type: 'text', text: `${checklist.riskScore}/100  |  ` },
        { type: 'text', text: 'Generated: ', marks: [{ type: 'strong' }] },
        { type: 'text', text: checklist.generatedAt }
      ]
    }
  ];

  for (const section of checklist.sections) {
    content.push({
      type: 'heading',
      attrs: { level: 3 },
      content: [{ type: 'text', text: section.title }]
    });

    if (section.items.length > 0) {
      content.push({
        type: 'taskList',
        attrs: { localId: `specdrift-${section.id}` },
        content: section.items.map((item, idx) => ({
          type: 'taskItem',
          attrs: {
            localId: `specdrift-${section.id}-${idx + 1}`,
            state: item.done ? 'DONE' : 'TODO'
          },
          content: [
            {
              type: 'text',
              text: `[${item.severity}] ${item.text}`
            }
          ]
        }))
      });
    }
  }

  return {
    version: 1,
    type: 'doc',
    content
  };
}

/**
 * Converts a Release Readiness Checklist report into valid Confluence Storage Format XHTML.
 */
export function buildConfluenceStorageFromChecklist(checklist) {
  const macroType =
    checklist.verdict === 'GO' ? 'tip' : checklist.verdict === 'CONDITIONAL_GO' ? 'note' : 'warning';

  const parts = [
    `<h1>SpecDrift Guard Release Sign-Off — ${escapeXml(checklist.releaseName)}</h1>`,
    `<ac:structured-macro ac:name="${macroType}"><ac:rich-text-body>`,
    `<p><strong>Release Gate Verdict:</strong> ${escapeXml(checklist.verdict)} &nbsp;|&nbsp; `,
    `<strong>Risk Score:</strong> ${checklist.riskScore}/100 &nbsp;|&nbsp; `,
    `<strong>Evaluated:</strong> ${escapeXml(checklist.generatedAt)}</p>`,
    `<p>${escapeXml(checklist.executiveSummary)}</p>`,
    `</ac:rich-text-body></ac:structured-macro>`
  ];

  if (Array.isArray(checklist.pillars) && checklist.pillars.length > 0) {
    parts.push('<h2>5-Pillar Risk Attribution</h2>');
    parts.push('<table><thead><tr><th>Pillar</th><th>Score</th><th>Max</th><th>Status</th></tr></thead><tbody>');
    for (const p of checklist.pillars) {
      parts.push(
        `<tr><td>${escapeXml(p.label)}</td><td>${p.score}</td><td>${p.max}</td><td>${escapeXml(p.status)}</td></tr>`
      );
    }
    parts.push('</tbody></table>');
  }

  let taskId = 1;
  for (const section of checklist.sections) {
    parts.push(`<h2>${escapeXml(section.title)}</h2>`);
    parts.push('<ac:task-list>');
    for (const item of section.items) {
      const status = item.done ? 'complete' : 'incomplete';
      parts.push(
        `<ac:task><ac:task-id>${taskId++}</ac:task-id><ac:task-status>${status}</ac:task-status><ac:task-body>[${escapeXml(item.severity)}] ${escapeXml(item.text)}</ac:task-body></ac:task>`
      );
    }
    parts.push('</ac:task-list>');
  }

  return parts.join('\n');
}
