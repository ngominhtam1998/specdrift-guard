/**
 * Realistic multi-scenario Jira + Confluence engineering sprint datasets
 * used strictly when opened standalone outside a Jira Cloud iframe.
 * All drift scores, dependency cycles, risk pillars, and checklists are
 * computed live by the real deterministic engine in ./engine/.
 */

export function createInitialScenarios() {
  return {
    pay_blocked: {
      id: 'pay_blocked',
      label: 'PAY — Payments v2.14.0 (At-Risk Release)',
      projectKey: 'PAY',
      releaseName: 'Payments Core v2.14.0',
      sprintStartDate: '2026-11-23T09:00:00Z',
      evaluatedAt: '2026-12-03T14:00:00Z',
      specsById: {
        '4401201': {
          id: '4401201',
          title: 'PRD-214: Instant Checkout Idempotency & Retry SLA',
          url: '/wiki/spaces/ENG/pages/4401201/PRD-214',
          format: 'markdown',
          updatedAt: '2026-12-02T16:30:00Z',
          body: [
            '## Requirements',
            '- POST /api/v2/payments/charge must enforce idempotency keys with p95 latency <= 250ms.',
            '- Failed upstream gateway calls must perform max 3 retries with exponential backoff.',
            '- Return HTTP 409 Conflict with deterministic replay payload on duplicate idempotency key.',
            '- Feature flag kill-switch must allow instant rollback without database downgrade.'
          ].join('\n')
        },
        '4401202': {
          id: '4401202',
          title: 'TDD-219: Ledger Double-Entry Reconciliation Pipeline',
          url: '/wiki/spaces/ENG/pages/4401202/TDD-219',
          format: 'markdown',
          updatedAt: '2026-11-29T10:00:00Z',
          body: [
            '## Specification',
            '- Every settlement batch must achieve 99.99% balance reconciliation before payout release.',
            '- Emit immutable audit log events for every ledger adjustment.'
          ].join('\n')
        },
        '4401203': {
          id: '4401203',
          title: 'PRD-221: Webhook Signature Verification & Rate Limiting',
          url: '/wiki/spaces/ENG/pages/4401203/PRD-221',
          format: 'markdown',
          updatedAt: '2026-12-01T11:00:00Z',
          body: [
            '## Acceptance Requirements',
            '- POST /webhooks/stripe must verify HMAC-SHA256 signatures with <= 300s timestamp tolerance.',
            '- Enforce rate limit at 500 req/s per tenant and return HTTP 429 on bursts.'
          ].join('\n')
        }
      },
      issues: [
        {
          key: 'PAY-101',
          summary: 'Migrate idempotency token table with zero-downtime dual writes',
          status: 'Done',
          statusCategory: 'Done',
          priority: 'High',
          assignee: 'Linh Tran',
          storyPoints: 5,
          createdAt: '2026-11-20T09:00:00Z',
          addedToSprintAt: '2026-11-22T15:00:00Z',
          updatedAt: '2026-12-02T10:00:00Z',
          specId: '4401202',
          description: [
            '## Acceptance Criteria',
            '- [x] Every settlement batch must achieve 99.99% balance reconciliation before payout release.',
            '- [x] Emit immutable audit log events for every ledger adjustment.',
            '- [x] Rollback script tested on staging replica.'
          ].join('\n'),
          links: [{ type: 'Blocks', targetKey: 'PAY-102' }],
          subtasks: [
            { key: 'PAY-101-1', summary: 'Backfill ledger partitions', status: 'Done', statusCategory: 'Done' }
          ]
        },
        {
          key: 'PAY-102',
          summary: 'Wire settlement state machine into checkout orchestrator',
          status: 'In Progress',
          statusCategory: 'In Progress',
          priority: 'Highest',
          assignee: 'Marcus Vance',
          storyPoints: 8,
          createdAt: '2026-11-21T10:00:00Z',
          addedToSprintAt: '2026-11-22T16:00:00Z',
          updatedAt: '2026-12-01T14:00:00Z',
          specId: '4401202',
          description: [
            '## Acceptance Criteria',
            '- [x] Every settlement batch must achieve 99.99% balance reconciliation before payout release.',
            '- [ ] Emit immutable audit log events for every ledger adjustment.'
          ].join('\n'),
          links: [
            { type: 'Blocks', targetKey: 'PAY-104' },
            { type: 'Blocks', targetKey: 'PAY-103' }
          ],
          subtasks: [
            { key: 'PAY-102-1', summary: 'Add state machine transition guard', status: 'Done', statusCategory: 'Done' },
            { key: 'PAY-102-2', summary: 'Integrate audit trail sink', status: 'In Progress', statusCategory: 'In Progress' }
          ]
        },
        {
          key: 'PAY-103',
          summary: 'Enforce Stripe webhook HMAC verification and tenant rate limits',
          status: 'In Review',
          statusCategory: 'In Progress',
          priority: 'High',
          assignee: 'Priya Nair',
          storyPoints: 5,
          createdAt: '2026-11-21T11:30:00Z',
          addedToSprintAt: '2026-11-22T17:00:00Z',
          updatedAt: '2026-12-02T18:00:00Z',
          specId: '4401203',
          description: [
            '## Acceptance Criteria',
            '- [x] POST /webhooks/stripe must verify HMAC-SHA256 signatures with <= 300s timestamp tolerance.',
            '- [ ] Enforce rate limit at 500 req/s per tenant and return HTTP 429 on bursts.'
          ].join('\n'),
          links: [],
          subtasks: [
            { key: 'PAY-103-1', summary: 'Unit tests for replay window', status: 'Done', statusCategory: 'Done' },
            { key: 'PAY-103-2', summary: 'Load test HTTP 429 burst ceiling', status: 'In Progress', statusCategory: 'In Progress' }
          ]
        },
        {
          key: 'PAY-104',
          summary: 'Implement POST /api/v2/payments/charge idempotent retry middleware',
          status: 'In Review',
          statusCategory: 'In Progress',
          priority: 'Highest',
          assignee: 'Devon Brooks',
          storyPoints: 8,
          createdAt: '2026-11-21T14:00:00Z',
          addedToSprintAt: '2026-11-22T17:30:00Z',
          updatedAt: '2026-11-30T09:00:00Z',
          specId: '4401201',
          description: [
            '## Acceptance Criteria',
            '- [x] POST /api/v2/payments/charge must enforce idempotency keys with p95 latency <= 800ms.',
            '- [ ] Failed upstream gateway calls must perform max 5 retries with exponential backoff.',
            '- [x] Feature flag kill-switch allows canary rollback without DB downgrade.'
          ].join('\n'),
          links: [{ type: 'Blocks', targetKey: 'PAY-105' }],
          subtasks: [
            { key: 'PAY-104-1', summary: 'Idempotency Redis store', status: 'Done', statusCategory: 'Done' },
            { key: 'PAY-104-2', summary: 'Gateway retry policy integration', status: 'In Review', statusCategory: 'In Progress' }
          ]
        },
        {
          key: 'PAY-105',
          summary: 'Provision Redis cluster failover config for payment retry state',
          status: 'To Do',
          statusCategory: 'To Do',
          priority: 'Highest',
          assignee: null,
          storyPoints: 5,
          createdAt: '2026-11-22T08:00:00Z',
          addedToSprintAt: '2026-11-22T18:00:00Z',
          updatedAt: '2026-11-27T11:00:00Z',
          specId: null,
          description: [
            '## Acceptance Criteria',
            '- [ ] Configure multi-AZ Redis sentinel failover under 15s.',
            '- [ ] Validate automatic reconnect during chaos test.'
          ].join('\n'),
          links: [{ type: 'Blocks', targetKey: 'PAY-102' }],
          subtasks: []
        },
        {
          key: 'PAY-106',
          summary: 'Add bulk refund admin endpoint for enterprise finance desk',
          status: 'In Progress',
          statusCategory: 'In Progress',
          priority: 'High',
          assignee: 'Elena Rostova',
          storyPoints: 8,
          createdAt: '2026-11-29T16:00:00Z',
          addedToSprintAt: '2026-11-29T16:15:00Z',
          updatedAt: '2026-12-03T08:30:00Z',
          specId: '4401201',
          description: [
            '## Acceptance Criteria',
            '- [ ] Expose POST /api/v2/refunds/bulk supporting up to 250 invoices per CSV upload.',
            '- [ ] Notify finance webhook on batch completion.'
          ].join('\n'),
          links: [{ type: 'Is Blocked By', targetKey: 'PAY-104' }],
          subtasks: []
        }
      ],
      initialHistory: [
        {
          storageKey: 'snapshot:PAY:1796130000000',
          projectKey: 'PAY',
          releaseName: 'Payments Core v2.14.0',
          evaluatedAt: '2026-12-01T14:00:00Z',
          verdict: 'CONDITIONAL_GO',
          riskScore: 54,
          metrics: { activeCycles: 0, totalFindings: 5, scopeCreepPct: 12 }
        },
        {
          storageKey: 'snapshot:PAY:1796216400000',
          projectKey: 'PAY',
          releaseName: 'Payments Core v2.14.0',
          evaluatedAt: '2026-12-02T14:00:00Z',
          verdict: 'NO_GO',
          riskScore: 76,
          metrics: { activeCycles: 1, totalFindings: 8, scopeCreepPct: 26 }
        }
      ]
    },

    core_healthy: {
      id: 'core_healthy',
      label: 'CORE — Auth Platform v4.3.0 (Ready to Ship / GO)',
      projectKey: 'CORE',
      releaseName: 'Auth Platform v4.3.0',
      sprintStartDate: '2026-11-23T09:00:00Z',
      evaluatedAt: '2026-12-03T14:00:00Z',
      specsById: {
        '5501901': {
          id: '5501901',
          title: 'PRD-430: OAuth2 PKCE Key Rotation & Token Revocation',
          url: '/wiki/spaces/SEC/pages/5501901/PRD-430',
          format: 'markdown',
          updatedAt: '2026-11-28T10:00:00Z',
          body: [
            '## Requirements',
            '- POST /api/v1/oauth/revoke must invalidate refresh tokens within <= 100ms p95 latency.',
            '- JWKS key rotation must maintain dual active signing keys for 24 hours.',
            '- Rollback feature flag must safely revert to prior signing key set.'
          ].join('\n')
        }
      },
      issues: [
        {
          key: 'CORE-401',
          summary: 'Implement instant OAuth2 refresh token revocation endpoint',
          status: 'Done',
          statusCategory: 'Done',
          priority: 'Highest',
          assignee: 'Minh Nguyen',
          storyPoints: 5,
          createdAt: '2026-11-20T09:00:00Z',
          addedToSprintAt: '2026-11-22T12:00:00Z',
          updatedAt: '2026-12-02T15:00:00Z',
          specId: '5501901',
          description: [
            '## Acceptance Criteria',
            '- [x] POST /api/v1/oauth/revoke must invalidate refresh tokens within <= 100ms p95 latency.',
            '- [x] JWKS key rotation must maintain dual active signing keys for 24 hours.',
            '- [x] Rollback feature flag verified to revert signing key set cleanly.'
          ].join('\n'),
          links: [{ type: 'Blocks', targetKey: 'CORE-402' }],
          subtasks: [
            { key: 'CORE-401-1', summary: 'Revocation benchmark suite', status: 'Done', statusCategory: 'Done' }
          ]
        },
        {
          key: 'CORE-402',
          summary: 'Publish rotated JWKS metadata with 24h overlap cache headers',
          status: 'Done',
          statusCategory: 'Done',
          priority: 'High',
          assignee: 'Sora Sato',
          storyPoints: 3,
          createdAt: '2026-11-21T09:00:00Z',
          addedToSprintAt: '2026-11-22T12:00:00Z',
          updatedAt: '2026-12-03T09:00:00Z',
          specId: '5501901',
          description: [
            '## Acceptance Criteria',
            '- [x] POST /api/v1/oauth/revoke must invalidate refresh tokens within <= 100ms p95 latency.',
            '- [x] JWKS key rotation must maintain dual active signing keys for 24 hours.',
            '- [x] Rollback feature flag verified in staging canary.'
          ].join('\n'),
          links: [],
          subtasks: []
        },
        {
          key: 'CORE-403',
          summary: 'Add Prometheus SLO dashboard for token revocation burn rate',
          status: 'Done',
          statusCategory: 'Done',
          priority: 'Medium',
          assignee: 'Sora Sato',
          storyPoints: 2,
          createdAt: '2026-11-21T10:00:00Z',
          addedToSprintAt: '2026-11-22T12:00:00Z',
          updatedAt: '2026-12-03T11:30:00Z',
          specId: null,
          description: [
            '## Acceptance Criteria',
            '- [x] Alert triggers if revocation p95 exceeds 100ms for 5 minutes.'
          ].join('\n'),
          links: [],
          subtasks: []
        }
      ],
      initialHistory: [
        {
          storageKey: 'snapshot:CORE:1796216400000',
          projectKey: 'CORE',
          releaseName: 'Auth Platform v4.3.0',
          evaluatedAt: '2026-12-02T14:00:00Z',
          verdict: 'CONDITIONAL_GO',
          riskScore: 32,
          metrics: { activeCycles: 0, totalFindings: 2, scopeCreepPct: 0 }
        }
      ]
    }
  };
}
