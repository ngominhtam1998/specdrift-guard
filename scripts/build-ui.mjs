/**
 * Syncs pure ESM engine modules from src/engine/ into static/dashboard/engine/
 * and mirrors static/dashboard/ into docs/ for instant GitHub Pages live preview.
 * Zero bundler required — 100% strict CSP compliant for Atlassian Forge Custom UI.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const engineSrc = path.join(rootDir, 'src', 'engine');
const dashboardDir = path.join(rootDir, 'static', 'dashboard');
const engineDest = path.join(dashboardDir, 'engine');
const docsDir = path.join(rootDir, 'docs');

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

// Clean & copy pure engine modules into static/dashboard/engine
fs.rmSync(engineDest, { recursive: true, force: true });
copyDir(engineSrc, engineDest);

// Mirror static/dashboard into docs/ for GitHub Pages
fs.rmSync(docsDir, { recursive: true, force: true });
copyDir(dashboardDir, docsDir);

console.log('PASS: Synced src/engine -> static/dashboard/engine and mirrored static/dashboard -> docs/');
