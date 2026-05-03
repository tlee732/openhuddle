import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadEnvFile } from "../src/shared/env.ts";
import { tempDir } from "./helpers.ts";

// Tests mutate process.env, so each test scrubs its own keys to avoid leaking
// into siblings.

test("env: loads KEY=value pairs", () => {
  const dir = tempDir();
  const file = join(dir.path, ".env");
  writeFileSync(file, "OH_TEST_K1=v1\nOH_TEST_K2=v2\n");
  delete process.env.OH_TEST_K1;
  delete process.env.OH_TEST_K2;
  try {
    const result = loadEnvFile(file);
    assert.equal(result.loaded, true);
    assert.deepStrictEqual(result.setKeys.sort(), ["OH_TEST_K1", "OH_TEST_K2"]);
    assert.equal(process.env.OH_TEST_K1, "v1");
    assert.equal(process.env.OH_TEST_K2, "v2");
  } finally {
    delete process.env.OH_TEST_K1;
    delete process.env.OH_TEST_K2;
    dir.cleanup();
  }
});

test("env: skips comments and blanks", () => {
  const dir = tempDir();
  const file = join(dir.path, ".env");
  writeFileSync(file, "# comment\n\nOH_TEST_REAL=value\n");
  delete process.env.OH_TEST_REAL;
  try {
    loadEnvFile(file);
    assert.equal(process.env.OH_TEST_REAL, "value");
  } finally {
    delete process.env.OH_TEST_REAL;
    dir.cleanup();
  }
});

test("env: strips matching quotes", () => {
  const dir = tempDir();
  const file = join(dir.path, ".env");
  writeFileSync(file, `OH_TEST_DOUBLE="quoted"\nOH_TEST_SINGLE='quoted'\nOH_TEST_BARE=plain\n`);
  ["OH_TEST_DOUBLE", "OH_TEST_SINGLE", "OH_TEST_BARE"].forEach((k) => delete process.env[k]);
  try {
    loadEnvFile(file);
    assert.equal(process.env.OH_TEST_DOUBLE, "quoted");
    assert.equal(process.env.OH_TEST_SINGLE, "quoted");
    assert.equal(process.env.OH_TEST_BARE, "plain");
  } finally {
    ["OH_TEST_DOUBLE", "OH_TEST_SINGLE", "OH_TEST_BARE"].forEach((k) => delete process.env[k]);
    dir.cleanup();
  }
});

test("env: real process.env wins over file (no override)", () => {
  const dir = tempDir();
  const file = join(dir.path, ".env");
  writeFileSync(file, "OH_TEST_PRECEDENCE=from-file\n");
  process.env.OH_TEST_PRECEDENCE = "from-shell";
  try {
    const result = loadEnvFile(file);
    assert.equal(process.env.OH_TEST_PRECEDENCE, "from-shell", "shell value must not be overridden");
    assert.ok(!result.setKeys.includes("OH_TEST_PRECEDENCE"));
  } finally {
    delete process.env.OH_TEST_PRECEDENCE;
    dir.cleanup();
  }
});

test("env: missing file is a no-op (no throw)", () => {
  const result = loadEnvFile("/tmp/openhuddle-definitely-not-here-" + Math.random());
  assert.equal(result.loaded, false);
  assert.deepStrictEqual(result.setKeys, []);
});

test("env: malformed lines (no =) skipped silently", () => {
  const dir = tempDir();
  const file = join(dir.path, ".env");
  writeFileSync(file, "junk_with_no_equals\nOH_TEST_OK=fine\n");
  delete process.env.OH_TEST_OK;
  try {
    const result = loadEnvFile(file);
    assert.deepStrictEqual(result.setKeys, ["OH_TEST_OK"]);
  } finally {
    delete process.env.OH_TEST_OK;
    dir.cleanup();
  }
});
