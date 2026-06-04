// src/loadSpec.js
// Loads and parses OpenAPI specs from file path, URL, or pre-parsed object.
// Supports JSON and YAML.

'use strict';

const fs = require('fs/promises');
const path = require('path');

let yaml = null;
try { yaml = require('js-yaml'); } catch { /* optional — only needed for YAML inputs */ }

// ─── Helpers ──────────────────────────────────────────────────────────────────

function isUrl(input) {
  return /^https?:\/\//i.test(input);
}

/** Detect YAML from file extension or URL path (before query string). */
function looksLikeYaml(input) {
  if (typeof input !== 'string') return false;
  return /\.(yaml|yml)(\?.*)?$/i.test(input);
}

/**
 * Parse raw string as JSON or YAML.
 * @param {string}  raw       - Raw spec text
 * @param {boolean} forceYaml - True when we know it's YAML
 */
function parseRaw(raw, forceYaml) {
  if (forceYaml) {
    if (!yaml) {
      throw new Error(
        'YAML support requires js-yaml — run: npm install js-yaml',
      );
    }
    return yaml.load(raw);
  }

  // Try JSON first (fast path for most specs)
  if (raw.trimStart().startsWith('{') || raw.trimStart().startsWith('[')) {
    try {
      return JSON.parse(raw);
    } catch {
      // fall through to YAML
    }
  }

  // Try YAML (handles both .yaml files and JSON files with YAML Content-Type)
  if (yaml) {
    try {
      return yaml.load(raw);
    } catch { /* fall through */ }
  }

  throw new Error('Could not parse spec. Expected valid JSON or YAML format.');
}

// ─── Main ─────────────────────────────────────────────────────────────────────

/**
 * Load an OpenAPI spec from:
 *   - A file path (.json / .yaml / .yml)
 *   - A URL (http/https)
 *   - A pre-parsed spec object (returned as-is — used by watch mode)
 *
 * @param {string | object} input
 * @returns {Promise<object>} Parsed OpenAPI spec
 */
async function loadOpenApiSpec(input) {
  if (!input) throw new Error('Missing input. Use --input <url-or-file-path>');

  // Already-parsed object — return directly (used by watcher to avoid re-parsing)
  if (typeof input === 'object' && input !== null) return input;

  let raw;
  let isYaml = looksLikeYaml(input);

  if (isUrl(input)) {
    const res = await fetch(input, {
      headers: { Accept: 'application/json, application/yaml, text/yaml, */*' },
    });
    if (!res.ok) {
      throw new Error(
        `Failed to fetch OpenAPI spec: ${res.status} ${res.statusText}`,
      );
    }
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('yaml') || ct.includes('yml')) isYaml = true;
    raw = await res.text();
  } else {
    const filePath = path.resolve(process.cwd(), input);
    raw = await fs.readFile(filePath, 'utf8');
  }

  return parseRaw(raw, isYaml);
}

module.exports = { loadOpenApiSpec };