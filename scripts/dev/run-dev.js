const { execFileSync, spawn } = require('child_process');
const path = require('path');

const args = process.argv.slice(2);
const noBrowser = args.includes('--no-browser') ||
                  args.includes('--no-open') ||
                  process.env.npm_config_browser === 'false' ||
                  process.env.npm_config_no_browser === 'true';

// Run prerequisite tasks synchronously
try {
    execFileSync(process.execPath, [path.join(__dirname, '../fetch-billing-costs.js')], { stdio: 'inherit' });
} catch (error) {
    console.error('[Dev Runner] Failed to initialize dev prerequisites:', error.message);
    process.exit(1);
}

// Launch concurrently via Node so dev startup works identically on macOS, Linux, and Windows
const concurrentlyPkgPath = require.resolve('concurrently/package.json');
const concurrentlyBin = path.resolve(
    path.dirname(concurrentlyPkgPath),
    require(concurrentlyPkgPath).bin.concurrently
);

const devServerCmd = noBrowser
    ? `"${process.execPath}" -r dotenv/config scripts/dev/start-dev-server.js --no-browser`
    : 'pnpm:dev:server';

const concurrentlyArgs = [
    '--kill-others-on-fail',
    'pnpm:watch:sass',
    'pnpm:watch:js',
    devServerCmd
];

const child = spawn(process.execPath, [concurrentlyBin, ...concurrentlyArgs], {
    stdio: 'inherit',
    env: process.env
});

child.on('exit', (code) => {
    process.exit(code || 0);
});
