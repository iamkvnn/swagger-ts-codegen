// src/resolver.js
// Resolves OpenAPI schema nodes → TypeScript type strings

'use strict';

// ─── Generic Pattern Detection ───────────────────────────────────────────────
// Patterns are checked in order; first match wins.
// Each pattern describes how to detect a "wrapper" schema and extract its T.
const GENERIC_PATTERNS = [
  {
    base: 'PaginatedApiResponse',
    test: (name) => /^PaginatedApiResponse[A-Z].+/.test(name),
    extractT: (name) => name.replace(/^PaginatedApiResponse/, ''),
    genericProp: 'data',
    dataAsArray: true,
  },

  {
    test: (name) => /^ApiResponseList[A-Z]/.test(name),
    base: 'ApiResponse',
    extractT: (name) => `${name.replace(/^ApiResponseList/, '')}[]`,
    genericProp: 'data',
  },

  {
    test: (name) => /^ApiResponse[A-Z]/.test(name),
    base: 'ApiResponse',
    extractT: (name) => name.replace(/^ApiResponse/, ''),
    genericProp: 'data',
  },
];

/** Set of all generic base names (never prefixed). */
const GENERIC_BASE_NAMES = new Set(GENERIC_PATTERNS.map((p) => p.base));

/**
 * Check if a schema name is a recognized generic instance (e.g. ApiResponseListX).
 */
function isGenericInstance(name) {
  return GENERIC_PATTERNS.some((p) => p.test(name));
}

/**
 * Apply type prefix to a name, unless it is a generic base type.
 * Generic bases (ApiResponse, PaginatedApiResponse…) are shared/unversioned and never prefixed.
 *
 * @param {string} name
 * @param {object} opts - { prefix?: string }
 * @returns {string}
 */
function applyPrefix(name, opts) {
  if (!opts || !opts.prefix) return name;
  if (GENERIC_BASE_NAMES.has(name)) return name;
  return opts.prefix + name;
}

/**
 * Resolve a schema name to its generic form if applicable.
 * e.g. "ApiResponseListCartItemResponse" → "ApiResponse<CartItemResponse[]>"
 * With prefix "Cinx":         → "ApiResponse<CinxCartItemResponse[]>"
 */
function resolveGenericName(name, schemas, opts = {}) {
  const pattern = GENERIC_PATTERNS.find((p) => p.test(name));
  if (!pattern) return null;

  const schema = schemas[name];
  const dataSchema = schema?.properties?.data;

  let innerType;

  if (dataSchema?.type === 'array') {
    if (name.includes('PaginatedApiResponse')) {
      innerType = resolveType(dataSchema.items, schemas, opts);
    } else {
      const itemType = resolveType(dataSchema.items, schemas, opts);
      innerType = typeof itemType === 'string' ? `${itemType}[]` : 'unknown[]';
    }
  } else if (dataSchema) {
    innerType = resolveType(dataSchema, schemas, opts);
  } else {
    // Fallback: extract from name pattern (no schema available)
    innerType = pattern.extractT(name);
  }

  return `${pattern.base}<${innerType}>`;
}

/**
 * Collect all unique base types that appear as generic wrappers.
 * Returns Map<baseName, Set<innerTypeString>>
 */
function collectGenericBases(schemas) {
  const bases = new Map(); // baseName → Set<innerT>
  for (const name of Object.keys(schemas)) {
    for (const pat of GENERIC_PATTERNS) {
      if (pat.test(name)) {
        const base = pat.base;
        if (!bases.has(base)) bases.set(base, new Set());
        bases.get(base).add(pat.extractT(name));
        break;
      }
    }
  }
  return bases;
}

// ─── Schema → TypeScript type string ─────────────────────────────────────────

/**
 * @param {object} schema   - OpenAPI schema node
 * @param {object} schemas  - All schemas from components.schemas
 * @param {object} opts     - { enumStyle: 'union'|'enum', prefix?: string }
 * @param {number} depth    - Indentation depth for inline objects
 * @returns {string}        - TypeScript type string
 */
function resolveType(schema, schemas, opts, depth = 0) {
  if (!schema) return 'unknown';

  if (schema.$ref) {
    const refName = schema.$ref.split('/').pop();

    // Generic instance (e.g. ApiResponseListCourseResponse) → resolve to ApiResponse<...>
    const genericName = resolveGenericName(refName, schemas, opts);
    if (genericName) return genericName;

    // Apply prefix to concrete types (generic bases are excluded inside applyPrefix)
    return applyPrefix(refName, opts);
  }

  // Combiners
  if (schema.allOf) {
    const parts = schema.allOf.map((s) => resolveType(s, schemas, opts, depth));
    return parts.join(' & ');
  }
  if (schema.oneOf) {
    const parts = schema.oneOf.map((s) => resolveType(s, schemas, opts, depth));
    return parts.join(' | ');
  }
  if (schema.anyOf) {
    const parts = schema.anyOf.map((s) => resolveType(s, schemas, opts, depth));
    return parts.join(' | ');
  }

  const t = schema.type;

  // Enum handling: apply enumStyle option
  if (schema.enum) {
    if (opts.enumStyle === 'enum') {
      // Return a marker; caller must hoist to a named enum
      return { _enumValues: schema.enum, _enumInline: true };
    }
    // Union string literals: "a" | "b" | "c"
    return schema.enum.map((v) => JSON.stringify(v)).join(' | ');
  }

  if (t === 'integer' || t === 'number') return 'number';
  if (t === 'boolean') return 'boolean';

  if (t === 'string') {
    if (schema.format === 'date-time' || schema.format === 'date') return 'string';
    return 'string';
  }

  if (t === 'array') {
    if (!schema.items) return 'unknown[]';
    const inner = resolveType(schema.items, schemas, opts, depth);
    if (typeof inner === 'string' && inner.includes('|')) return `(${inner})[]`;
    return `${inner}[]`;
  }

  if (t === 'object' || schema.properties || schema.additionalProperties) {
    // Pure map type
    if (schema.additionalProperties && !schema.properties) {
      const valType = resolveType(schema.additionalProperties, schemas, opts, depth);
      return `Record<string, ${valType}>`;
    }
    if (!schema.properties) return 'Record<string, unknown>';

    const indent = '  '.repeat(depth + 1);
    const closeIndent = '  '.repeat(depth);
    const required = new Set(schema.required || []);

    const props = Object.entries(schema.properties).map(([key, val]) => {
      const opt = required.has(key) ? '' : '?';
      const typ = resolveType(val, schemas, opts, depth + 1);
      return `${indent}${key}${opt}: ${typ};`;
    });

    return `{\n${props.join('\n')}\n${closeIndent}}`;
  }

  // Fallback
  return 'unknown';
}

module.exports = {
  GENERIC_PATTERNS,
  GENERIC_BASE_NAMES,
  isGenericInstance,
  resolveGenericName,
  collectGenericBases,
  resolveType,
  applyPrefix,
};
