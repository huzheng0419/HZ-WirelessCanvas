#!/usr/bin/env node
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PRIVATE_KEY_PATH = path.join(ROOT, 'license.private.pem');
const PUBLIC_KEY_PATH = path.join(ROOT, 'electron', 'license-public.pem');
const force = process.argv.includes('--force');

function writeFileOnce(filePath, text, mode) {
  if (fs.existsSync(filePath) && !force) {
    console.error(`[license:keys] exists: ${path.relative(ROOT, filePath)} (use --force to replace)`);
    process.exit(1);
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, text, { encoding: 'utf8', mode });
}

const pair = crypto.generateKeyPairSync('ed25519');
const privatePem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' });
const publicPem = pair.publicKey.export({ type: 'spki', format: 'pem' });

writeFileOnce(PRIVATE_KEY_PATH, privatePem, 0o600);
writeFileOnce(PUBLIC_KEY_PATH, publicPem, 0o644);

console.log('[license:keys] generated');
console.log(`  private: ${path.relative(ROOT, PRIVATE_KEY_PATH)} (keep this secret; not packaged)`);
console.log(`  public : ${path.relative(ROOT, PUBLIC_KEY_PATH)} (packaged with the app)`);
