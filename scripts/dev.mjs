// One command for local development:
//   1. creates .env on first run
//   2. starts the embedded PostgreSQL server
//   3. applies database migrations and generates the Prisma client
//   4. runs the API and the web app with live reload
import { spawn, spawnSync } from 'node:child_process';
import { ensureEnv, rootDir } from './lib/env.mjs';
import { startPostgres } from './lib/postgres.mjs';

const isWindows = process.platform === 'win32';
const colors = { api: '\x1b[36m', web: '\x1b[35m' };
const reset = '\x1b[0m';

function runOnce(label, command) {
  console.log(`[setup] ${label}...`);
  const result = spawnSync(command, { cwd: rootDir, shell: true, stdio: 'inherit' });
  if (result.status !== 0) {
    throw new Error(`${label} failed (exit code ${result.status}).`);
  }
}

function runLongLived(name, command) {
  const child = spawn(command, { cwd: rootDir, shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const prefix = `${colors[name] ?? ''}[${name}]${reset} `;
  const forward = (stream, target) => {
    let buffer = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) target.write(`${prefix}${line}\n`);
    });
    stream.on('end', () => {
      if (buffer) target.write(`${prefix}${buffer}\n`);
    });
  };
  forward(child.stdout, process.stdout);
  forward(child.stderr, process.stderr);
  return child;
}

function killTree(child) {
  if (!child.pid || child.exitCode !== null) return;
  if (isWindows) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    child.kill('SIGTERM');
  }
}

ensureEnv();
const db = await startPostgres();
const children = [];
let shuttingDown = false;

async function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log('\n[dev] Shutting down...');
  for (const child of children) killTree(child);
  await db.stop().catch((error) => console.error('[db] Stop failed:', error.message));
  process.exit(code);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

try {
  runOnce('Applying database migrations', 'npm run migrate:deploy -w @damp/api --silent');
  runOnce('Generating database client', 'npm run generate -w @damp/api --silent');
} catch (error) {
  console.error(`[setup] ${error.message}`);
  await shutdown(1);
}

console.log('[dev] Starting API (http://localhost:%s) and web app...', process.env.API_PORT);
for (const [name, command] of [
  ['api', 'npm run dev -w @damp/api --silent'],
  ['web', 'npm run dev -w @damp/web --silent'],
]) {
  const child = runLongLived(name, command);
  child.on('exit', (code) => {
    if (!shuttingDown) {
      console.error(`[dev] ${name} stopped unexpectedly (exit code ${code}).`);
      shutdown(code ?? 1);
    }
  });
  children.push(child);
}
