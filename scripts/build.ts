#!/usr/bin/env bun

import { $ } from "bun";
import { symlink, unlink } from "node:fs/promises";
import { existsSync } from "node:fs";

const BUN_BIN = `${process.env.HOME}/.bun/bin`;
const CLI_PATH = `${import.meta.dir}/../src/cli.ts`;
const SYMLINK_PATH = `${BUN_BIN}/browser`;

// Remove existing symlink if present
if (existsSync(SYMLINK_PATH)) {
  await unlink(SYMLINK_PATH);
}

// Create symlink
await symlink(CLI_PATH, SYMLINK_PATH);

console.log(`Linked browser -> ${CLI_PATH}`);
