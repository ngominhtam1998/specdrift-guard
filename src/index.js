/**
 * Atlassian Forge Root Entry Point (`src/index.js`).
 * Maps every handler key declared in `manifest.yml` to real Forge runtime exports.
 */

import { buildResolver } from './resolvers/index.js';
import { createRovoActions } from './rovo/actions.js';
import { createScheduledSweep } from './triggers/scheduledSweep.js';

const rovoActions = createRovoActions();

export const resolverHandler = buildResolver();
export const auditIssueDrift = rovoActions.auditIssueDrift;
export const analyzeReleaseGraph = rovoActions.analyzeReleaseGraph;
export const generateReleaseChecklist = rovoActions.generateReleaseChecklist;
export const snapshotReleaseGate = rovoActions.snapshotReleaseGate;
export const hourlyDriftSweep = createScheduledSweep();
