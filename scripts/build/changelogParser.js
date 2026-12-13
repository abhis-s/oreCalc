const fs = require('fs');
const path = require('path');

const SECTION_TYPE_MAP = Object.freeze({
    added: 'feature',
    add: 'feature',
    feature: 'feature',
    features: 'feature',
    new: 'feature',
    'new feature': 'feature',
    'new features': 'feature',
    highlight: 'feature',
    highlights: 'feature',
    fixed: 'fix',
    fix: 'fix',
    fixes: 'fix',
    bugfix: 'fix',
    bugfixes: 'fix',
    'bug fix': 'fix',
    'bug fixes': 'fix',
    hotfix: 'fix',
    hotfixes: 'fix',
    security: 'security',
    'security fix': 'security',
    'security fixes': 'security',
    'security update': 'security',
    'security updates': 'security',
    vulnerability: 'security',
    vulnerabilities: 'security',
    changed: 'chore',
    change: 'chore',
    changes: 'chore',
    chore: 'chore',
    chores: 'chore',
    improved: 'chore',
    improvement: 'chore',
    improvements: 'chore',
    enhancement: 'chore',
    enhancements: 'chore',
    performance: 'chore',
    perf: 'chore',
    optimization: 'chore',
    optimizations: 'chore',
    deprecated: 'chore',
    deprecation: 'chore',
    removed: 'chore',
    removal: 'chore',
    maintenance: 'chore',
    docs: 'chore',
    documentation: 'chore',
    dependencies: 'chore',
    dependency: 'chore',
    build: 'chore',
    ci: 'chore',
    refactor: 'chore',
    refactoring: 'chore',
    breaking: 'chore',
    'breaking change': 'chore',
    'breaking changes': 'chore'
});

/**
 * Normalizes a Markdown subsection heading for canonical type lookup.
 *
 * @param {string} rawHeading
 * @returns {string}
 */
function normalizeSectionHeading(rawHeading) {
    return String(rawHeading || '')
        .trim()
        .toLowerCase()
        .replace(/[`*_~]/g, '')
        .replace(/[^a-z0-9\s-]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * Escapes HTML special characters in plain text fragments.
 *
 * @param {string} text
 * @returns {string}
 */
function escapeHtmlText(text) {
    return String(text || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

/**
 * Escapes HTML attribute special characters.
 *
 * @param {string} value
 * @returns {string}
 */
function escapeAttr(value) {
    return escapeHtmlText(value).replace(/"/g, '&quot;');
}

/**
 * Escapes HTML and applies bold/italic emphasis to plain prose (never inside URLs or code spans).
 *
 * @param {string} text
 * @returns {string}
 */
function formatPlainProse(text) {
    let escaped = escapeHtmlText(text);
    escaped = escaped.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    escaped = escaped.replace(/(^|[^\w*])\*([^*\n]+)\*(?=[^\w*]|$)/g, '$1<em>$2</em>');
    escaped = escaped.replace(/(^|[^\w_])_([^_\n]+)_(?=[^\w_]|$)/g, '$1<em>$2</em>');
    return escaped;
}

/**
 * Attempts to parse `[label](url)` starting at index `start`, supporting inline backticks in
 * labels and balanced parentheses in URLs without corrupting query strings or underscores.
 *
 * @param {string} text
 * @param {number} start
 * @returns {{ label: string, url: string, nextIndex: number } | null}
 */
function parseMarkdownLinkAt(text, start) {
    let bracketDepth = 1;
    let i = start + 1;
    while (i < text.length && bracketDepth > 0) {
        const ch = text[i];
        if (ch === '`') {
            const closeTick = text.indexOf('`', i + 1);
            if (closeTick !== -1) {
                i = closeTick + 1;
                continue;
            }
        } else if (ch === '[') {
            bracketDepth++;
        } else if (ch === ']') {
            bracketDepth--;
            if (bracketDepth === 0) break;
        }
        i++;
    }

    if (bracketDepth !== 0 || text[i + 1] !== '(') {
        return null;
    }

    const rawLabel = text.slice(start + 1, i);
    const urlStart = i + 2;
    let parenDepth = 1;
    let k = urlStart;

    while (k < text.length && parenDepth > 0) {
        const ch = text[k];
        if (/\s/.test(ch)) {
            return null;
        }
        if (ch === '(') {
            parenDepth++;
        } else if (ch === ')') {
            parenDepth--;
            if (parenDepth === 0) break;
        }
        k++;
    }

    if (parenDepth !== 0 || k === urlStart) {
        return null;
    }

    return {
        label: rawLabel,
        url: text.slice(urlStart, k),
        nextIndex: k + 1
    };
}

/**
 * Converts inline Markdown line text (code spans, links, bold, italics) to safe HTML.
 *
 * @param {string} markdownText
 * @param {{ allowLinks?: boolean }} [options={}]
 * @returns {string}
 */
function formatMarkdownInline(markdownText, options = {}) {
    const str = String(markdownText || '');
    const allowLinks = options.allowLinks !== false;
    let out = '';
    let plainStart = 0;
    let i = 0;

    while (i < str.length) {
        const ch = str[i];
        if (ch === '`') {
            const closeTick = str.indexOf('`', i + 1);
            if (closeTick !== -1) {
                if (i > plainStart) out += formatPlainProse(str.slice(plainStart, i));
                out += `<code>${escapeHtmlText(str.slice(i + 1, closeTick))}</code>`;
                i = closeTick + 1;
                plainStart = i;
                continue;
            }
        } else if (allowLinks && ch === '[') {
            const parsedLink = parseMarkdownLinkAt(str, i);
            if (parsedLink) {
                if (i > plainStart) out += formatPlainProse(str.slice(plainStart, i));
                const formattedLabel = formatMarkdownInline(parsedLink.label, { allowLinks: false });
                const isSafeUrl = /^(https?:\/\/|\/(?!\/))/i.test(parsedLink.url);
                out += isSafeUrl
                    ? `<a href="${escapeAttr(parsedLink.url)}" target="_blank" rel="noopener noreferrer">${formattedLabel}</a>`
                    : formattedLabel;
                i = parsedLink.nextIndex;
                plainStart = i;
                continue;
            }
        }
        i++;
    }

    if (plainStart < str.length) {
        out += formatPlainProse(str.slice(plainStart));
    }
    return out;
}

/**
 * Parses Keep-a-Changelog formatted Markdown into structured release objects.
 *
 * @param {string} markdown
 * @param {{ onWarning?: (warning: { line: number, heading: string, release: string }) => void }} [options={}]
 * @returns {Array<{ version: string, date: string, changes: Array<{ type: string, text: string }> }>}
 */
function parseChangelogMarkdown(markdown, options = {}) {
    if (typeof markdown !== 'string' || !markdown.trim()) {
        return [];
    }

    const lines = markdown.replace(/\r\n/g, '\n').split('\n');
    /** @type {Array<{ version: string, date: string, changes: Array<{ type: string, text: string }> }>} */
    const releases = [];
    /** @type {{ version: string, date: string, changes: Array<{ type: string, text: string }> } | null} */
    let currentRelease = null;
    let currentType = 'chore';
    /** @type {{ type: string, rawText: string } | null} */
    let activeBullet = null;

    const flushBullet = () => {
        if (currentRelease && activeBullet) {
            currentRelease.changes.push({
                type: activeBullet.type,
                text: formatMarkdownInline(activeBullet.rawText.trim())
            });
        }
        activeBullet = null;
    };

    const releaseHeaderRe = /^##\s+\[?v?([^\s\]]+)\]?\s*-\s*(\d{4}-\d{2}-\d{2})\s*$/i;
    const sectionHeaderRe = /^###\s+(.+?)\s*$/;
    const bulletLineRe = /^[-*]\s+(.+)$/;

    for (let i = 0; i < lines.length; i++) {
        const rawLine = lines[i];
        const trimmed = rawLine.trim();

        if (/^##\s+\[?unreleased\]?(?:\s|$|-)/i.test(trimmed)) {
            flushBullet();
            if (currentRelease && currentRelease.changes.length > 0) {
                releases.push(currentRelease);
            }
            currentRelease = null;
            continue;
        }

        const releaseMatch = trimmed.match(releaseHeaderRe);
        if (releaseMatch) {
            flushBullet();
            if (currentRelease && currentRelease.changes.length > 0) {
                releases.push(currentRelease);
            }
            const cleanVer = releaseMatch[1].replace(/^v/i, '');
            currentRelease = {
                version: `v${cleanVer}`,
                date: releaseMatch[2],
                changes: []
            };
            currentType = 'chore';
            continue;
        }

        if (/^##\s+/.test(trimmed)) {
            flushBullet();
            if (currentRelease && currentRelease.changes.length > 0) {
                releases.push(currentRelease);
            }
            currentRelease = null;
            continue;
        }

        if (!currentRelease) {
            continue;
        }

        const sectionMatch = trimmed.match(sectionHeaderRe);
        if (sectionMatch) {
            flushBullet();
            const heading = normalizeSectionHeading(sectionMatch[1]);
            if (Object.hasOwn(SECTION_TYPE_MAP, heading)) {
                currentType = SECTION_TYPE_MAP[heading];
            } else {
                currentType = 'chore';
                if (typeof options.onWarning === 'function') {
                    options.onWarning({
                        line: i + 1,
                        heading: sectionMatch[1].trim(),
                        release: currentRelease.version
                    });
                }
            }
            continue;
        }

        const bulletMatch = rawLine.match(/^\s*([-*]\s+.+)$/);
        if (bulletMatch) {
            const innerMatch = trimmed.match(bulletLineRe);
            if (innerMatch) {
                flushBullet();
                activeBullet = {
                    type: currentType,
                    rawText: innerMatch[1]
                };
            }
            continue;
        }

        if (activeBullet && trimmed && !trimmed.startsWith('---') && !trimmed.startsWith('#')) {
            activeBullet.rawText += ` ${trimmed}`;
            continue;
        }

        if (!trimmed || trimmed === '---') {
            flushBullet();
        }
    }

    flushBullet();
    if (currentRelease && currentRelease.changes.length > 0) {
        releases.push(currentRelease);
    }

    return releases;
}

/**
 * Serializes parsed release entries into an ES module exporting `changelogData`.
 *
 * @param {Array<{ version: string, date: string, changes: Array<{ type: string, text: string }> }>} releases
 * @returns {string}
 */
function formatChangelogModule(releases) {
    const body = releases.map((release) => {
        const changesLines = release.changes.map((change) => (
            `            { type: ${JSON.stringify(change.type)}, text: ${JSON.stringify(change.text)} }`
        ));
        return [
            '    {',
            `        version: ${JSON.stringify(release.version)},`,
            `        date: ${JSON.stringify(release.date)},`,
            '        changes: [',
            changesLines.join(',\n'),
            '        ]',
            '    }'
        ].join('\n');
    }).join(',\n');

    return [
        '// Auto-generated from CHANGELOG.md. Edit CHANGELOG.md directly.',
        '',
        ...(body
            ? ['export const changelogData = [', body, '];']
            : ['export const changelogData = [];']),
        ''
    ].join('\n');
}

/**
 * Parses root CHANGELOG.md and synchronizes js/data/changelogData.js if content changed.
 *
 * @param {string} [projectRoot=process.cwd()]
 * @param {{ writeModule?: boolean, onWarning?: (warning: { line: number, heading: string, release: string }) => void }} [options={}]
 * @returns {Array<{ version: string, date: string, changes: Array<{ type: string, text: string }> }>}
 */
function loadAndSyncChangelog(projectRoot = process.cwd(), options = {}) {
    const mdPath = path.join(projectRoot, 'CHANGELOG.md');
    if (!fs.existsSync(mdPath)) {
        return [];
    }

    const markdown = fs.readFileSync(mdPath, 'utf8');
    const releases = parseChangelogMarkdown(markdown, { onWarning: options.onWarning });

    if (options.writeModule !== false) {
        const targetPath = path.join(projectRoot, 'js/data/changelogData.js');
        const nextContent = formatChangelogModule(releases);
        const existingContent = fs.existsSync(targetPath) ? fs.readFileSync(targetPath, 'utf8') : null;
        if (existingContent !== nextContent) {
            fs.writeFileSync(targetPath, nextContent, 'utf8');
        }
    }

    return releases;
}

module.exports = {
    parseChangelogMarkdown,
    formatChangelogModule,
    loadAndSyncChangelog
};
