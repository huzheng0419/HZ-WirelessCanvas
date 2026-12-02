const { createWriteStream } = require('node:fs');
const { rename, rm } = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const { pipeline } = require('node:stream/promises');

const MAX_CONCURRENT_DOWNLOADS = 3;
const waiting = [];
let active = 0;

async function withAssetDownload(download) {
  if (active < MAX_CONCURRENT_DOWNLOADS) active += 1;
  else await new Promise((resolve) => waiting.push(resolve));
  try {
    return await download();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else active -= 1;
  }
}

async function writeAssetAtomically(target, write) {
  const temp = `${target}.${randomUUID()}.part`;
  try {
    await write(temp);
    await rename(temp, target);
  } finally {
    await rm(temp, { force: true });
  }
}

async function streamAssetResponse(response, target) {
  if (!response.body) throw new Error('远端资源没有响应内容');
  await writeAssetAtomically(target, (temp) => pipeline(response.body, createWriteStream(temp, { flags: 'wx' })));
}

module.exports = { streamAssetResponse, withAssetDownload, writeAssetAtomically };
