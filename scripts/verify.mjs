import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import process from 'node:process';

const binary = (name) => resolve('node_modules/.bin', name);
const checks = [
  ['lint', binary('eslint'), ['.', '--max-warnings', '0']],
  ['format:check', binary('prettier'), ['--check', '.']],
  [
    'test:server',
    process.execPath,
    ['--test', '--test-concurrency=2', 'test/server/**/*.test.js'],
  ],
  ['test:electron', process.execPath, ['--test', 'test/electron/**/*.test.js']],
  ['test:renderer', binary('vitest'), ['run', 'test/renderer']],
  ['check:sfc', process.execPath, ['scripts/check-sfc.mjs']],
];

// Each check runs in order so failures stop the pipeline and reach CI.
for (const [name, command, args] of checks) {
  process.stdout.write(`\nRunning ${name}\n`);
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.error) {
    process.stderr.write(`Could not start ${name}: ${result.error.message}\n`);
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}
