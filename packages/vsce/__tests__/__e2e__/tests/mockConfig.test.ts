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

// Per-test data pushed to the mock server's /__mock/config route (PUT = configure, PATCH = layer on top),
// instead of relying only on the mock server's generic defaults.

import assert from "node:assert/strict";
import { CustomTreeSection, NotificationType } from "vscode-extension-tester";
import { expandTo, openCicsTree, resetWorkbench, selectContextMenuItem, waitForItem, waitForNotification } from "../support/cics";
import { constants } from "../support/fixtures";
import { mock, resetMock } from "../support/mockClient";

describe("Mock server configuration", () => {
  let tree: CustomTreeSection;

  /** Opens the tree after the mock has been configured: expanding is what makes the extension fetch. */
  async function openPrograms() {
    tree = await openCicsTree();
    await expandTo(tree, constants.PROFILE_NAME, constants.CICSPLEX_NAME, "Regions", constants.REGION_NAME, "Programs");
  }

  beforeEach(async () => {
    await resetMock();
  });

  afterEach(async () => {
    await resetMock();
    await resetWorkbench();
  });

  it("should show records overridden and added through PUT /__mock/config", async () => {
    // Items merge with the generated defaults by name + region: PROG1 changes, NEWPROG is added, PROG2.. are untouched.
    await mock.configure({
      resources: {
        CICSProgram: {
          items: [
            { name: constants.PROGRAM_1_NAME, in: { region: constants.REGION_NAME }, attributes: { status: "DISABLED" } },
            { name: "NEWPROG", in: { region: constants.REGION_NAME }, attributes: { newcopycnt: "7" } },
          ],
        },
      },
    });
    await openPrograms();

    await waitForItem(tree, `${constants.PROGRAM_1_NAME} (Disabled)`);
    await waitForItem(tree, "NEWPROG (New copy count: 7)");
    await waitForItem(tree, constants.PROGRAM_2_NAME);
  });

  it("should inject an error rule layered on with PATCH /__mock/config", async () => {
    await mock.configure({});
    await mock.patch({
      rules: [
        {
          name: "prog2-disable-fails",
          when: { op: "action", resource: "CICSProgram", action: "DISABLE", region: constants.REGION_NAME, name: constants.PROGRAM_2_NAME },
          then: { cmci: { response: 1038, response2: 1361, resp: 16, resp2: 1, eibfn: "SET PROGRAM" } },
        },
      ],
    });
    await openPrograms();

    // PROG1 is not matched by the rule, so only PROG2 fails.
    const item = await waitForItem(tree, constants.PROGRAM_2_NAME);
    await selectContextMenuItem(item, "Disable Program");

    const error = await waitForNotification(`Failed to DISABLE PROGRAM ${constants.PROGRAM_2_NAME}`);
    assert.equal(await error.getType(), NotificationType.Error);
    assert.ok((await error.getMessage()).includes("RESP: 16 (INVREQ) and RESP2: 1."));
  });
});
