#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { createLicenseToken, parseToken } = require('../electron/license.cjs');

const ROOT = path.resolve(__dirname, '..');

function arg(name, fallback = '') {
  const prefix = `--${name}=`;
  const inline = process.argv.find((item) => item.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = process.argv.indexOf(`--${name}`);
  if (index >= 0 && index + 1 < process.argv.length) return process.argv[index + 1];
  return fallback;
}

function usage() {
  console.log([
    'Usage:',
    '  node scripts/generate-license.cjs --machine HZC-XXXX-XXXX-XXXX-XXXX-XXXX --customer "Customer" --days 365',
    '  node scripts/generate-license.cjs --machine HZC-XXXX-XXXX-XXXX-XXXX-XXXX --customer "Customer" --expires 2027-08-04',
    '',
    'Options:',
    '  --private <path>   Private key path. Default: license.private.pem',
    '  --license-id <id>  Optional license id. Default: HZ-YYYYMMDD-random',
  ].join('\n'));
}

function isoDateAfterDays(days) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function compactMachineCode(value) {
  return String(value || '').trim().toUpperCase();
}

function main() {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    usage();
    return;
  }

  const machineCode = compactMachineCode(arg('machine'));
  const customer = String(arg('customer', 'Customer')).trim();
  const privateKeyPath = path.resolve(ROOT, arg('private', 'license.private.pem'));
  const expiresAt = arg('expires') || isoDateAfterDays(Math.max(1, Number(arg('days', '365')) || 365));
  const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const licenseId = arg('license-id', `HZ-${today}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`);

  if (!/^HZC-[A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{4}$/.test(machineCode)) {
    console.error('[license:issue] --machine must look like HZC-ABCD-EFGH-IJKL-MNOP-QRST');
    process.exit(1);
  }
  if (!fs.existsSync(privateKeyPath)) {
    console.error(`[license:issue] private key missing: ${path.relative(ROOT, privateKeyPath)}`);
    console.error('Run: npm run license:keys');
    process.exit(1);
  }

  const token = createLicenseToken({
    licenseId,
    customer,
    machineCode,
    expiresAt,
  }, privateKeyPath);
  const parsed = parseToken(token);

  console.log('[license:issue] activation code generated');
  console.log(`  licenseId : ${parsed.payload.licenseId}`);
  console.log(`  customer  : ${parsed.payload.customer}`);
  console.log(`  machine   : ${parsed.payload.machineCode}`);
  console.log(`  expiresAt : ${parsed.payload.expiresAt}`);
  console.log('');
  console.log(token);
}

main();
