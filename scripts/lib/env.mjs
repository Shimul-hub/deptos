import { createECDH, randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

export const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const envPath = path.join(rootDir, '.env');
const examplePath = path.join(rootDir, '.env.example');

const GENERATED = '__GENERATED__';
const DB_PASSWORD_REF = '__DB_PASSWORD__';
const KEY_LINE = /^([A-Z][A-Z0-9_]*)=(.*)$/;

const newSecret = () => randomBytes(32).toString('hex');

/** A Web Push (VAPID) key pair: P-256, both halves base64url as browsers expect. */
let vapid;
function vapidKeys() {
  if (!vapid) {
    const ecdh = createECDH('prime256v1');
    ecdh.generateKeys();
    vapid = {
      publicKey: ecdh.getPublicKey().toString('base64url'),
      privateKey: ecdh.getPrivateKey().toString('base64url'),
    };
  }
  return vapid;
}

/** Fills the placeholders of an .env.example value. */
function fill(value, dbPassword) {
  return value
    .replaceAll(DB_PASSWORD_REF, dbPassword)
    .replaceAll('__VAPID_PUBLIC__', value.includes('__VAPID_PUBLIC__') ? vapidKeys().publicKey : '')
    .replaceAll(
      '__VAPID_PRIVATE__',
      value.includes('__VAPID_PRIVATE__') ? vapidKeys().privateKey : '',
    )
    .replaceAll(GENERATED, newSecret());
}

/**
 * Makes sure `.env` exists and has every setting listed in `.env.example`.
 *
 * - First run: `.env` is created, with a fresh random secret for every
 *   `__GENERATED__` placeholder.
 * - Later runs: settings that were added to `.env.example` since then are
 *   appended. Existing lines are never changed.
 */
export function ensureEnv() {
  const exampleLines = readFileSync(examplePath, 'utf8').split(/\r?\n/);

  if (!existsSync(envPath)) {
    const dbPassword = newSecret();
    const content = exampleLines
      .filter((line) => !line.startsWith('#!'))
      .map((line) => {
        const match = KEY_LINE.exec(line);
        if (!match) return line;
        const [, key, value] = match;
        if (key === 'DB_PASSWORD') return `${key}=${dbPassword}`;
        return `${key}=${fill(value, dbPassword)}`;
      })
      .join('\n');
    writeFileSync(envPath, content.trimStart(), { mode: 0o600 });
    console.log('[setup] Created .env with generated local secrets.');
  } else {
    const existing = dotenv.parse(readFileSync(envPath, 'utf8'));
    const additions = [];
    for (const line of exampleLines) {
      const match = KEY_LINE.exec(line);
      if (!match) continue;
      const [, key, value] = match;
      if (key in existing) continue;
      additions.push(`${key}=${fill(value, existing.DB_PASSWORD ?? '')}`);
    }
    if (additions.length > 0) {
      appendFileSync(
        envPath,
        `\n# Added automatically from .env.example\n${additions.join('\n')}\n`,
      );
      console.log(`[setup] Added ${additions.length} new setting(s) to .env.`);
    }
  }

  dotenv.config({ path: envPath, quiet: true });
  return process.env;
}

export function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing ${name} in .env (see .env.example).`);
  }
  return value;
}
