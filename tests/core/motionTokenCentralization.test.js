import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    MOTION_DURATION_INSTANT_MS,
    MOTION_DURATION_FAST_MS,
    MOTION_DURATION_EXIT_MS,
    MOTION_DURATION_BASE_MS,
    MOTION_DURATION_MODERATE_MS,
    MOTION_DURATION_SLOW_MS
} from '../../js/core/constants.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '../..');

function scanDir(dir, filter) {
    if (!fs.existsSync(dir)) return [];
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    let files = [];
    for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist') continue;
            files.push(...scanDir(fullPath, filter));
        } else if (filter(entry.name)) {
            files.push(fullPath);
        }
    }
    return files;
}

describe('Global Motion, Easing Curves & Animation Token Centralization', () => {

    const variablesScssPath = path.join(projectRoot, 'css/abstracts/_variables.scss');

    describe('Pillar 1: Zero Raw cubic-bezier Literals in Component & Page SCSS', () => {
        const scssFiles = scanDir(path.join(projectRoot, 'css'), f => f.endsWith('.scss'));
        const allowedFiles = new Set([
            path.normalize(variablesScssPath),
            path.normalize(path.join(projectRoot, 'css/base/_base.scss')),
            path.normalize(path.join(projectRoot, 'css/abstracts/_mixins.scss'))
        ]);

        test('ensures no component, layout, or page SCSS file contains raw cubic-bezier(...) literals', () => {
            const violations = [];

            for (const file of scssFiles) {
                const normalized = path.normalize(file);
                if (allowedFiles.has(normalized)) continue;

                const fileContent = fs.readFileSync(file, 'utf8');
                const lines = fileContent.split('\n');

                lines.forEach((line, idx) => {
                    const trimmed = line.trim();
                    if (trimmed.startsWith('//') || trimmed.startsWith('/*')) return;
                    if (trimmed.includes('cubic-bezier(')) {
                        const relPath = path.relative(projectRoot, file);
                        violations.push(`${relPath}:${idx + 1} -> ${trimmed}`);
                    }
                });
            }

            assert.equal(
                violations.length,
                0,
                `Found forbidden raw cubic-bezier(...) literals outside variables/base:\n${violations.join('\n')}`
            );
        });
    });

    describe('Pillar 2: JavaScript Constants & SCSS Parity Synchronization', () => {
        const scssVariablesContent = fs.readFileSync(variablesScssPath, 'utf8');

        test('synchronizes JS motion duration values exactly with SCSS $duration-* tokens', () => {
            const mapping = [
                { jsVal: MOTION_DURATION_INSTANT_MS, scssToken: '$duration-instant' },
                { jsVal: MOTION_DURATION_FAST_MS, scssToken: '$duration-fast' },
                { jsVal: MOTION_DURATION_EXIT_MS, scssToken: '$duration-exit' },
                { jsVal: MOTION_DURATION_BASE_MS, scssToken: '$duration-base' },
                { jsVal: MOTION_DURATION_MODERATE_MS, scssToken: '$duration-moderate' },
                { jsVal: MOTION_DURATION_SLOW_MS, scssToken: '$duration-slow' }
            ];

            for (const { jsVal, scssToken } of mapping) {
                const regex = new RegExp(`\\${scssToken}:\\s*(\\d+)ms;`);
                const match = scssVariablesContent.match(regex);
                assert.ok(match, scssToken);
                const scssVal = parseInt(match[1], 10);
                assert.equal(jsVal, scssVal, scssToken);
            }
        });
    });
});
