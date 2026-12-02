/**
 * This program and the accompanying materials are made available under the terms of the
 * Eclipse Public License v2.0 which accompanies this distribution, and is available at
 * https://www.eclipse.org/legal/epl-v20.html
 *
 * SPDX-License-Identifier: EPL-2.0
 *
 * Copyright Contributors to the Zowe Project.
 *
 */

// Plain JS on purpose: it is loaded from .mocharc.js, before ExTester registers its TypeScript loader.
const { spawn } = require("node:child_process");
const path = require("node:path");

const MOCK_PORT = 18080;
const SERVER_ENTRY = path.resolve(__dirname, "../../../../mock-cmci/src/server.js");

let child;

async function waitForServer(port, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://localhost:${port}/__mock/health`);
      if (res.ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Mock CMCI server did not start on port ${port} within ${timeoutMs}ms`);
}

/**
 * Starts the fake CMCI server (packages/mock-cmci) with no config file, so it serves its generic defaults.
 * A test that needs different data pushes its own snippet to /__mock/config (see support/mockClient.ts).
 */
async function startMockServer() {
  const args = [SERVER_ENTRY, "--port", String(MOCK_PORT)];
  if (process.env.MOCK_DEBUG) args.push("--debug");

  child = spawn(process.execPath, args, { stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", (d) => process.env.MOCK_LOG && process.stdout.write(`[mock] ${d}`));
  child.stderr.on("data", (d) => process.stderr.write(`[mock] ${d}`));
  child.on("exit", (code) => {
    if (child && code) console.error(`[mock] exited with code ${code}`);
  });

  await waitForServer(MOCK_PORT);
}

async function stopMockServer() {
  if (!child) return;
  const proc = child;
  child = undefined;
  proc.kill();
}

module.exports = { MOCK_PORT, startMockServer, stopMockServer };
