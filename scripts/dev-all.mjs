#!/usr/bin/env node
// Starts Local SQLite Server (port 3001) + Vite Dev Server (port 5173) together in ONE command!
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const isWin = process.platform === 'win32';

const localSrv = spawn(process.execPath, [path.join(rootDir, 'server', 'local-server.mjs')], {
  cwd: rootDir,
  stdio: 'inherit',
});

const viteBin = path.join(rootDir, 'node_modules', '.bin', isWin ? 'vite.cmd' : 'vite');
const viteSrv = spawn(isWin ? 'cmd.exe' : viteBin, isWin ? ['/c', viteBin] : [], {
  cwd: rootDir,
  stdio: 'inherit',
});

const killTree = (child) => {
  if (!child?.pid) return;
  if (isWin) {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    child.kill();
  }
};

const shutdown = () => {
  killTree(localSrv);
  killTree(viteSrv);
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
viteSrv.on('exit', (code) => {
  killTree(localSrv);
  process.exit(code ?? 0);
});
