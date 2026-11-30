import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  lstatSync, mkdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync,
} from 'node:fs';
import { fileURLToPath } from 'node:url';

const [platform, ...args] = process.argv.slice(2);
const active = 'node_modules';
const backup = 'node_modules.switch-backup';
const lock = '.os-switch-lock';
const cachePlatform = '.os-switch-platform';
const stamp = '.os-switch.json';
const platforms = ['windows', 'linux'];
const parked = Object.fromEntries(platforms.map((os) => [os, `node_modules.${os}`]));

function entry(path) {
  return lstatSync(path, { throwIfNoEntry: false });
}

function directory(path) {
  const found = entry(path);
  if (found && !found.isDirectory()) {
    throw new Error(`${path} must be a real directory.`);
  }
  return Boolean(found);
}

function readLocalFile(path) {
  const found = entry(path);
  if (!found) return undefined;
  if (!found.isFile()) throw new Error(`${path} must be a regular file.`);
  return readFileSync(path, 'utf8');
}

function metadata(path) {
  const contents = readLocalFile(`${path}/${stamp}`);
  return contents === undefined ? undefined : JSON.parse(contents);
}

function install(expected) {
  const hadDependencies = directory(active);
  if (hadDependencies) renameSync(active, backup);

  try {
    const result = platform === 'windows'
      ? spawnSync('cmd.exe', ['/d', '/s', '/c', 'npm ci'], { stdio: 'inherit' })
      : spawnSync('npm', ['ci'], { stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`npm ci failed (${result.signal ?? result.status}).`);
    mkdirSync(active, { recursive: true });
    writeFileSync(`${active}/${stamp}`, JSON.stringify(expected));
  } catch (error) {
    if (directory(active)) rmSync(active, { recursive: true });
    if (hadDependencies) renameSync(backup, active);
    throw error;
  }

  if (hadDependencies) rmSync(backup, { recursive: true });
}

function switchPlatform(adopt) {
  if (entry(backup)) {
    throw new Error(`Found ${backup} from an interrupted run; see LINUX-SETUP.md before continuing.`);
  }
  const expected = {
    platform,
    node: process.versions.node,
    arch: process.arch,
    lockHash: createHash('sha256').update(readFileSync('package-lock.json')).digest('hex'),
  };

  for (const os of platforms) {
    if (directory(parked[os]) && metadata(parked[os])?.platform !== os) {
      throw new Error(`Cannot verify ownership of ${parked[os]}.`);
    }
  }

  let current = directory(active) ? metadata(active) : undefined;
  if (adopt && (!directory(active) || current)) {
    throw new Error('Adoption requires an existing, unmarked node_modules directory.');
  }
  const owner = current === undefined ? adopt : current?.platform;
  if (directory(active) && !platforms.includes(owner)) {
    throw new Error('Cannot verify ownership of node_modules. Identify its OS with the adoption option in LINUX-SETUP.md.');
  }
  if (owner && entry(parked[owner])) {
    throw new Error(`Both node_modules and ${parked[owner]} belong to ${owner}; resolve the conflict first.`);
  }

  if (readLocalFile(cachePlatform) !== platform) {
    const caches = ['.next', 'out'].filter(directory);
    const typeScriptCache = entry('tsconfig.tsbuildinfo');
    if (typeScriptCache && !typeScriptCache.isFile()) {
      throw new Error('tsconfig.tsbuildinfo must be a regular file.');
    }
    for (const path of caches) rmSync(path, { recursive: true });
    if (typeScriptCache) rmSync('tsconfig.tsbuildinfo');
  }

  if (adopt) {
    current = { platform: adopt };
    writeFileSync(`${active}/${stamp}`, JSON.stringify(current), { flag: 'wx' });
  }
  if (owner !== platform) {
    if (owner) renameSync(active, parked[owner]);
    if (directory(parked[platform])) renameSync(parked[platform], active);
    current = directory(active) ? metadata(active) : undefined;
  }

  if (Object.keys(expected).every((key) => current?.[key] === expected[key])) {
    console.log(`Reusing ${platform} node_modules.`);
  } else {
    install(expected);
  }
  writeFileSync(cachePlatform, platform);
}

try {
  const host = { win32: 'windows', linux: 'linux' }[process.platform];
  if (!host || platform !== host) throw new Error(`This entry point is for ${platform}, current OS is ${process.platform}.`);
  if (args.length && (args.length !== 2 || args[0] !== '--adopt-existing' || !platforms.includes(args[1]))) {
    throw new Error('Usage: switch-os [--adopt-existing windows|linux]');
  }
  process.chdir(fileURLToPath(new URL('../', import.meta.url)));
  mkdirSync(lock);
  try {
    switchPlatform(args[1]);
  } finally {
    rmdirSync(lock);
  }
} catch (error) {
  console.error(`OS switch: ${error.message}`);
  process.exitCode = 1;
}
