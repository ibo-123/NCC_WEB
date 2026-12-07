#!/usr/bin/env node
/**
 * Runs the full Vitest suite in two phases:
 *   1) unit        — pure/lib/UI/contract tests (no MongoMemoryServer)
 *   2) integration — service/security tests that boot an in-memory replica set
 *
 * Membership is defined by Vitest projects in vitest.config.mjs:
 *   --project unit | integration
 *
 * Usage:
 *   node scripts/run-all-tests.mjs            # unit + integration
 *   node scripts/run-all-tests.mjs --unit
 *   node scripts/run-all-tests.mjs --integration
 *   node scripts/run-all-tests.mjs --list
 *   npm test / npm run test:all
 *   npm run test:unit
 *   npm run test:integration
 *
 * Exit code is non-zero if any selected phase fails.
 */

import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const vitestBin = path.join(root, "node_modules", "vitest", "vitest.mjs");

/** Documented membership (must stay in sync with vitest.config.mjs projects). */
const MEMBERSHIP = {
  unit: {
    label: "Unit",
    include: ["tests/**/*.test.js"],
    exclude: [
      "tests/services/**/*.test.js",
      "tests/security/rateLimit.test.js",
      "tests/helpers/**",
      "tests/contracts/helpers/**",
    ],
  },
  integration: {
    label: "Integration",
    include: [
      "tests/services/**/*.test.js",
      "tests/security/rateLimit.test.js",
    ],
    exclude: [],
  },
};

const SUITES = {
  unit: {
    label: "Unit",
    args: ["run", "--config", "vitest.config.mjs", "--project", "unit"],
  },
  integration: {
    label: "Integration",
    args: [
      "run",
      "--config",
      "vitest.config.mjs",
      "--project",
      "integration",
      "--no-file-parallelism",
      "--testTimeout",
      "60000",
      "--hookTimeout",
      "120000",
    ],
  },
};

function printHelp() {
  console.log(`NCC DSA test runner

Usage:
  node scripts/run-all-tests.mjs [options]

Options:
  --unit           Run unit tests only
  --integration    Run integration tests only
  --list           Print suite membership and exit
  --help           Show this help

Default: run unit, then integration.
`);
}

function printList() {
  for (const [key, meta] of Object.entries(MEMBERSHIP)) {
    console.log(`${meta.label} (${key}):`);
    for (const g of meta.include) console.log(`  include  ${g}`);
    for (const g of meta.exclude) console.log(`  exclude  ${g}`);
    console.log("");
  }
}

function runVitest(suiteKey) {
  const suite = SUITES[suiteKey];
  return new Promise((resolve) => {
    console.log(`\n════════════════════════════════════════`);
    console.log(`  ${suite.label} tests`);
    console.log(`════════════════════════════════════════\n`);

    const child = spawn(process.execPath, [vitestBin, ...suite.args], {
      cwd: root,
      stdio: "inherit",
      env: {
        ...process.env,
        NODE_ENV: process.env.NODE_ENV || "test",
      },
    });

    child.on("error", (err) => {
      console.error(`Failed to start ${suite.label} tests:`, err.message);
      resolve({ key: suiteKey, label: suite.label, code: 1 });
    });

    child.on("close", (code) => {
      resolve({ key: suiteKey, label: suite.label, code: code ?? 1 });
    });
  });
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    printHelp();
    process.exit(0);
  }
  if (argv.includes("--list")) {
    printList();
    process.exit(0);
  }

  const onlyUnit = argv.includes("--unit");
  const onlyIntegration = argv.includes("--integration");
  if (onlyUnit && onlyIntegration) {
    console.error("Choose at most one of --unit / --integration.");
    process.exit(2);
  }

  const phases = onlyUnit
    ? ["unit"]
    : onlyIntegration
      ? ["integration"]
      : ["unit", "integration"];

  const started = Date.now();
  const results = [];
  for (const phase of phases) {
    results.push(await runVitest(phase));
  }

  const elapsedSec = ((Date.now() - started) / 1000).toFixed(1);
  console.log(`\n────────────────────────────────────────`);
  console.log(`Summary (${elapsedSec}s)`);
  for (const r of results) {
    const mark = r.code === 0 ? "PASS" : "FAIL";
    console.log(`  [${mark}] ${r.label}`);
  }
  console.log(`────────────────────────────────────────\n`);

  const failed = results.some((r) => r.code !== 0);
  process.exit(failed ? 1 : 0);
}

main();
