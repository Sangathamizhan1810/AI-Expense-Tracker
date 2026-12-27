/**
 * Syncs the repository's static/ directory into worker/public/static/
 * so Cloudflare Workers Static Assets serves /static/* directly at the edge
 * with zero Worker CPU overhead.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const workerDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(workerDir, '..');

const srcStatic = path.join(repoRoot, 'static');
const destPublic = path.join(workerDir, 'public');
const destStatic = path.join(destPublic, 'static');

if (!fs.existsSync(srcStatic)) {
  console.error(`[sync-assets] Source directory not found: ${srcStatic}`);
  process.exit(1);
}

fs.rmSync(destPublic, { recursive: true, force: true });
fs.mkdirSync(destStatic, { recursive: true });
fs.cpSync(srcStatic, destStatic, { recursive: true });

console.log(`[sync-assets] Synced ${srcStatic} -> ${destStatic}`);
