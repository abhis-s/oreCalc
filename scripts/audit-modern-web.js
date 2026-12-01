const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const projectRoot = path.resolve(__dirname, '..');
const TARGET_DIRS = ['css', 'legal', 'js', 'server', 'scripts', 'partials'];
const warnOnly = process.argv.includes('--warn-only');

function resolveBinary() {
    const binName = process.platform === 'win32' ? 'modern-web-guidance.cmd' : 'modern-web-guidance';
    const localBin = path.join(projectRoot, 'node_modules', '.bin', binName);
    if (!fs.existsSync(localBin)) {
        console.error('[ERROR] modern-web-guidance binary not found in node_modules/.bin. Run pnpm install first.');
        process.exit(1);
    }
    return localBin;
}

function parseScanOutput(rawOutput, dir) {
    const start = rawOutput.indexOf('{');
    const end = rawOutput.lastIndexOf('}');
    if (start === -1 || end === -1 || end < start) {
        throw new Error(`Unexpected non-JSON output while scanning ${dir}`);
    }
    return JSON.parse(rawOutput.slice(start, end + 1));
}

function runAudit() {
    console.log('--- Modern Web Guidance Legacy Pattern Audit ---');
    const binPath = resolveBinary();
    const env = { ...process.env, DISABLE_TELEMETRY: '1' };

    let totalScanned = 0;
    let totalFindings = 0;
    const allFindings = [];

    for (const dir of TARGET_DIRS) {
        const absDir = path.join(projectRoot, dir);
        if (!fs.existsSync(absDir)) {
            continue;
        }

        const stdout = execFileSync(binPath, ['legacy-scan', dir, '--json'], {
            cwd: projectRoot,
            env,
            encoding: 'utf8',
            maxBuffer: 20 * 1024 * 1024
        });

        const report = parseScanOutput(stdout, dir);
        const scanned = Number(report.scannedFileCount) || 0;
        const count = Number(report.totalFindings) || 0;
        totalScanned += scanned;
        totalFindings += count;

        if (count === 0) {
            console.log(`[OK] ${dir}/ (${scanned} files): 0 findings`);
            continue;
        }

        const marker = warnOnly ? '[WARN]' : '[ERROR]';
        console.log(`${marker} ${dir}/ (${scanned} files): ${count} finding(s)`);
        for (const guide of report.guides || []) {
            for (const rule of guide.rules || []) {
                for (const finding of rule.findings || []) {
                    const entry = `${dir}/${finding.file}:${finding.line} [${rule.ruleId}] ${finding.message}`;
                    allFindings.push(entry);
                    console.log(`  - ${entry}`);
                }
            }
        }
    }

    if (totalFindings === 0) {
        console.log(`[SUCCESS] Modern Web Guidance audit passed cleanly (${totalScanned} files scanned, 0 findings).`);
        return;
    }

    if (warnOnly) {
        console.log(`[WARN] Modern Web Guidance audit completed with ${allFindings.length} advisory finding(s) (--warn-only).`);
        return;
    }

    console.error(`[ERROR] Modern Web Guidance audit failed with ${allFindings.length} finding(s).`);
    process.exit(1);
}

runAudit();
