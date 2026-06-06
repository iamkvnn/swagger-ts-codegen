#!/usr/bin/env node
// src/cli.js
// CLI interface for swagger-ts-codegen

'use strict';

const path = require('path');
const { generate, generateBatch, DEFAULT_OPTIONS } = require('./index');
const { loadConfig } = require('./config');
const { watchSingle, watchBatch } = require('./watcher');

// ─── Minimal ANSI colors (no deps) ────────────────────────────────────────────
const c = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  cyan: '\x1b[36m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  gray: '\x1b[90m',
};

const col = (color, text) => `${c[color]}${text}${c.reset}`;
const bold = (text) => `${c.bold}${text}${c.reset}`;

// ─── Help text ────────────────────────────────────────────────────────────────
function printHelp() {
  console.log(`
${bold(col('cyan', 'swagger-ts-codegen'))} ${col('gray', '— OpenAPI → TypeScript + Axios')}

${bold('USAGE')}
  ${col('green', 'node src/cli.js')} ${col('yellow', '--input')} <spec> [options]
  ${col('green', 'node src/cli.js')} ${col('yellow', '--config')} <codegen.config.json> [options]

${bold('INPUT')}
  ${col('yellow', '--input,  -i')}   <path|url>   Path or URL to OpenAPI/Swagger JSON/YAML ${col('gray', '(required without --config)')}
  ${col('yellow', '--config, -c')}   <file>       Config file for multi-service/microservices mode

${bold('OUTPUT')}
  ${col('yellow', '--output, -o')}   <dir>        Fallback output directory              ${col('gray', '[./generated]')}
  ${col('yellow', '--types-dir')}    <dir>        Output folder for types.ts             ${col('gray', '[--output value]')}
  ${col('yellow', '--services-dir')} <dir>        Output folder for service file(s)      ${col('gray', '[--output value]')}
  ${col('yellow', '--service-filename')} <name>   Service filename — use {tag} to split  ${col('gray', '[apiService.ts]')}
                               e.g. ${col('gray', '"apiService.ts"')} or ${col('gray', '"{tag}.service.ts"')}
  ${col('yellow', '--types-filename')} <name>     Types filename                         ${col('gray', '[types.ts]')}
  ${col('yellow', '--shared-filename')} <name>    Shared types filename                  ${col('gray', '[shared.ts]')}
  ${col('yellow', '--ts-nocheck')}               Prepend // @ts-nocheck & eslint-disable to files

${bold('IMPORT PATHS')}
  ${col('yellow', '--types-import')}  <path>       Import path for types in service file  ${col('gray', '[auto-computed]')}
  ${col('yellow', '--shared-import')} <path>       Import path for shared.ts              ${col('gray', '[auto-computed]')}

${bold('CODEGEN')}
  ${col('yellow', '--enum,   -e')}   union|enum   Enum style                             ${col('gray', '[union]')}
  ${col('yellow', '--params, -p')}   object|individual  Param style                      ${col('gray', '[individual]')}
  ${col('yellow', '--prefix')}       <str>        Prefix for all generated type names
  ${col('yellow', '--include-tags')} <tags>       Only generate these tags (comma-sep, e.g. "cart,auth")
  ${col('yellow', '--exclude-tags')} <tags>       Skip these tags

${bold('AXIOS')}
  ${col('yellow', '--axios-import')}         <path>        Custom axios client import path
  ${col('yellow', '--axios-client-name')}    <name>        Client variable name           ${col('gray', '[apiClient]')}
  ${col('yellow', '--axios-client-import')}  named|default Import style                  ${col('gray', '[named]')}

${bold('CONTROL')}
  ${col('yellow', '--only')}          <name>    Run only one service from config file
  ${col('yellow', '--watch')}                   Watch for spec changes and regenerate
  ${col('yellow', '--watch-interval')} <ms>     Poll interval for watch mode            ${col('gray', '[3000]')}
  ${col('yellow', '--dry-run')}                 Print output without writing files
  ${col('yellow', '--help,   -h')}              Show this help

${bold('EXAMPLES')}
  ${col('gray', '# Single spec, all in one folder')}
  node src/cli.js -i api.json -o src/generated

  ${col('gray', '# YAML spec')}
  node src/cli.js -i api.yaml -o src/generated

  ${col('gray', '# Separate folders with auto-computed import path')}
  node src/cli.js -i api.json --types-dir src/types --services-dir src/services

  ${col('gray', '# Split into one file per tag (e.g. cart.service.ts, course.service.ts)')}
  node src/cli.js -i api.json --service-filename "{tag}.service.ts" -o src/services

  ${col('gray', '# Add prefix to all types')}
  node src/cli.js -i api.json --prefix Cinx -o src/generated

  ${col('gray', '# Only generate cart and auth endpoints')}
  node src/cli.js -i api.json --include-tags "cart,auth" -o src/generated

  ${col('gray', '# Multi-service config (microservices)')}
  node src/cli.js --config codegen.config.json
  node src/cli.js --config codegen.config.json --only auth

  ${col('gray', '# Watch mode')}
  node src/cli.js -i http://localhost:8080/v3/api-docs --watch
  node src/cli.js --config codegen.config.json --watch --watch-interval 5000

  ${col('gray', '# Custom axios instance with path alias')}
  node src/cli.js -i api.json \\
    --types-dir src/types --services-dir src/services \\
    --shared-import @/types/shared --types-import @/types/types \\
    --axios-import @/lib/apiClient --axios-client-name apiClient
`);
}

// ─── Arg parser ───────────────────────────────────────────────────────────────
function parseArgs(argv) {
  const args = argv.slice(2);

  const result = {
    input: null,
    config: null,
    only: null,
    output: './generated',
    typesDir: null,
    servicesDir: null,
    typesFilename: 'types.ts',
    sharedFilename: 'shared.ts',
    typesImport: null,
    sharedImport: null,
    serviceFilename: 'apiService.ts',
    prefix: '',
    includeTags: [],
    excludeTags: [],
    enumStyle: 'union',
    paramsStyle: 'individual',
    dryRun: false,
    watch: false,
    watchInterval: 3000,
    help: false,
    axiosImport: null,
    axiosClientName: 'apiClient',
    axiosClientImport: 'named',
    tsNoCheck: false,
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const next = args[i + 1];
    const hasNext = next && !next.startsWith('-');

    switch (arg) {
      case '--help': case '-h':
        result.help = true; break;

      case '--input': case '-i':
        if (!hasNext) die('--input requires a value');
        result.input = next; i++; break;

      case '--config': case '-c':
        if (!hasNext) die('--config requires a value');
        result.config = next; i++; break;

      case '--only':
        if (!hasNext) die('--only requires a value');
        result.only = next; i++; break;

      case '--output': case '-o':
        if (!hasNext) die('--output requires a value');
        result.output = next; i++; break;

      case '--types-dir':
        if (!hasNext) die('--types-dir requires a value');
        result.typesDir = next; i++; break;

      case '--services-dir':
        if (!hasNext) die('--services-dir requires a value');
        result.servicesDir = next; i++; break;

      case '--types-import':
        if (!hasNext) die('--types-import requires a value');
        result.typesImport = next; i++; break;

      case '--shared-import':
        if (!hasNext) die('--shared-import requires a value');
        result.sharedImport = next; i++; break;

      case '--service-filename':
        if (!hasNext) die('--service-filename requires a value');
        result.serviceFilename = next; i++; break;

      case '--types-filename':
        if (!hasNext) die('--types-filename requires a value');
        result.typesFilename = next; i++; break;

      case '--shared-filename':
        if (!hasNext) die('--shared-filename requires a value');
        result.sharedFilename = next; i++; break;

      case '--ts-nocheck': case '--tsNoCheck':
        result.tsNoCheck = true; break;

      case '--prefix':
        if (!hasNext) die('--prefix requires a value');
        result.prefix = next; i++; break;

      case '--include-tags':
        if (!hasNext) die('--include-tags requires a value');
        result.includeTags = next.split(',').map((t) => t.trim()).filter(Boolean);
        i++; break;

      case '--exclude-tags':
        if (!hasNext) die('--exclude-tags requires a value');
        result.excludeTags = next.split(',').map((t) => t.trim()).filter(Boolean);
        i++; break;

      case '--enum': case '-e':
        if (next !== 'union' && next !== 'enum') die(`--enum must be "union" or "enum", got: ${next}`);
        result.enumStyle = next; i++; break;

      case '--params': case '-p':
        if (next !== 'object' && next !== 'individual') die(`--params must be "object" or "individual", got: ${next}`);
        result.paramsStyle = next; i++; break;

      case '--axios-import':
        if (!hasNext) die('--axios-import requires a value');
        result.axiosImport = next; i++; break;

      case '--axios-client-name':
        if (!hasNext) die('--axios-client-name requires a value');
        result.axiosClientName = next; i++; break;

      case '--axios-client-import':
        if (next !== 'named' && next !== 'default') die(`--axios-client-import must be "named" or "default", got: ${next}`);
        result.axiosClientImport = next; i++; break;

      case '--dry-run':
        result.dryRun = true; break;

      case '--watch':
        result.watch = true; break;

      case '--watch-interval':
        if (!hasNext) die('--watch-interval requires a value');
        result.watchInterval = parseInt(next, 10) || 3000;
        i++; break;

      default:
        if (arg.startsWith('-')) die(`Unknown option: ${arg}. Use --help for usage.`);
    }
  }

  return result;
}

function die(msg) {
  console.error(col('red', `\n  ✗ Error: ${msg}\n`));
  process.exit(1);
}

// ─── Formatting helpers ────────────────────────────────────────────────────────
function fmtBytes(n) {
  if (n < 1024) return `${n} B`;
  return `${(n / 1024).toFixed(1)} KB`;
}
function countLines(s) {
  return (s || '').split('\n').length;
}

/** Print result files after a successful generate(). */
function printFiles(result, label) {
  if (label) console.log(col('cyan', `  ── ${label} ──`));
  for (const f of result.files) {
    const lines = countLines(f.content);
    const size = fmtBytes(Buffer.byteLength(f.content, 'utf8'));
    console.log(
      `  ${col('green', '✓')} ${col('bold', path.basename(f.path))}  ` +
      col('gray', `${lines} lines · ${size}`) +
      '\n    ' + col('gray', f.path),
    );
    console.log('');
  }
}

/** Print dry-run preview of generated content. */
function printDryRun(result) {
  function previewSection(title, content) {
    if (!content) return;
    console.log(col('cyan', `  ── ${title} `) + col('gray', '─'.repeat(Math.max(0, 44 - title.length))));
    const lines = content.split('\n');
    console.log(lines.slice(0, 30).map((l) => '  ' + l).join('\n'));
    if (lines.length > 30) console.log(col('gray', `  ... (${lines.length} lines total)`));
    console.log('');
  }

  if (result.shared && result.shared.includes('export')) {
    previewSection('shared.ts', result.shared);
  }
  previewSection('types.ts', result.types);

  if (typeof result.services === 'string') {
    previewSection('apiService.ts', result.services);
  } else {
    for (const [tag, content] of result.services) {
      previewSection(`${tag}.service.ts`, content);
    }
  }

  console.log(col('yellow', '  ⚠  Dry-run mode — no files written'));
}

// ─── Build opts from args ──────────────────────────────────────────────────────
function buildOpts(args) {
  return {
    outputDir:       args.output,
    typesDir:        args.typesDir,
    servicesDir:     args.servicesDir,
    typesFilename:   args.typesFilename,
    sharedFilename:  args.sharedFilename,
    typesImport:     args.typesImport,
    sharedImport:    args.sharedImport,
    serviceFilename: args.serviceFilename,
    prefix:          args.prefix,
    includeTags:     args.includeTags,
    excludeTags:     args.excludeTags,
    enumStyle:       args.enumStyle,
    paramsStyle:     args.paramsStyle,
    dryRun:          args.dryRun,
    axiosImport:     args.axiosImport,
    axiosClientName: args.axiosClientName,
    axiosClientImport: args.axiosClientImport,
    tsNoCheck:       args.tsNoCheck,
  };
}

// ─── Print header ──────────────────────────────────────────────────────────────
function printHeader(args) {
  console.log('');
  console.log(bold(col('cyan', '  swagger-ts-codegen')));
  console.log(col('gray', '  ─────────────────────────────────────────'));

  if (args.config) {
    console.log(`  ${col('gray', 'Config  ')} ${path.resolve(args.config)}`);
    if (args.only) console.log(`  ${col('gray', 'Only    ')} ${col('cyan', args.only)}`);
  } else {
    console.log(`  ${col('gray', 'Input   ')} ${args.input}`);
  }

  if (args.dryRun) {
    console.log(`  ${col('gray', 'Output  ')} ${col('yellow', 'dry-run (no files written)')}`);
  } else if (!args.config) {
    if (args.typesDir || args.servicesDir) {
      const tDir = args.typesDir    ? path.resolve(args.typesDir)    : path.resolve(args.output);
      const sDir = args.servicesDir ? path.resolve(args.servicesDir) : path.resolve(args.output);
      console.log(`  ${col('gray', 'Types   ')} ${tDir}`);
      console.log(`  ${col('gray', 'Services')} ${sDir}`);
    } else {
      console.log(`  ${col('gray', 'Output  ')} ${path.resolve(args.output)}`);
    }
  }

  if (args.prefix)               console.log(`  ${col('gray', 'Prefix  ')} ${col('cyan', args.prefix)}`);
  if (args.includeTags.length)   console.log(`  ${col('gray', 'Include ')} ${col('cyan', args.includeTags.join(', '))}`);
  if (args.excludeTags.length)   console.log(`  ${col('gray', 'Exclude ')} ${col('yellow', args.excludeTags.join(', '))}`);

  console.log(`  ${col('gray', 'Enums   ')} ${col('magenta', args.enumStyle)}`);
  console.log(`  ${col('gray', 'Params  ')} ${col('magenta', args.paramsStyle)}`);
  console.log(`  ${col('gray', 'Svc file')} ${col('magenta', args.serviceFilename)}`);
  console.log(`  ${col('gray', 'Types file')} ${col('magenta', args.typesFilename)}`);
  console.log(`  ${col('gray', 'Shared file')} ${col('magenta', args.sharedFilename)}`);
  if (args.tsNoCheck) {
    console.log(`  ${col('gray', 'TS NoCheck')} ${col('yellow', 'enabled')}`);
  }

  if (args.axiosImport) {
    console.log(`  ${col('gray', 'Axios   ')} ${col('magenta', args.axiosClientImport)} import ${col('cyan', args.axiosClientName)} from ${args.axiosImport}`);
  } else {
    console.log(`  ${col('gray', 'Axios   ')} ${col('magenta', 'generated default client')}`);
  }

  if (args.watch) {
    console.log(`  ${col('gray', 'Watch   ')} ${col('yellow', `every ${args.watchInterval}ms`)}`);
  }

  console.log(col('gray', '  ─────────────────────────────────────────'));
  console.log('');
}

// ─── Single mode ──────────────────────────────────────────────────────────────
async function runSingle(args) {
  const opts = buildOpts(args);

  if (args.watch) {
    console.log(col('yellow', `  ⟳ Watch mode active — polling every ${args.watchInterval}ms (Ctrl+C to stop)\n`));

    watchSingle(args.input, async (spec) => {
      try {
        const result = await generate(spec, opts);
        if (args.dryRun) {
          printDryRun(result);
        } else {
          printFiles(result);
          console.log(col('green', bold('  Generation complete!')));
        }
        console.log('');
      } catch (err) {
        console.error(col('red', `  ✗ ${err.message}`));
      }
    }, { interval: args.watchInterval });

    // Keep process alive
    process.stdin.resume();
    return;
  }

  // One-shot
  let result;
  try {
    result = await generate(args.input, opts);
  } catch (err) {
    die(err.message);
  }

  if (args.dryRun) {
    printDryRun(result);
  } else {
    printFiles(result);
    console.log(col('green', bold('  Generation complete!')));
  }
  console.log('');
}

// ─── Config / batch mode ──────────────────────────────────────────────────────
async function runConfig(args) {
  let config;
  try {
    config = loadConfig(args.config);
  } catch (err) {
    die(err.message);
  }

  // Apply --only filter
  let services = config.services;
  if (args.only) {
    services = services.filter((s) => s.name === args.only);
    if (services.length === 0) {
      die(`No service named "${args.only}" found in config. Available: ${config.services.map((s) => s.name).join(', ')}`);
    }
  }

  // CLI overrides (dry-run, watch-interval, etc.)
  const cliOverrides = {
    dryRun: args.dryRun || false,
  };

  if (args.watch) {
    const effectiveInterval = args.watchInterval || config.watchInterval || 3000;
    console.log(col('yellow', `  ⟳ Watch mode — watching ${services.length} service(s) every ${effectiveInterval}ms (Ctrl+C to stop)\n`));

    watchBatch(
      services,
      async (name, svc, spec) => {
        const svcOpts = {
          ...svc,
          ...cliOverrides,
          outputDir: svc.output || svc.outputDir || DEFAULT_OPTIONS.outputDir,
        };
        try {
          const result = await generate(spec, svcOpts);
          if (args.dryRun) {
            printDryRun(result);
          } else {
            printFiles(result, name);
            console.log(col('green', `  ✔ ${name} — done`));
          }
          console.log('');
        } catch (err) {
          console.error(col('red', `  ✗ ${name}: ${err.message}`));
        }
      },
      { interval: effectiveInterval },
    );

    process.stdin.resume();
    return;
  }

  // Batch one-shot
  const results = await generateBatch({ services }, cliOverrides);
  let anyError = false;

  for (const { name, result, error } of results) {
    if (error) {
      anyError = true;
      console.error(col('red', `  ✗ ${name}: ${error.message}`));
      console.log('');
      continue;
    }

    if (args.dryRun) {
      console.log(col('cyan', `  ── ${name} ──────────────────────────────────────`));
      printDryRun(result);
    } else {
      printFiles(result, name);
    }
  }

  if (!anyError && !args.dryRun) {
    console.log(col('green', bold('  All services generated!')));
  }
  console.log('');
}

// ─── Main ──────────────────────────────────────────────────────────────────────
async function main() {
  const args = parseArgs(process.argv);

  if (args.help) {
    printHelp();
    process.exit(0);
  }

  if (!args.config && !args.input) {
    printHelp();
    die('--input or --config is required');
  }

  printHeader(args);

  if (args.config) {
    await runConfig(args);
  } else {
    await runSingle(args);
  }
}

main().catch((err) => {
  die(err.message || String(err));
});
