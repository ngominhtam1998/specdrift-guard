/**
 * Validates manifest.yml against Atlassian's official @forge/manifest FullValidationProcessor
 * and verifies every declared function export and resource directory exists.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validate } from '@forge/manifest';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(rootDir);

const result = await validate(false, path.join(rootDir, 'manifest.yml'));

const errors = result.errors || [];
const warnings = result.warnings || [];

if (warnings.length > 0) {
  console.log(`Manifest warnings (${warnings.length}):`);
  for (const w of warnings) {
    console.log(`  [WARN] ${w.message} (${w.reference || 'manifest'})`);
  }
}

if (!result.success || errors.length > 0) {
  console.error(`Manifest validation FAILED with ${errors.length} error(s):`);
  for (const e of errors) {
    console.error(`  [ERROR] ${e.message} (line ${e.line ?? '?'}, col ${e.column ?? '?'})`);
  }
  process.exit(1);
}

// Verify all declared function handlers exist as named exports in src/<file>.js
const manifest = result.manifestObject?.typedContent;
const funcs = manifest?.modules?.function || [];
const indexExports = await import(new URL('../src/index.js', import.meta.url));

for (const fn of funcs) {
  const [fileBase, exportName] = String(fn.handler).split('.');
  if (fileBase !== 'index' || typeof indexExports[exportName] !== 'function') {
    console.error(`Missing or non-function handler export "${fn.handler}" for function "${fn.key}"`);
    process.exit(1);
  }
}

// Verify declared resources exist with index.html
for (const res of manifest?.resources || []) {
  const resDir = path.join(rootDir, res.path);
  const entryHtml = path.join(resDir, 'index.html');
  if (!fs.existsSync(resDir) || !fs.existsSync(entryHtml)) {
    console.error(`Resource "${res.key}" path "${res.path}" must exist and contain index.html`);
    process.exit(1);
  }
}

console.log(
  `PASS: manifest.yml validated against official @forge/manifest schema (${funcs.length} functions, ${manifest?.modules?.action?.length || 0} Rovo actions, ${(manifest?.permissions?.scopes || []).length} scopes).`
);
