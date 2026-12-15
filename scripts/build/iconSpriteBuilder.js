const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { optimize } = require('svgo');

const { safeJsonParse } = require('../../server/utils/jsonUtils.js');

const ICON_SCAN_DIRS = Object.freeze([
    'js',
    'partials',
    'legal',
    'ore-calculator',
    'hero-journey',
    'damage-calculator',
    'account',
    'app-management'
]);

const ICON_SCAN_ROOT_FILES = Object.freeze([
    'index.html',
    '404.html'
]);

const DEFAULT_VIEWBOX = '0 0 24 24';

let cachedMaterialSymbols = null;

/**
 * Loads the Iconify Material Symbols dataset lazily once per process.
 *
 * @returns {{ icons: Record<string, { body: string, width?: number, height?: number }>, width?: number, height?: number }}
 */
function loadMaterialSymbolsDataset() {
    if (!cachedMaterialSymbols) {
        cachedMaterialSymbols = require('@iconify-json/material-symbols/icons.json');
    }
    return cachedMaterialSymbols;
}

/**
 * Loads and validates icons/icons-registry.json.
 *
 * @param {string} [projectRoot=process.cwd()]
 * @returns {Record<string, string>}
 */
function loadIconRegistry(projectRoot = process.cwd()) {
    const registryPath = path.join(projectRoot, 'icons', 'icons-registry.json');
    if (!fs.existsSync(registryPath)) {
        throw new Error(`Icon registry not found: ${registryPath}`);
    }
    const raw = fs.readFileSync(registryPath, 'utf8');
    const parsed = safeJsonParse(raw, null);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(`Invalid JSON object in ${registryPath}`);
    }
    return parsed;
}

/**
 * Strips redundant fill="currentColor" attributes from Material symbol path nodes
 * so consumer <svg><use fill="..."> attributes control icon fill uniformly.
 *
 * @param {string} body
 * @returns {string}
 */
function normalizeMaterialSymbolBody(body) {
    return String(body || '')
        .replace(/\s+fill="currentColor"/g, '')
        .trim();
}

/**
 * Optimizes a standalone brand SVG file via SVGO and extracts its viewBox and inner body.
 *
 * @param {string} filePath
 * @returns {{ viewBox: string, body: string }}
 */
function readAndOptimizeBrandSvg(filePath) {
    const rawSvg = fs.readFileSync(filePath, 'utf8');
    const viewBoxMatch = rawSvg.match(/\bviewBox="([^"]+)"/i);
    const viewBox = viewBoxMatch ? viewBoxMatch[1].trim() : DEFAULT_VIEWBOX;
    const maxDim = Math.max(...viewBox.split(/\s+/).map(n => Math.abs(Number(n) || 0)), 24);
    const floatPrecision = maxDim > 100 ? 1 : 2;

    const optimized = optimize(rawSvg, {
        multipass: true,
        plugins: [
            {
                name: 'preset-default',
                params: {
                    overrides: {
                        cleanupNumericValues: { floatPrecision },
                        convertPathData: { floatPrecision }
                    }
                }
            }
        ]
    });

    const outViewBoxMatch = optimized.data.match(/\bviewBox="([^"]+)"/i);
    const finalViewBox = outViewBoxMatch ? outViewBoxMatch[1].trim() : viewBox;
    const innerMatch = optimized.data.match(/<svg\b[^>]*>([\s\S]*?)<\/svg>/i);
    const body = innerMatch ? innerMatch[1].trim() : '';
    if (!body) {
        throw new Error(`Empty SVG body after optimization: ${filePath}`);
    }
    return { viewBox: finalViewBox, body };
}

/**
 * Resolves a single icon entry from icons/icons-registry.json into a <symbol> descriptor.
 *
 * @param {string} iconId
 * @param {string} spec
 * @param {string} [projectRoot=process.cwd()]
 * @returns {{ id: string, viewBox: string, body: string, symbolMarkup: string }}
 */
function resolveIconSymbol(iconId, spec, projectRoot = process.cwd()) {
    if (typeof spec !== 'string' || !spec.includes(':')) {
        throw new Error(`Invalid icon spec for "${iconId}": ${String(spec)}`);
    }

    const colonIdx = spec.indexOf(':');
    const sourceType = spec.slice(0, colonIdx);
    const sourceRef = spec.slice(colonIdx + 1);

    let viewBox = DEFAULT_VIEWBOX;
    let body = '';

    if (sourceType === 'material') {
        const dataset = loadMaterialSymbolsDataset();
        const entry = Object.hasOwn(dataset.icons, sourceRef) ? dataset.icons[sourceRef] : null;
        if (!entry) {
            throw new Error(`Material Symbols icon "${sourceRef}" (for "${iconId}") not found in @iconify-json/material-symbols`);
        }
        const w = entry.width || dataset.width || 24;
        const h = entry.height || dataset.height || 24;
        viewBox = `0 0 ${w} ${h}`;
        body = normalizeMaterialSymbolBody(entry.body);
    } else if (sourceType === 'brand') {
        const brandRoot = path.resolve(projectRoot, 'icons', 'brand');
        const resolvedPath = path.resolve(brandRoot, sourceRef);
        if (!resolvedPath.startsWith(brandRoot + path.sep) || !fs.existsSync(resolvedPath)) {
            throw new Error(`Brand SVG "${sourceRef}" (for "${iconId}") not found under ${brandRoot}`);
        }
        const parsed = readAndOptimizeBrandSvg(resolvedPath);
        viewBox = parsed.viewBox;
        body = parsed.body;
    } else {
        throw new Error(`Unsupported icon source type "${sourceType}" for "${iconId}"`);
    }

    const symbolMarkup = `    <symbol id="icon-${iconId}" viewBox="${viewBox}">${body}</symbol>`;
    return { id: iconId, viewBox, body, symbolMarkup };
}

/**
 * Scans production templates and JS modules for every referenced SVG icon ID.
 *
 * @param {string} [projectRoot=process.cwd()]
 * @returns {Map<string, string[]>}
 */
function collectReferencedIcons(projectRoot = process.cwd()) {
    const referencedIcons = new Map();

    function recordIcon(iconName, relPath) {
        if (!iconName) return;
        if (!referencedIcons.has(iconName)) {
            referencedIcons.set(iconName, []);
        }
        referencedIcons.get(iconName).push(relPath);
    }

    function scanFile(filePath) {
        const relPath = path.relative(projectRoot, filePath).replace(/\\/g, '/');

        const content = fs.readFileSync(filePath, 'utf8');

        for (const match of content.matchAll(/<(?:orecalc|clashcalc)-assets-svg[^>]+name=['"]([a-zA-Z0-9_-]+)['"]/g)) {
            recordIcon(match[1], relPath);
        }
        for (const match of content.matchAll(/getSVG\(\s*['"]([a-zA-Z0-9_-]+)['"]/g)) {
            recordIcon(match[1], relPath);
        }
        for (const match of content.matchAll(/name=['"]\$\{[^}]*?\?\s*['"]([a-zA-Z0-9_-]+)['"]\s*:\s*['"]([a-zA-Z0-9_-]+)['"]/g)) {
            recordIcon(match[1], relPath);
            recordIcon(match[2], relPath);
        }
        for (const match of content.matchAll(/setAttribute\(\s*['"]name['"]\s*,\s*['"]([a-zA-Z0-9_-]+)['"]\)/g)) {
            recordIcon(match[1], relPath);
        }
        for (const match of content.matchAll(/setAttribute\(\s*['"]name['"]\s*,\s*[^,\n]+\?\s*['"]([a-zA-Z0-9_-]+)['"]\s*:\s*['"]([a-zA-Z0-9_-]+)['"]\)/g)) {
            recordIcon(match[1], relPath);
            recordIcon(match[2], relPath);
        }
        for (const match of content.matchAll(/#icon-([a-zA-Z0-9_-]+)/g)) {
            recordIcon(match[1], relPath);
        }
        for (const match of content.matchAll(/(?:let|const|var)\s+[a-zA-Z0-9_]*[iI]con[a-zA-Z0-9_]*\s*=\s*[^;\n]+\?\s*['"]([a-zA-Z0-9_-]+)['"]\s*:\s*['"]([a-zA-Z0-9_-]+)['"]/g)) {
            recordIcon(match[1], relPath);
            recordIcon(match[2], relPath);
        }
        for (const match of content.matchAll(/iconId\s*=\s*['"]icon-([a-zA-Z0-9_-]+)['"]/g)) {
            recordIcon(match[1], relPath);
        }
        for (const match of content.matchAll(/\b(?:icon|iconActive|iconInactive|iconOutline|iconFilled|brandIcon|dockIconActive|dockIconInactive):\s*['"]([a-zA-Z0-9_-]+)['"]/g)) {
            recordIcon(match[1], relPath);
        }
        for (const match of content.matchAll(/return\s+['"]([a-zA-Z0-9_-]+)['"];\s*(?:\/\/.*)?\n/g)) {
            if (relPath.includes('accountPageSessionsDisplay.js')) {
                recordIcon(match[1], relPath);
            }
        }
    }

    function scanDirectory(dir) {
        const fullDir = path.join(projectRoot, dir);
        if (!fs.existsSync(fullDir)) return;
        const entries = fs.readdirSync(fullDir, { withFileTypes: true });
        for (const entry of entries) {
            const fullPath = path.join(fullDir, entry.name);
            if (entry.isDirectory()) {
                if (['node_modules', 'dist', 'scratch', '.git', 'temp'].includes(entry.name)) continue;
                scanDirectory(path.relative(projectRoot, fullPath));
            } else if (entry.isFile() && (entry.name.endsWith('.js') || entry.name.endsWith('.html'))) {
                scanFile(fullPath);
            }
        }
    }

    for (const rootFile of ICON_SCAN_ROOT_FILES) {
        const fullPath = path.join(projectRoot, rootFile);
        if (fs.existsSync(fullPath)) scanFile(fullPath);
    }
    for (const dir of ICON_SCAN_DIRS) {
        scanDirectory(dir);
    }

    return referencedIcons;
}

/**
 * Builds the external SVG sprite sheet and computes its content-hashed filename.
 *
 * @param {string} [projectRoot=process.cwd()]
 * @param {{ pruneUnused?: boolean }} [options={}]
 * @returns {{
 *   svgContent: string,
 *   spriteHash: string,
 *   spriteFilename: string,
 *   spriteUrl: string,
 *   iconIds: string[],
 *   viewBoxes: Record<string, string>
 * }}
 */
function buildSvgSprite(projectRoot = process.cwd(), options = {}) {
    const registry = loadIconRegistry(projectRoot);
    let targetIds = Object.keys(registry).sort();

    if (options.pruneUnused) {
        const referenced = collectReferencedIcons(projectRoot);
        targetIds = targetIds.filter(id => referenced.has(id));
    }

    const symbols = [];
    const viewBoxes = {};
    for (const iconId of targetIds) {
        const resolved = resolveIconSymbol(iconId, registry[iconId], projectRoot);
        symbols.push(resolved.symbolMarkup);
        if (resolved.viewBox !== DEFAULT_VIEWBOX) {
            viewBoxes[iconId] = resolved.viewBox;
        }
    }

    const svgContent = [
        '<svg xmlns="http://www.w3.org/2000/svg">',
        ...symbols,
        '</svg>',
        ''
    ].join('\n');

    const spriteHash = crypto.createHash('sha256').update(svgContent).digest('hex').slice(0, 8);
    const spriteFilename = `sprite.${spriteHash}.svg`;
    const spriteUrl = `/icons/${spriteFilename}`;

    return {
        svgContent,
        spriteHash,
        spriteFilename,
        spriteUrl,
        iconIds: targetIds,
        viewBoxes
    };
}

/**
 * Formats js/data/svgIconIdsData.js exporting the canonical frozen Set of sprite icon IDs.
 *
 * @param {string[]} iconIds
 * @returns {string}
 */
function formatIconIdsModule(iconIds) {
    const lines = iconIds.map(id => `    ${JSON.stringify(id)}`);
    return [
        '// Auto-generated from icons/icons-registry.json. Do not edit manually.',
        '',
        '/**',
        ' * Canonical frozen set of available SVG sprite symbol identifiers.',
        ' * @type {ReadonlySet<string>}',
        ' */',
        'export const SVG_ICON_IDS = Object.freeze(new Set([',
        lines.join(',\n'),
        ']));',
        ''
    ].join('\n');
}

/**
 * Synchronizes generated js/data/svgIconIdsData.js when its contents have changed.
 *
 * @param {string} [projectRoot=process.cwd()]
 * @param {{ writeFiles?: boolean, pruneUnused?: boolean }} [options={}]
 * @returns {ReturnType<typeof buildSvgSprite> & { iconIdsModuleContent: string }}
 */
function syncSvgArtifacts(projectRoot = process.cwd(), options = {}) {
    const sprite = buildSvgSprite(projectRoot, { pruneUnused: options.pruneUnused });
    const iconIdsModuleContent = formatIconIdsModule(sprite.iconIds);

    if (options.writeFiles !== false) {
        const iconIdsPath = path.join(projectRoot, 'js/data/svgIconIdsData.js');
        const prevIdsContent = fs.existsSync(iconIdsPath) ? fs.readFileSync(iconIdsPath, 'utf8') : null;
        if (prevIdsContent !== iconIdsModuleContent) {
            fs.writeFileSync(iconIdsPath, iconIdsModuleContent, 'utf8');
        }
    }

    return {
        ...sprite,
        iconIdsModuleContent
    };
}

module.exports = {
    loadIconRegistry,
    collectReferencedIcons,
    buildSvgSprite,
    formatIconIdsModule,
    syncSvgArtifacts
};
