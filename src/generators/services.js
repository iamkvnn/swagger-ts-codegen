// src/generators/services.js
// Generates Axios service classes from OpenAPI paths

'use strict';

const path = require('path');
const { resolveType, resolveGenericName, GENERIC_BASE_NAMES, applyPrefix } = require('../resolver');

// ─── Tag Helpers ──────────────────────────────────────────────────────────────

/**
 * Normalise a raw tag name for filtering comparison.
 * "cart-controller" → "cart", "AuthController" → "auth"
 */
function normalizeTag(tag) {
  return tag.toLowerCase().replace(/-?controller$/i, '').trim();
}

/**
 * Convert tag name to PascalCase service class name.
 * "cart-controller" → "CartService"
 * "user-profile-controller" → "UserProfileService"
 */
function tagToServiceName(tag) {
  return tag
    .split(/[-_\s]+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join('')
    .replace(/Controller$/, 'Service');
}

/**
 * Convert a raw tag to a filename-safe slug (for {tag} pattern).
 * "cart-controller" → "cart"
 * "user-profile-controller" → "user-profile"
 */
function tagToSlug(tag) {
  return tag.toLowerCase().replace(/-?controller$/i, '');
}

/**
 * Decide whether a tag should be included based on include/exclude lists.
 * Both lists use normalised names ("cart" matches "cart-controller").
 */
function shouldIncludeTag(tag, includeTags, excludeTags) {
  const norm = normalizeTag(tag);
  if (includeTags && includeTags.length > 0) {
    if (!includeTags.some((t) => normalizeTag(t) === norm)) return false;
  }
  if (excludeTags && excludeTags.length > 0) {
    if (excludeTags.some((t) => normalizeTag(t) === norm)) return false;
  }
  return true;
}

// ─── Axios Setup ──────────────────────────────────────────────────────────────

function pushAxiosSetup(lines, spec, opts) {
  const baseUrl = spec.servers?.[0]?.url || '';

  lines.push("import type { AxiosRequestConfig } from 'axios';");

  if (opts.axiosImport) {
    const clientName = opts.axiosClientName || 'apiClient';

    if (opts.axiosClientImport === 'default') {
      lines.push(`import ${clientName} from '${opts.axiosImport}';`);
    } else {
      lines.push(`import { ${clientName} } from '${opts.axiosImport}';`);
    }

    lines.push('');
    return;
  }

  lines.push("import axios, { AxiosInstance } from 'axios';");
  lines.push('');
  lines.push(`export const BASE_URL = '${baseUrl}';`);
  lines.push('');

  lines.push('export const apiClient: AxiosInstance = axios.create({');
  lines.push('  baseURL: BASE_URL,');
  lines.push("  headers: { 'Content-Type': 'application/json' },");
  lines.push('});');
  lines.push('');

  lines.push('apiClient.interceptors.request.use((config) => {');
  lines.push("  const token = typeof window !== 'undefined' ? localStorage.getItem('access_token') : null;");
  lines.push("  if (token) config.headers['Authorization'] = `Bearer ${token}`;");
  lines.push('  return config;');
  lines.push('});');
  lines.push('');
}

// ─── Type Collection ──────────────────────────────────────────────────────────

function normalizeTypeName(type) {
  if (!type || typeof type !== 'string') return type;
  return type.replace(/\bT\./g, '');
}

/** Extract all PascalCase type names referenced in a type string. */
function collectUsedTypes(type, usedShared, usedDomain) {
  if (!type || typeof type !== 'string') return;

  const normalized = normalizeTypeName(type);

  const primitives = new Set([
    'string', 'number', 'boolean', 'void', 'unknown', 'any',
    'null', 'undefined', 'Array', 'Record', 'Promise', 'Date',
    'Blob', 'File', 'FormData',
  ]);

  const matches = normalized.match(/\b[A-Z][A-Za-z0-9_]*\b/g) || [];
  for (const name of matches) {
    if (primitives.has(name)) continue;
    if (GENERIC_BASE_NAMES.has(name)) {
      usedShared.add(name);
    } else {
      usedDomain.add(name);
    }
  }
}

// ─── Function Generation ──────────────────────────────────────────────────────

/**
 * Derive a camelCase function name from HTTP method + path.
 * GET  /api/v1/cart          → getCart
 * POST /api/v1/cart          → createCart
 */
function deriveFnName(method, urlPath, operationId) {
  if (operationId && /^[a-zA-Z][a-zA-Z0-9_]*$/.test(operationId)) {
    return operationId;
  }

  const METHOD_PREFIX = {
    get: 'get', post: 'create', put: 'update', patch: 'patch', delete: 'delete',
  };

  const stripped = urlPath.replace(/^\/api\/v\d+\//, '').replace(/^\//, '');
  const segments = stripped.split('/');

  const words = segments.map((seg) => {
    if (seg.startsWith('{')) {
      const inner = seg.replace(/[{}]/g, '');
      return 'By' + inner.charAt(0).toUpperCase() + inner.slice(1);
    }
    return seg.charAt(0).toUpperCase() + seg.slice(1);
  });

  return (METHOD_PREFIX[method] || method) + words.join('');
}

function getReturnType(op, schemas, opts) {
  const resp200 = op.responses?.['200'];
  const content = resp200?.content;
  if (!content) return 'void';
  const mediaType = content['application/json'] || content['*/*'] || content['text/plain'];
  if (!mediaType?.schema) return 'void';
  const t = resolveType(mediaType.schema, schemas, opts);
  return typeof t === 'string' ? t : 'unknown';
}

function getBodyType(op, schemas, opts) {
  const body = op.requestBody?.content?.['application/json']?.schema;
  if (!body) return null;
  const t = resolveType(body, schemas, opts);
  return typeof t === 'string' ? t : 'unknown';
}

function resolveParamType(param) {
  if (!param.schema) return 'string';
  const t = param.schema.type;
  if (t === 'integer' || t === 'number') return 'number';
  if (t === 'boolean') return 'boolean';
  return 'string';
}

function buildParams(pathParams, queryParams, bodyType, paramsStyle) {
  const pathArgs = pathParams.map((p) => ({
    name: p.name, type: 'string', required: !!p.required, kind: 'path',
  }));
  const queryArgs = queryParams.map((p) => ({
    name: p.name, type: resolveParamType(p), required: !!p.required, kind: 'query',
  }));
  const bodyArg = bodyType
    ? [{ name: 'body', type: bodyType, required: true, kind: 'body' }]
    : [];

  const allArgs = [...pathArgs, ...bodyArg, ...queryArgs];
  const hasParams = allArgs.length > 0;

  if (!hasParams) {
    return { signature: 'config?: AxiosRequestConfig', callSite: { pathArgs, queryArgs, bodyArg } };
  }

  if (paramsStyle === 'object') {
    const names = allArgs.map((a) => a.name).join(', ');
    const typeFields = allArgs.map((a) => `${a.name}${a.required ? '' : '?'}: ${a.type}`).join('; ');
    const sig = [`{ ${names} }: { ${typeFields} }`, 'config?: AxiosRequestConfig'].join(', ');
    return { signature: sig, callSite: { pathArgs, queryArgs, bodyArg } };
  }

  const parts = [
    ...pathArgs.map((a) => `${a.name}: ${a.type}`),
    ...bodyArg.map((a) => `${a.name}: ${a.type}`),
  ];
  if (queryArgs.length > 0) {
    const qFields = queryArgs.map((a) => `${a.name}${a.required ? '' : '?'}: ${a.type}`).join('; ');
    parts.push(`params?: { ${qFields} }`);
  }
  parts.push('config?: AxiosRequestConfig');
  return { signature: parts.join(', '), callSite: { pathArgs, queryArgs, bodyArg } };
}

function buildAxiosCall(method, urlPath, pathArgs, queryArgs, bodyArg, paramsStyle, clientName = 'apiClient') {
  const urlExpr = pathArgs.length > 0
    ? '`' + urlPath.replace(/{(\w+)}/g, '${$1}') + '`'
    : `'${urlPath}'`;

  const hasQuery = queryArgs.length > 0;
  let configArg;
  if (paramsStyle === 'object') {
    configArg = hasQuery
      ? '{ params: { ' + queryArgs.map((q) => q.name).join(', ') + ' }, ...config }'
      : 'config';
  } else {
    configArg = hasQuery ? '{ params, ...config }' : 'config';
  }

  const isReadMethod = method === 'get' || method === 'delete' || method === 'head';
  if (isReadMethod) {
    return `${clientName}.${method}(${urlExpr}, ${configArg})`;
  }
  const bodyExpr = bodyArg.length > 0 ? 'body' : 'undefined';
  return `${clientName}.${method}(${urlExpr}, ${bodyExpr}, ${configArg})`;
}

// ─── Operation Grouping ───────────────────────────────────────────────────────

/**
 * Build groups Map<tag, ops[]> from spec, applying include/exclude filters.
 */
function buildGroups(spec, opts) {
  const paths = spec.paths || {};
  const groups = new Map();

  for (const [urlPath, methods] of Object.entries(paths)) {
    for (const [method, op] of Object.entries(methods)) {
      if (typeof op !== 'object' || !op) continue;
      const tag = (op.tags?.[0] || 'default').toLowerCase();

      if (!shouldIncludeTag(tag, opts.includeTags, opts.excludeTags)) continue;

      if (!groups.has(tag)) groups.set(tag, []);
      groups.get(tag).push({ path: urlPath, method: method.toLowerCase(), op });
    }
  }

  return groups;
}

// ─── Single-file Generator ────────────────────────────────────────────────────

function pushBanner(headerLines, opts) {
  if (opts.tsNoCheck) {
    headerLines.push('// @ts-nocheck');
    headerLines.push('/* eslint-disable */');
    headerLines.push('');
  }
  headerLines.push('// =============================================================');
  headerLines.push('// AUTO-GENERATED by swagger-ts-codegen');
  headerLines.push('// DO NOT EDIT MANUALLY — regenerate from the OpenAPI spec');
  headerLines.push('// =============================================================');
  headerLines.push('');
}

/**
 * Generate one apiService.ts file containing all tags.
 *
 * @param {object} spec
 * @param {object} opts
 * @returns {string}
 */
function generateServices(spec, opts) {
  const schemas = spec.components?.schemas || {};
  const groups = buildGroups(spec, opts);

  const usedShared = new Set();  // generic bases → import from shared
  const usedDomain = new Set();  // concrete types → import from types

  const headerLines = [];
  const bodyLines = [];

  pushBanner(headerLines, opts);

  pushAxiosSetup(headerLines, spec, opts);

  bodyLines.push('// ─────────────────────────────────────────────────────────────────');
  bodyLines.push('');

  for (const [tag, ops] of groups) {
    bodyLines.push(...generateTagBody(tag, ops, schemas, opts, usedShared, usedDomain));
  }

  pushTypeImports(headerLines, usedShared, usedDomain, opts, opts.serviceFilename);
  headerLines.push('');

  return [...headerLines, ...bodyLines].join('\n');
}

// ─── Per-tag Generator ────────────────────────────────────────────────────────

/**
 * Generate one file per tag.
 * Returns Map<rawTagName, fileContent>
 *
 * @param {object} spec
 * @param {object} opts
 * @returns {Map<string, string>}
 */
function generateServicesPerTag(spec, opts) {
  const schemas = spec.components?.schemas || {};
  const groups = buildGroups(spec, opts);
  const result = new Map();

  for (const [tag, ops] of groups) {
    const usedShared = new Set();
    const usedDomain = new Set();

    const bodyLines = [];
    bodyLines.push(...generateTagBody(tag, ops, schemas, opts, usedShared, usedDomain));

    const headerLines = [];
    pushBanner(headerLines, opts);

    pushAxiosSetup(headerLines, spec, opts);

    headerLines.push('// ─────────────────────────────────────────────────────────────────');
    headerLines.push('');

    pushTypeImports(headerLines, usedShared, usedDomain, opts, filename);
    headerLines.push('');

    result.set(tag, [...headerLines, ...bodyLines].join('\n'));
  }

  return result;
}

// ─── Internal: generate service body for one tag ──────────────────────────────

function generateTagBody(tag, ops, schemas, opts, usedShared, usedDomain) {
  const lines = [];
  const serviceName = tagToServiceName(tag);

  lines.push(`// ── ${serviceName} ──────────────────────────────────────────────`);
  lines.push(`export const ${serviceName} = {`);

  for (const { path: urlPath, method, op } of ops) {
    const fnName = deriveFnName(method, urlPath, op.operationId);
    const rawRetType = getReturnType(op, schemas, opts);
    const rawBodyType = getBodyType(op, schemas, opts);

    const retType = normalizeTypeName(rawRetType);
    const bodyType = normalizeTypeName(rawBodyType);

    collectUsedTypes(retType, usedShared, usedDomain);
    collectUsedTypes(bodyType, usedShared, usedDomain);

    const pathParams = (op.parameters || []).filter((p) => p.in === 'path');
    const queryParams = (op.parameters || []).filter((p) => p.in === 'query');

    const { signature, callSite } = buildParams(pathParams, queryParams, bodyType, opts.paramsStyle);
    const axiosCall = buildAxiosCall(
      method, urlPath,
      callSite.pathArgs, callSite.queryArgs, callSite.bodyArg,
      opts.paramsStyle,
      opts.axiosClientName || 'apiClient',
    );

    lines.push('');
    if (op.summary || op.description) {
      lines.push(`  /** ${op.summary || op.description} */`);
    }

    const promiseType = retType === 'void' ? 'Promise<void>' : `Promise<${retType}>`;
    lines.push(`  async ${fnName}(${signature}): ${promiseType} {`);
    lines.push(`    const { data } = await ${axiosCall};`);
    lines.push('    return data;');
    lines.push('  },');
  }

  lines.push('};');
  lines.push('');

  return lines;
}

function computeRelativeImport(fromDir, toDir, filename) {
  const rel = path.relative(fromDir, path.join(toDir, filename));
  return rel.replace(/\\/g, '/').replace(/^(?!\.)/, './');
}

function stripTsExtension(filename) {
  if (typeof filename !== 'string') return '';
  return filename.replace(/\.d\.ts$/, '').replace(/\.[jt]sx?$/, '');
}

/**
 * Append import statements for shared and domain types to headerLines.
 * Dynamically computes relative paths from currentServiceFilename to target files.
 */
function pushTypeImports(headerLines, usedShared, usedDomain, opts, currentServiceFilename) {
  const sortedShared = [...usedShared].sort();
  const sortedDomain = [...usedDomain].sort();

  const servicesOutDir = opts._servicesOutDir || opts.outputDir || './generated';
  const typesOutDir = opts._typesOutDir || opts.outputDir || './generated';

  const serviceFilePath = path.resolve(servicesOutDir, currentServiceFilename);
  const serviceFileDir = path.dirname(serviceFilePath);

  const sharedFilePath = path.resolve(typesOutDir, opts.sharedFilename || 'shared.ts');
  const typesFilePath = path.resolve(typesOutDir, opts.typesFilename || 'types.ts');

  const sharedBase = stripTsExtension(path.basename(sharedFilePath));
  const typesBase = stripTsExtension(path.basename(typesFilePath));

  if (sortedShared.length > 0) {
    const sharedFrom = opts.sharedImport
      || computeRelativeImport(serviceFileDir, path.dirname(sharedFilePath), sharedBase);
    headerLines.push('import type {');
    for (const name of sortedShared) headerLines.push(`  ${name},`);
    headerLines.push(`} from '${sharedFrom}';`);
  }

  if (sortedDomain.length > 0) {
    const typesFrom = opts.typesImport
      || computeRelativeImport(serviceFileDir, path.dirname(typesFilePath), typesBase);
    headerLines.push('import type {');
    for (const name of sortedDomain) headerLines.push(`  ${name},`);
    headerLines.push(`} from '${typesFrom}';`);
  }
}

module.exports = { generateServices, generateServicesPerTag };
