'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const LICENSE_SCHEMA = 'hz-wireless-canvas-license';
const LICENSE_VERSION = 1;
const APP_ID = 'cn.hz.wireless-canvas';
const TOKEN_PREFIX = 'HZC1';

function base64url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function fromBase64url(value) {
  const text = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = text.length % 4 ? '='.repeat(4 - (text.length % 4)) : '';
  return Buffer.from(text + pad, 'base64');
}

function normalizeText(value) {
  return String(value || '').trim().replace(/\s+/g, ' ');
}

function runQuiet(command, args, timeout = 2500) {
  try {
    const result = spawnSync(command, args, {
      encoding: 'utf8',
      timeout,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (result.error || result.status !== 0) return '';
    return normalizeText(result.stdout || result.stderr || '');
  } catch (_) {
    return '';
  }
}

function readWindowsMachineGuid() {
  if (process.platform !== 'win32') return '';
  const out = runQuiet('reg', [
    'query',
    'HKLM\\SOFTWARE\\Microsoft\\Cryptography',
    '/v',
    'MachineGuid',
  ]);
  const match = out.match(/MachineGuid\s+REG_\w+\s+([^\s]+)/i);
  return match ? normalizeText(match[1]) : '';
}

function readCimProperty(className, propertyName) {
  if (process.platform !== 'win32') return '';
  const command = `try { (Get-CimInstance ${className} -ErrorAction Stop).${propertyName} } catch { '' }`;
  return runQuiet('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command]);
}

function collectMachineParts() {
  const parts = {
    platform: process.platform,
    arch: process.arch,
    hostname: normalizeText(os.hostname()),
    machineGuid: readWindowsMachineGuid(),
    systemUuid: readCimProperty('Win32_ComputerSystemProduct', 'UUID'),
    baseBoardSerial: readCimProperty('Win32_BaseBoard', 'SerialNumber'),
    biosSerial: readCimProperty('Win32_BIOS', 'SerialNumber'),
  };
  return Object.fromEntries(
    Object.entries(parts).map(([key, value]) => [key, normalizeText(value).toLowerCase()]),
  );
}

function machineHashFromParts(parts) {
  const stable = [
    APP_ID,
    parts.platform,
    parts.arch,
    parts.machineGuid,
    parts.systemUuid,
    parts.baseBoardSerial,
    parts.biosSerial,
    parts.hostname,
  ].join('\n');
  return crypto.createHash('sha256').update(stable, 'utf8').digest();
}

function base32(buffer) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += alphabet[(value << (5 - bits)) & 31];
  return output;
}

function formatMachineCode(hash) {
  const body = base32(hash).slice(0, 20);
  return `HZC-${body.match(/.{1,4}/g).join('-')}`;
}

function getMachineInfo() {
  const parts = collectMachineParts();
  const hash = machineHashFromParts(parts);
  return {
    appId: APP_ID,
    machineCode: formatMachineCode(hash),
    fingerprintHash: hash.toString('hex'),
    partsAvailable: Object.values(parts).filter(Boolean).length,
  };
}

function normalizeToken(token) {
  const cleaned = String(token || '').replace(/[^A-Za-z0-9_.-]+/g, '');
  const start = cleaned.indexOf(`${TOKEN_PREFIX}.`);
  const candidate = start >= 0 ? cleaned.slice(start) : cleaned;
  const parts = candidate.split('.');
  if (parts.length > 3 && parts[0] === TOKEN_PREFIX) {
    return parts.slice(0, 3).join('.');
  }
  return candidate;
}

function safeLicensePayload(payload) {
  if (!payload || typeof payload !== 'object') return null;
  return {
    licenseId: payload.licenseId || '',
    customer: payload.customer || '',
    issuedAt: payload.issuedAt || '',
    expiresAt: payload.expiresAt || '',
    machineCode: payload.machineCode || '',
    features: Array.isArray(payload.features) ? payload.features : [],
  };
}

function readPublicKey(publicKeyPath) {
  if (!publicKeyPath || !fs.existsSync(publicKeyPath)) {
    throw new Error('License public key is missing.');
  }
  return fs.readFileSync(publicKeyPath, 'utf8');
}

function parseToken(token) {
  const normalized = normalizeToken(token);
  const parts = normalized.split('.');
  if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX) {
    throw new Error('Activation code format is invalid.');
  }
  let payload;
  try {
    payload = JSON.parse(fromBase64url(parts[1]).toString('utf8'));
  } catch (error) {
    const diagnostic = `length=${normalized.length}, parts=${parts.length}, payloadLength=${parts[1]?.length || 0}, signatureLength=${parts[2]?.length || 0}`;
    const err = new Error(`Activation code is damaged (${diagnostic}). Please copy the full code again without extra characters.`);
    err.cause = error;
    throw err;
  }
  const signature = fromBase64url(parts[2]);
  return { normalized, payloadPart: parts[1], payload, signature };
}

function verifyToken(token, publicKeyPath, machineInfo = getMachineInfo(), now = new Date()) {
  const publicKey = readPublicKey(publicKeyPath);
  const parsed = parseToken(token);
  const ok = crypto.verify(
    null,
    Buffer.from(parsed.payloadPart, 'utf8'),
    publicKey,
    parsed.signature,
  );
  if (!ok) throw new Error('Activation signature is invalid.');

  const payload = parsed.payload;
  if (payload.schema !== LICENSE_SCHEMA || Number(payload.version) !== LICENSE_VERSION) {
    throw new Error('Activation code schema is not supported.');
  }
  if (payload.appId !== APP_ID) {
    throw new Error('Activation code is for another app.');
  }
  if (String(payload.machineCode || '').toUpperCase() !== machineInfo.machineCode) {
    throw new Error('Activation code does not match this computer.');
  }
  if (payload.expiresAt) {
    const expires = new Date(`${payload.expiresAt}T23:59:59.999Z`);
    if (!Number.isFinite(expires.getTime()) || expires < now) {
      throw new Error('Activation code has expired.');
    }
  }

  return {
    valid: true,
    token: parsed.normalized,
    payload,
    machineInfo,
  };
}

function readStoredLicense(licensePath) {
  try {
    if (!fs.existsSync(licensePath)) return null;
    const data = JSON.parse(fs.readFileSync(licensePath, 'utf8'));
    return data && typeof data.token === 'string' ? data : null;
  } catch (_) {
    return null;
  }
}

function statusFromError(error, machineInfo, licensePath) {
  return {
    valid: false,
    message: error && error.message ? error.message : String(error || 'Activation required.'),
    machineInfo,
    machineCode: machineInfo.machineCode,
    licensePath,
    license: null,
  };
}

function getLocalLicenseStatus(options) {
  const machineInfo = getMachineInfo();
  const stored = readStoredLicense(options.licensePath);
  if (!stored) {
    return statusFromError(new Error('This computer is not activated.'), machineInfo, options.licensePath);
  }
  try {
    const verified = verifyToken(stored.token, options.publicKeyPath, machineInfo);
    return {
      valid: true,
      message: 'Activated.',
      machineInfo,
      machineCode: machineInfo.machineCode,
      licensePath: options.licensePath,
      license: safeLicensePayload(verified.payload),
    };
  } catch (error) {
    return statusFromError(error, machineInfo, options.licensePath);
  }
}

function activateLicense(token, options) {
  const verified = verifyToken(token, options.publicKeyPath, getMachineInfo());
  fs.mkdirSync(path.dirname(options.licensePath), { recursive: true });
  const record = {
    schema: 'hz-wireless-canvas-local-activation',
    version: 1,
    token: verified.token,
    activatedAt: new Date().toISOString(),
    machineCode: verified.machineInfo.machineCode,
  };
  fs.writeFileSync(options.licensePath, JSON.stringify(record, null, 2), 'utf8');
  return getLocalLicenseStatus(options);
}

function deactivateLicense(options) {
  try {
    fs.rmSync(options.licensePath, { force: true });
  } catch (_) {}
  return getLocalLicenseStatus(options);
}

function createLicenseToken(payload, privateKeyPath) {
  const privateKey = fs.readFileSync(privateKeyPath, 'utf8');
  const fullPayload = {
    schema: LICENSE_SCHEMA,
    version: LICENSE_VERSION,
    appId: APP_ID,
    issuedAt: new Date().toISOString().slice(0, 10),
    features: ['canvas'],
    ...payload,
  };
  const payloadPart = base64url(JSON.stringify(fullPayload));
  const signature = crypto.sign(null, Buffer.from(payloadPart, 'utf8'), privateKey);
  return `${TOKEN_PREFIX}.${payloadPart}.${base64url(signature)}`;
}

module.exports = {
  APP_ID,
  LICENSE_SCHEMA,
  LICENSE_VERSION,
  TOKEN_PREFIX,
  activateLicense,
  createLicenseToken,
  deactivateLicense,
  getLocalLicenseStatus,
  getMachineInfo,
  parseToken,
  verifyToken,
};
