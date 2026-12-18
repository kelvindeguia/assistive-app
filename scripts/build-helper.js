const { spawnSync } = require('node:child_process');
const path = require('node:path');

const result = spawnSync(
  process.env.GO_EXECUTABLE || 'go',
  ['build', '-trimpath', '-ldflags=-s -w', '-o', 'build/window-helper.exe', 'native/window-helper.go', 'native/shell-windows.go', 'native/quick-actions-windows.go'],
  {
    cwd: path.resolve(__dirname, '..'),
    env: { ...process.env, GOOS: 'windows', GOARCH: 'amd64', CGO_ENABLED: '0' },
    stdio: 'inherit',
  },
);
if (result.error) {
  console.error(result.error.message);
}
process.exitCode = result.status ?? 1;
