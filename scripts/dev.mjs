#!/usr/bin/env node
/** Runs demo provider APIs (4100), the QCart server (4000) and the web app (3000) with the repo-root .env. */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (!fs.existsSync(path.join(root, '.env'))) console.warn('No .env found: running in SIMULATION mode with defaults. Copy .env.example to .env for Aevum Testnet.');
const procs = [
  ['providers', ['run', 'dev', '-w', 'apps/providers']],
  ['server', ['run', 'dev', '-w', 'apps/server']],
  ['web', ['run', 'dev', '-w', 'apps/web']],
].map(([name, args]) => {
  const p = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' });
  const tag = `[${name}]`.padEnd(12);
  p.stdout.on('data', (d) => process.stdout.write(d.toString().split('\n').filter(Boolean).map((l) => `${tag}${l}\n`).join('')));
  p.stderr.on('data', (d) => process.stderr.write(d.toString().split('\n').filter(Boolean).map((l) => `${tag}${l}\n`).join('')));
  return p;
});
console.log('\n  QCart → web http://localhost:3000 · API http://localhost:4000 · providers http://localhost:4100\n');
const stop = () => { procs.forEach((p) => p.kill()); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
