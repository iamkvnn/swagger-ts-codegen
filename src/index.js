// src/index.js
// Programmatic API for swagger-ts-codegen

'use strict';

const fs = require('fs');
const path = require('path');
const { loadOpenApiSpec } = require('./loadSpec');
const { generateTypes } = require('./generators/types');
const { generateServices, generateServicesPerTag } = require('./generators/services');

// ─── Options ──────────────────────────────────────────────────────────────────

/**
 * @typedef {object} CodegenOptions
 * @property {'union'|'enum'}         enumStyle       - Enum rendering (default: 'union')
 * @property {'object'|'individual'}  paramsStyle     - Service param style (default: 'individual')
 * @property {string}                 outputDir       - Fallback output directory (default: './generated')
 * @property {string}                 [typesDir]      - Output dir for types.ts (overrides outputDir)
 * @property {string}                 [servicesDir]   - Output dir for service file(s) (overrides outputDir)
 * @property {string}                 [typesImport]   - Custom import path for types in service file
 * @property {string}                 [sharedImport]  - Custom import path for shared.ts in service file
 * @property {string}                 [serviceFilename] - Service filename, supports {tag} placeholder
 *                                                        e.g. 'apiService.ts' or '{tag}.service.ts'
 * @property {string}                 [prefix]        - Prefix for all generated type names
 * @property {string[]}               [includeTags]   - Only generate these tags (normalised, e.g. ['cart','auth'])
 * @property {string[]}               [excludeTags]   - Skip these tags
 * @property {boolean}                dryRun          - Return content without writing files
 * @property {string}                 [axiosImport]   - Custom axios client import path
 * @property {string}                 [axiosClientName] - Axios client variable name (default: 'apiClient')
 * @property {'named'|'default'}      [axiosClientImport] - Import style (default: 'named')
 */

const DEFAULT_OPTIONS = {
  enumStyle: 'union',
  paramsStyle: 'individual',
  outputDir: './generated',
  typesDir: null,
  servicesDir: null,
  typesImport: null,
  sharedImport: null,
  serviceFilename: 'apiService.ts',
  prefix: '',
  includeTags: [],
  excludeTags: [],
  dryRun: false,
  axiosImport: null,
  axiosClientName: 'apiClient',
  axiosClientImport: 'named',
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Compute a forward-slash relative import path from fromDir to a file in toDir. */
function computeRelativeImport(fromDir, toDir, filename) {
  const rel = path.relative(fromDir, path.join(toDir, filename));
  return rel.replace(/\\/g, '/').replace(/^(?!\.)/, './');
}

/** True when serviceFilename uses the {tag} placeholder → split mode. */
function isSplitMode(serviceFilename) {
  return typeof serviceFilename === 'string' && serviceFilename.includes('{tag}');
}

/** Convert raw tag to filename slug: "cart-controller" → "cart". */
function tagToSlug(tag) {
  return tag.toLowerCase().replace(/-?controller$/i, '');
}

/** Check if content has any real export declarations. */
function hasExports(content) {
  return /^export\s/m.test(content);
}

// ─── Main generate() ──────────────────────────────────────────────────────────

/**
 * Generate TypeScript types and Axios services from an OpenAPI/Swagger spec.
 *
 * @param {object|string} specOrPath  - Parsed spec, JSON/YAML string, file path, or URL
 * @param {CodegenOptions} [options]
 * @returns {Promise<{
 *   shared:   string,
 *   types:    string,
 *   services: string | Map<string,string>,
 *   files:    Array<{path:string, content:string}>
 * }>}
 */
async function generate(specOrPath, options = {}) {
  const opts = { ...DEFAULT_OPTIONS, ...options };

  // ── Load spec ──────────────────────────────────────────────────────────────
  const spec = await loadOpenApiSpec(specOrPath);

  // ── Resolve output directories ─────────────────────────────────────────────
  const fallbackDir    = path.resolve(opts.outputDir);
  const typesOutDir    = opts.typesDir    ? path.resolve(opts.typesDir)    : fallbackDir;
  const servicesOutDir = opts.servicesDir ? path.resolve(opts.servicesDir) : fallbackDir;

  // ── Resolve import paths used inside service files ─────────────────────────
  // Priority: explicit option → computed relative → default
  const resolvedSharedImport = opts.sharedImport
    || (typesOutDir === servicesOutDir
      ? './shared'
      : computeRelativeImport(servicesOutDir, typesOutDir, 'shared'));

  const resolvedTypesImport = opts.typesImport
    || (typesOutDir === servicesOutDir
      ? './types'
      : computeRelativeImport(servicesOutDir, typesOutDir, 'types'));

  const optsWithPaths = {
    ...opts,
    _resolvedSharedImport: resolvedSharedImport,
    _resolvedTypesImport:  resolvedTypesImport,
  };

  // ── Generate content ───────────────────────────────────────────────────────
  const { shared: sharedContent, types: typesContent } = generateTypes(spec, optsWithPaths);

  const splitMode = isSplitMode(opts.serviceFilename);
  let servicesResult; // string | Map<tag, string>

  if (splitMode) {
    servicesResult = generateServicesPerTag(spec, optsWithPaths);
  } else {
    servicesResult = generateServices(spec, optsWithPaths);
  }

  if (opts.dryRun) {
    return {
      shared: sharedContent,
      types: typesContent,
      services: servicesResult,
      files: [],
    };
  }

  // ── Write files ────────────────────────────────────────────────────────────
  fs.mkdirSync(typesOutDir,    { recursive: true });
  fs.mkdirSync(servicesOutDir, { recursive: true });

  const writtenFiles = [];

  // shared.ts — only write if it has real exports
  if (hasExports(sharedContent)) {
    const sharedPath = path.join(typesOutDir, 'shared.ts');
    fs.writeFileSync(sharedPath, sharedContent, 'utf8');
    writtenFiles.push({ path: sharedPath, content: sharedContent });
  }

  // types.ts
  const typesPath = path.join(typesOutDir, 'types.ts');
  fs.writeFileSync(typesPath, typesContent, 'utf8');
  writtenFiles.push({ path: typesPath, content: typesContent });

  // service file(s)
  if (splitMode) {
    for (const [tag, content] of servicesResult) {
      const slug = tagToSlug(tag);
      const filename = opts.serviceFilename.replace('{tag}', slug);
      const filePath = path.join(servicesOutDir, filename);
      fs.writeFileSync(filePath, content, 'utf8');
      writtenFiles.push({ path: filePath, content });
    }
  } else {
    const servicesPath = path.join(servicesOutDir, opts.serviceFilename);
    fs.writeFileSync(servicesPath, servicesResult, 'utf8');
    writtenFiles.push({ path: servicesPath, content: servicesResult });
  }

  return {
    shared: sharedContent,
    types: typesContent,
    services: servicesResult,
    files: writtenFiles,
  };
}

// ─── Batch generate (config-driven) ──────────────────────────────────────────

/**
 * Run generate() for each service defined in a config object.
 * Returns an array of results in the same order as config.services.
 *
 * @param {object}   config   - Parsed config (from loadConfig)
 * @param {object}   overrides - CLI overrides merged on top of each service config
 * @returns {Promise<Array<{ name: string, result: object, error?: Error }>>}
 */
async function generateBatch(config, overrides = {}) {
  const results = [];

  for (const svc of config.services) {
    const svcOpts = {
      ...svc,           // service-level config
      ...overrides,     // CLI overrides (e.g. --dry-run from CLI)
      outputDir: svc.output || svc.outputDir || DEFAULT_OPTIONS.outputDir,
    };

    try {
      const result = await generate(svc.input, svcOpts);
      results.push({ name: svc.name, result });
    } catch (error) {
      results.push({ name: svc.name, error });
    }
  }

  return results;
}

module.exports = { generate, generateBatch, DEFAULT_OPTIONS };
