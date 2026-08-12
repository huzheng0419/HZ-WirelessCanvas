const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const [name, cwd, command, ...args] = process.argv.slice(2);

if (!name || !cwd || !command) {
  console.error('Usage: node start-service.cjs <name> <cwd> <command> [args...]');
  process.exit(2);
}

const projectRoot = path.resolve(__dirname, '..');
const logDir = path.join(projectRoot, 'tmp');
fs.mkdirSync(logDir, { recursive: true });

const out = fs.openSync(path.join(logDir, `${name}.out.log`), 'a');
const err = fs.openSync(path.join(logDir, `${name}.err.log`), 'a');

const child = spawn(command, args, {
  cwd,
  detached: true,
  windowsHide: true,
  stdio: ['ignore', out, err],
  env: { ...process.env },
});

child.unref();
console.log(`${name} process started: PID ${child.pid}`);
