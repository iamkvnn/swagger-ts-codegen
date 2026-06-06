// src/config.js
// Loads and validates codegen.config.json / codegen.config.js files

'use strict';

const fs = require('fs');
const path = require('path');

// ─── Validation ───────────────────────────────────────────────────────────────

const VALID_SERVICE_KEYS = new Set([
  'name', 'input', 'output', 'outputDir',
  'typesDir', 'servicesDir',
  'typesImport', 'sharedImport',
  'serviceFilename', 'typesFilename', 'sharedFilename',
  'prefix',
  'includeTags', 'excludeTags',
  'enumStyle', 'paramsStyle',
  'axiosImport', 'axiosClientName', 'axiosClientImport',
  'dryRun', 'tsNoCheck',
]);

function validateService(svc, idx) {
  if (!svc.name) {
    throw new Error(`Config services[${idx}]: "name" is required`);
  }
  if (!svc.input) {
    throw new Error(`Config services[${idx}] ("${svc.name}"): "input" is required`);
  }
  if (svc.enumStyle && !['union', 'enum'].includes(svc.enumStyle)) {
    throw new Error(`Config services[${idx}] ("${svc.name}"): enumStyle must be "union" or "enum"`);
  }
  if (svc.paramsStyle && !['object', 'individual'].includes(svc.paramsStyle)) {
    throw new Error(`Config services[${idx}] ("${svc.name}"): paramsStyle must be "object" or "individual"`);
  }
  if (svc.tsNoCheck !== undefined && typeof svc.tsNoCheck !== 'boolean') {
    throw new Error(`Config services[${idx}] ("${svc.name}"): tsNoCheck must be a boolean`);
  }
}

// ─── Loader ───────────────────────────────────────────────────────────────────

/**
 * Load a codegen config file.
 * Supports .json (parsed as JSON) and .js (required as CommonJS module).
 *
 * @param {string} configPath - Path to config file (absolute or relative to cwd)
 * @returns {{ services: object[], watch?: boolean, watchInterval?: number }}
 */
function loadConfig(configPath) {
  const absPath = path.resolve(process.cwd(), configPath);

  if (!fs.existsSync(absPath)) {
    throw new Error(`Config file not found: ${absPath}`);
  }

  let config;
  if (absPath.endsWith('.js')) {
    // Clear require cache so watch mode picks up changes
    delete require.cache[absPath];
    config = require(absPath);
  } else {
    try {
      config = JSON.parse(fs.readFileSync(absPath, 'utf8'));
    } catch (err) {
      throw new Error(`Failed to parse config file: ${err.message}`);
    }
  }

  if (!config || typeof config !== 'object') {
    throw new Error('Config file must export/return an object');
  }
  if (!Array.isArray(config.services) || config.services.length === 0) {
    throw new Error('Config must have a non-empty "services" array');
  }

  config.services.forEach(validateService);

  return config;
}

module.exports = { loadConfig };
