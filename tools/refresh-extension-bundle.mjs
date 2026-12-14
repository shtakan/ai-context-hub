#!/usr/bin/env node
/**
 * Refresh the hub's extension bundle from the main extension build.
 *
 * Only `content.js` is copied; the rest of the hub bundle still comes from the
 * desktop build. The generated `pake-bundle.hub.js` is rebuilt and syntax
 * checked. Use --check to compare without writing.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEST = path.join(ROOT, 'ai-context-monitor', 'content.js');
const BUNDLE = path.join(ROOT, 'ai-context-monitor', 'pake-bundle.hub.js');
const BUILD = path.join(ROOT, 'tools', 'build-hub-bundle.mjs');

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const sourceArg = (() => {
  const i = args.indexOf('--source');
  if (i !== -1 && args[i + 1]) return args[i + 1];
  const positional = args.find((a) => !a.startsWith('--'));
  return positional || process.env.AI_CM_EXTENSION_DIST || '';
})();

const candidates = [
  sourceArg,
  path.resolve(ROOT, '..', 'ai-context-monitor-clean', 'dist'),
  path.resolve(ROOT, '..', '..', 'Prompts', 'ai-context-monitor-clean', 'dist')
].filter(Boolean);

const sourceDir = candidates.find((dir) => fs.existsSync(path.join(dir, 'content.js')));
if (!sourceDir) {
  console.error('FAIL  content.js not found. Pass --source <dist dir> or set AI_CM_EXTENSION_DIST.');
  process.exit(1);
}

const source = path.join(sourceDir, 'content.js');
const sourceBytes = fs.readFileSync(source);
const hash = (buf) => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 12);
const sourceHash = hash(sourceBytes);
const destBytes = fs.existsSync(DEST) ? fs.readFileSync(DEST) : null;
const destHash = destBytes ? hash(destBytes) : '(missing)';

console.log('source  ' + source + '  ' + sourceBytes.length + ' B  sha256=' + sourceHash);
console.log('dest    ' + path.relative(ROOT, DEST) + '  ' + (destBytes ? destBytes.length + ' B' : 'missing') + '  sha256=' + destHash);

if (sourceBytes.length < 100_000) {
  console.error('FAIL  source content.js looks too small');
  process.exit(1);
}

if (sourceHash === destHash) {
  console.log('OK    content.js is already current');
} else if (checkOnly) {
  console.log('DIFF  content.js would be updated (run without --check)');
  process.exitCode = 1;
} else {
  const temp = DEST + '.tmp-' + process.pid;
  fs.writeFileSync(temp, sourceBytes);
  fs.renameSync(temp, DEST);
  console.log('OK    content.js updated');
}

if (!checkOnly) {
  execFileSync(process.execPath, [BUILD], { cwd: ROOT, stdio: 'inherit' });
  execFileSync(process.execPath, ['--check', BUNDLE], { cwd: ROOT, stdio: 'inherit' });
  console.log('OK    bundle rebuilt and syntax checked: ' + (fs.statSync(BUNDLE).size / 1024 / 1024).toFixed(2) + ' MB');
}
