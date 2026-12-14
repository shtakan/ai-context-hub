#!/usr/bin/env node
/**
 * Build a Tauri v2 static updater manifest (latest.json) for the hub NSIS
 * channel.
 *
 * Usage:
 *   node tools/make-latest-json.mjs \
 *     --version 0.1.1 \
 *     --notes "What changed" \
 *     --url "https://example.com/ai-context-hub/AI%20Context%20Hub_0.1.1_x64-setup.exe" \
 *     --signature-file "src-tauri/target/release/bundle/nsis/AI Context Hub_0.1.1_x64-setup.exe.sig" \
 *     --out latest.json
 *
 * HTTPS is required. Plain HTTP is accepted only for 127.0.0.1/localhost with
 * --allow-local-http (local updater tests; never publish such a manifest).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_TARGETS = ['windows-x86_64-nsis', 'windows-x86_64'];

function fail(message) {
  console.error('error: ' + message);
  process.exit(1);
}

function usage() {
  console.log(`Usage: node tools/make-latest-json.mjs --version <semver> --url <https-url> \\
  --signature-file <file.sig> --out <latest.json> [--notes <text>] [--pub-date <ISO>] \\
  [--targets windows-x86_64-nsis,windows-x86_64] [--allow-local-http]

Writes a Tauri v2 static updater manifest. The signature is read from the .sig
file produced by "tauri build" (or "tauri signer sign --app-version <version>").`);
}

function parseArgs(argv) {
  const args = { targets: DEFAULT_TARGETS };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (!flag.startsWith('--')) fail('unexpected argument: ' + flag);
    const name = flag.slice(2);
    if (name === 'help') { args.help = true; continue; }
    if (name === 'allow-local-http') { args.allowLocalHttp = true; continue; }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) fail('missing value for ' + flag);
    i += 1;
    if (name === 'version') args.version = value;
    else if (name === 'notes') args.notes = value;
    else if (name === 'url') args.url = value;
    else if (name === 'signature-file') args.signatureFile = value;
    else if (name === 'out') args.out = value;
    else if (name === 'pub-date') args.pubDate = value;
    else if (name === 'targets') args.targets = value.split(',').map((item) => item.trim()).filter(Boolean);
    else fail('unknown option: ' + flag);
  }
  return args;
}

export function normalizeChannelUrl(raw, allowLocalHttp) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('invalid --url: ' + raw);
  }
  if (url.protocol === 'https:') return url.toString();
  if (allowLocalHttp && url.protocol === 'http:' &&
      (url.hostname === '127.0.0.1' || url.hostname === 'localhost')) {
    return url.toString();
  }
  throw new Error('update URL must use https:// (http://127.0.0.1/localhost requires --allow-local-http)');
}

export function validateVersion(version) {
  if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(String(version || ''))) {
    throw new Error('--version must be a semver string, got: ' + version);
  }
  return String(version);
}

export function readSignature(file) {
  if (!file) throw new Error('--signature-file is required');
  const signature = fs.readFileSync(file, 'utf8').replace(/\r?\n/g, '').trim();
  if (!signature) throw new Error('signature file is empty: ' + file);
  const decoded = Buffer.from(signature, 'base64').toString('utf8');
  if (!decoded.includes('untrusted comment:') || !decoded.includes('trusted comment:')) {
    throw new Error('signature file does not look like a Tauri/minisign signature: ' + file);
  }
  return signature;
}

export function buildManifest({ version, notes, url, signature, pubDate, targets }) {
  if (!Array.isArray(targets) || targets.length === 0) throw new Error('at least one target is required');
  const date = pubDate ? new Date(pubDate) : new Date();
  if (Number.isNaN(date.getTime())) throw new Error('invalid --pub-date: ' + pubDate);
  const platforms = {};
  for (const target of targets) {
    platforms[target] = { signature, url };
  }
  return {
    version,
    notes: notes || '',
    pub_date: date.toISOString(),
    platforms
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    usage();
    return;
  }
  if (!args.out) fail('--out is required');
  try {
    const version = validateVersion(args.version);
    const url = normalizeChannelUrl(args.url, args.allowLocalHttp);
    const signature = readSignature(args.signatureFile);
    const manifest = buildManifest({
      version,
      notes: args.notes,
      url,
      signature,
      pubDate: args.pubDate,
      targets: args.targets
    });
    const out = path.resolve(args.out);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify(manifest, null, 2) + '\n');
    console.log('wrote ' + out + ' (version=' + manifest.version + ', targets=' +
      Object.keys(manifest.platforms).join(',') + ', url=' + manifest.platforms[args.targets[0]].url + ')');
  } catch (error) {
    fail(error.message);
  }
}

const isEntry = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntry) main();
