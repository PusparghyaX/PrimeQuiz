import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [, , mode, ...rest] = process.argv;

function ensureWorkspaceDeps(dir) {
  const pkgPath = path.resolve(dir, 'package.json');
  const lockPath = path.resolve(dir, 'package-lock.json');
  const nmPath = path.resolve(dir, 'node_modules');
  const stampPath = path.resolve(nmPath, '.package-lock.json');

  let needsInstall = !fs.existsSync(nmPath);
  if (!needsInstall && fs.existsSync(stampPath)) {
    const stampMtime = fs.statSync(stampPath).mtimeMs;
    if (fs.existsSync(pkgPath) && fs.statSync(pkgPath).mtimeMs > stampMtime) {
      needsInstall = true;
    }
    if (fs.existsSync(lockPath) && fs.statSync(lockPath).mtimeMs > stampMtime) {
      needsInstall = true;
    }
  }

  if (needsInstall) {
    const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const res = spawnSync(npmCmd, ['--prefix', dir, 'install'], {
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });
    if (res.status !== 0) process.exit(res.status ?? 1);
  }
}

if (mode === 'prepare-deps') {
  for (const dir of ['worker', 'teacher', 'student']) {
    ensureWorkspaceDeps(dir);
  }
  process.exit(0);
}

if (mode === 'prepare-dev') {
  for (const dir of ['worker', 'teacher', 'student']) {
    ensureWorkspaceDeps(dir);
  }
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  if (!fs.existsSync('teacher/dist/index.html')) {
    const res = spawnSync(npmCmd, ['--prefix', 'teacher', 'run', 'build'], {
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });
    if (res.status !== 0) process.exit(res.status ?? 1);
  }
  if (!fs.existsSync('student/dist/index.html')) {
    const res = spawnSync(npmCmd, ['--prefix', 'student', 'run', 'build'], {
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });
    if (res.status !== 0) process.exit(res.status ?? 1);
  }
  process.exit(0);
}

if (mode === 'exec') {
  const [workspace, binName, ...args] = rest;
  if (!workspace || !binName) {
    console.error('Usage: node scripts/run-bin.mjs exec <workspace> <bin> [...args]');
    process.exit(1);
  }
  const binExt = process.platform === 'win32' ? `${binName}.cmd` : binName;
  const binPath = path.resolve(workspace, 'node_modules/.bin', binExt);
  if (!fs.existsSync(binPath)) {
    console.error(`Missing binary: ${binPath}`);
    process.exit(1);
  }
  const res = spawnSync(binPath, args, {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  process.exit(res.status ?? 1);
}

console.error(`Unknown mode: ${mode || '(none)'}`);
process.exit(1);
