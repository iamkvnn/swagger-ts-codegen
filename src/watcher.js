// src/watcher.js
// Watch mode: poll spec for changes and regenerate when the content hash changes.

'use strict';

const crypto = require('crypto');
const { loadOpenApiSpec } = require('./loadSpec');

/**
 * Hash a spec object deterministically.
 * @param {object} spec
 * @returns {string} MD5 hex digest
 */
function hashSpec(spec) {
  return crypto.createHash('md5').update(JSON.stringify(spec)).digest('hex');
}

/**
 * Start polling a single input for spec changes.
 *
 * @param {string}   input       - File path or URL to watch
 * @param {Function} onGenerate  - async (spec: object) => void  called on each change
 * @param {object}   [watchOpts]
 * @param {number}   [watchOpts.interval=3000]  - Poll interval in milliseconds
 * @param {Function} [watchOpts.log]            - Optional logger: (level, msg) => void
 * @returns {{ stop: Function }} - Call stop() to cancel polling
 */
function watchSingle(input, onGenerate, watchOpts = {}) {
  const interval = watchOpts.interval || 3000;
  const log = watchOpts.log || ((level, msg) => console.log(msg));

  let previousHash = null;
  let stopped = false;
  let timer = null;

  async function tick() {
    if (stopped) return;

    try {
      const spec = await loadOpenApiSpec(input);
      const hash = hashSpec(spec);

      if (hash !== previousHash) {
        const now = new Date().toLocaleTimeString();

        if (previousHash === null) {
          log('info', `  [${now}] Initial generation…`);
        } else {
          log('changed', `  [${now}] Spec changed — regenerating…`);
        }

        previousHash = hash;

        try {
          await onGenerate(spec);
        } catch (err) {
          log('error', `  [${now}] Generate error: ${err.message}`);
        }
      }
    } catch (err) {
      const now = new Date().toLocaleTimeString();
      log('error', `  [${now}] Load error: ${err.message}`);
    }

    if (!stopped) {
      timer = setTimeout(tick, interval);
    }
  }

  // Start
  tick();

  return {
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
  };
}

/**
 * Watch multiple services (from a config) simultaneously.
 *
 * @param {object[]} services         - Array of service configs from config file
 * @param {Function} onGenerate       - async (serviceName, svcOpts, spec) => void
 * @param {object}   [watchOpts]
 * @returns {{ stop: Function }}
 */
function watchBatch(services, onGenerate, watchOpts = {}) {
  const watchers = services.map((svc) =>
    watchSingle(
      svc.input,
      (spec) => onGenerate(svc.name, svc, spec),
      { ...watchOpts, log: watchOpts.log },
    ),
  );

  return {
    stop() {
      watchers.forEach((w) => w.stop());
    },
  };
}

module.exports = { watchSingle, watchBatch };
