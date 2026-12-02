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

// Error responses injected through the mock server. Ported from the removed Playwright error.spec.ts.

import assert from "node:assert/strict";
import { CustomTreeSection, NotificationType } from "vscode-extension-tester";
import { expandTo, openCicsTree, resetWorkbench, selectContextMenuItem, waitForItem, waitForNotification } from "../support/cics";
import { constants } from "../support/fixtures";
import { mock, resetMock } from "../support/mockClient";

describe("Error scenarios", () => {
  let tree: CustomTreeSection;

  beforeEach(async () => {
    // Everything else is the mock's defaults; only the failure this test is about is injected.
    await mock.configure({
      rules: [
        {
          name: "jvm-kill-fails",
          when: { op: "action", resource: "CICSJVMServer", action: "DISABLE", params: { PURGETYPE: "KILL" } },
          then: { cmci: { response: 1038, response2: 1361, resp: 16, resp2: 10, eibfn: "SET JVMSERVER" } },
        },
      ],
    });
    tree = await openCicsTree();
    await expandTo(tree, constants.PROFILE_NAME, constants.CICSPLEX_NAME, "Regions", constants.REGION_NAME, "JVM Servers");
  });

  afterEach(async () => {
    await resetMock();
    await resetWorkbench();
  });

  it("jvm server throws error when killing it", async () => {
    const item = await waitForItem(tree, constants.JVM_SERVER_1_NAME);
    await selectContextMenuItem(item, "Disable JVM Server");

    // The purge type choice is a modal-less notification with buttons.
    const prompt = await waitForNotification("Choose how to purge tasks");
    await prompt.takeAction("Kill");

    const error = await waitForNotification("Failed to DISABLE JVMSERVER");
    assert.equal(await error.getType(), NotificationType.Error);
    const message = await error.getMessage();
    assert.ok(
      message.includes(
        `Failed to DISABLE JVMSERVER ${constants.JVM_SERVER_1_NAME} on profile ${constants.PROFILE_NAME} with API: PERFORM SET, RESP: 16 (INVREQ) and RESP2: 10.`
      ),
      message
    );
  });
});
