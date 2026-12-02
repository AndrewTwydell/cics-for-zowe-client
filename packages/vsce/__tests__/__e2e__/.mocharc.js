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

const path = require("node:path");
const { startMockServer, stopMockServer } = require("./mock/mockServer");

// Ensure ZOWE_CLI_HOME is set in an OS-agnostic manner so Zowe Explorer is isolated
if (!process.env.ZOWE_CLI_HOME) {
  process.env.ZOWE_CLI_HOME = path.resolve(__dirname, "../../.extester/zowe-home");
}

// This file must stay plain JS: ExTester loads it before it registers its TypeScript loader.
module.exports = {
  timeout: 60_000,
  retries: 2,
  // Run once, after VS Code has started and before the first test file.
  globalSetup: startMockServer,
  globalTeardown: stopMockServer,
};
