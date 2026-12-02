import { readdirSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const exts = new Set(['.js', '.mjs', '.cjs']);
const ignoreDirs = new Set(['node_modules', 'dist', '.git', 'android', 'ios', 'www', '.gradle', 'build']);

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (ignoreDirs.has(entry.name)) continue;
      walk(join(dir, entry.name), out);
    } else if (entry.isFile() && exts.has(extname(entry.name))) {
      out.push(join(dir, entry.name));
    }
  }
  return out;
}

const files = walk(root).sort();
let failed = 0;
for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], { stdio: 'inherit' });
  if (result.status !== 0) failed += 1;
}

if (failed > 0) {
  console.error(`Syntax check failed for ${failed} file(s).`);
  process.exit(1);
}
console.log(`Syntax OK: ${files.length} file(s).`);
