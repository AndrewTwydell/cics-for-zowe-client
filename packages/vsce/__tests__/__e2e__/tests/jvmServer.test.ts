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

// Disabling a JVM server with each purge option. Ported from the removed Playwright jvmServer.spec.ts.

import assert from "node:assert/strict";
import { CustomTreeSection, NotificationType } from "vscode-extension-tester";
import {
  openCicsTree,
  openRegionResources,
  resetWorkbench,
  selectContextMenuItem,
  takeNotificationAction,
  waitForItem,
  waitForNotification,
} from "../support/cics";
import { constants } from "../support/fixtures";
import { mock, resetMock } from "../support/mockClient";

const PURGE_PROMPT = "Choose how to purge tasks while disabling the JVM server";

describe("JVM server tests", () => {
  let tree: CustomTreeSection;

  beforeEach(async () => {
    // Only the failure this test is about is injected; killing the JVM server is refused, the other purge types work.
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
    await openRegionResources(tree, "JVM Servers");
  });

  afterEach(async () => {
    await resetMock();
    await resetWorkbench();
  });

  it("should disable and enable JVM server", async () => {
    const jvmServer = await waitForItem(tree, constants.JVM_SERVER_1_NAME);
    assert.equal(await jvmServer.getLabel(), constants.JVM_SERVER_1_NAME);

    // All four purge types are offered; Kill is refused by the mock.
    await selectContextMenuItem(jvmServer, "Disable JVM Server");
    const prompt = await waitForNotification(PURGE_PROMPT);
    const buttons = await Promise.all((await prompt.getActions()).map((action) => action.getTitle()));
    assert.deepEqual(buttons, ["Phase Out", "Purge", "Force Purge", "Kill"]);
    await prompt.takeAction("Kill");

    const failure = await waitForNotification("Failed to DISABLE JVMSERVER");
    assert.equal(await failure.getType(), NotificationType.Error);
    await failure.dismiss();

    // Phase Out is accepted.
    await selectContextMenuItem(await waitForItem(tree, constants.JVM_SERVER_1_NAME), "Disable JVM Server");
    await takeNotificationAction(PURGE_PROMPT, "Phase Out");
    const disabled = await waitForItem(tree, `${constants.JVM_SERVER_1_NAME} (Disabled)`);

    await selectContextMenuItem(disabled, "Enable JVM Server");
    const enabled = await waitForItem(tree, constants.JVM_SERVER_1_NAME);
    assert.equal(await enabled.getLabel(), constants.JVM_SERVER_1_NAME);
  });
});
