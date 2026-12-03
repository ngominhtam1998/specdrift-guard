/**
 * Lightweight, zero-dependency Atlassian Forge Custom UI Bridge wrapper.
 * Automatically uses Atlassian's injected `globalThis.__bridge.callBridge` inside Jira Cloud
 * and falls back cleanly to standalone interactive sandbox mode outside Forge iframes.
 */

export function isForgeEnvironment() {
  return Boolean(globalThis.__bridge && typeof globalThis.__bridge.callBridge === 'function');
}

export async function getForgeContext() {
  if (!isForgeEnvironment()) return null;
  try {
    return await globalThis.__bridge.callBridge('getContext');
  } catch {
    return null;
  }
}

export async function invokeForgeResolver(functionKey, payload = {}) {
  if (!isForgeEnvironment()) {
    throw new Error('Forge bridge unavailable in standalone sandbox mode.');
  }
  return globalThis.__bridge.callBridge('invoke', { functionKey, payload });
}
