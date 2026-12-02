#!/usr/bin/env node
/**
 * Copies the static web app into ./www for Capacitor.
 * No bundling: the app runs as ES modules in the WebView.
 */
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'www');

const entries = ['index.html', 'src', 'styles', 'assets'];

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

for (const entry of entries) {
  const src = path.join(root, entry);
  if (!existsSync(src)) {
    console.warn(`Skipping missing: ${entry}`);
    continue;
  }
  cpSync(src, path.join(outDir, entry), { recursive: true });
}

console.log(`Capacitor web assets copied to ${outDir}`);
