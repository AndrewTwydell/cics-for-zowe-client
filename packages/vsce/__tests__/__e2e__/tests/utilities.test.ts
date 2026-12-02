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

// Commands, quick picks and notifications. Ported from the removed Playwright utilities.spec.ts.

import assert from "node:assert/strict";
import { InputBox, Workbench } from "vscode-extension-tester";
import { openCicsTree, resetWorkbench, waitForNotification } from "../support/cics";
import { constants } from "../support/fixtures";
import { mock, resetMock } from "../support/mockClient";

describe("Utilities", () => {
  beforeEach(async () => {
    await resetMock();
    await openCicsTree();
  });

  afterEach(async () => {
    await resetMock();
    await resetWorkbench();
  });

  it("should copy user agent header", async () => {
    await new Workbench().executeCommand("Zowe Explorer for IBM CICS TS: Copy User Agent Header");
    await waitForNotification("Copied User-Agent header to clipboard");
  });

  it("should show notification if no regions found", async () => {
    // By default every plex has regions; make the second plex report that it has none.
    await mock.configure({
      rules: [
        {
          name: "no-managed-regions",
          when: { plex: constants.CICSPLEX_NAME_2, resource: "CICSManagedRegion" },
          then: { cmci: { response: 1034, response2: 1294 } },
        },
      ],
    });

    await new Workbench().executeCommand("Zowe Explorer for IBM CICS TS: Inspect CICS Resource");

    const input = await InputBox.create();
    await input.selectQuickPick("Other CICS Region");
    await input.selectQuickPick(constants.PROFILE_NAME);
    await input.selectQuickPick(constants.CICSPLEX_NAME_2);

    const notification = await waitForNotification(`No Active Regions found in ${constants.CICSPLEX_NAME_2}`);
    assert.ok((await notification.getMessage()).includes(constants.CICSPLEX_NAME_2));
  });
});
