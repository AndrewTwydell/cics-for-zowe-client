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

import { MOCK_PORT } from "../mock/mockServer";

// The mock server (packages/mock-cmci) ships its own test helper for the /__mock/* control API.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createClient } = require("../../../../mock-cmci/client");

interface MockClient {
  /** The mock server defaults plus exactly this override. Idempotent; drops mutated state. */
  configure(config: Record<string, unknown>): Promise<unknown>;
  /** Layers another override on top of the current one. */
  patch(config: Record<string, unknown>): Promise<unknown>;
  /** Back to the defaults and a clean state. */
  reset(): Promise<unknown>;
}

export const mock: MockClient = createClient(`http://localhost:${MOCK_PORT}`);

export const resetMock = () => mock.reset();
