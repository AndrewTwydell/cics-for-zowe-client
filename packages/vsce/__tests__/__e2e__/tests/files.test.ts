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

// Local and remote files in the "Files" container. Ported from the removed Playwright files.spec.ts.

import assert from "node:assert/strict";
import { CustomTreeSection } from "vscode-extension-tester";
import {
  getContextMenuLabels,
  openCicsTree,
  openRegionResources,
  resetWorkbench,
  selectContextMenuItem,
  takeNotificationAction,
  waitForItem,
} from "../support/cics";
import { constants } from "../support/fixtures";
import { mock, resetMock } from "../support/mockClient";

const BUSY_PROMPT = "Choose one of the following for the file busy condition";

describe("LocalFile tests", () => {
  let tree: CustomTreeSection;

  /** Opens the tree after the mock has been configured: expanding is what makes the extension fetch. */
  async function openFiles() {
    tree = await openCicsTree();
    await openRegionResources(tree, "Files");
  }

  beforeEach(async () => {
    await resetMock();
  });

  afterEach(async () => {
    await resetMock();
    await resetWorkbench();
  });

  it("should enable and disable a local file", async () => {
    await openFiles();

    const localFile = await waitForItem(tree, constants.LOCAL_FILE_1_NAME);
    assert.equal(await localFile.getLabel(), constants.LOCAL_FILE_1_NAME);
    await waitForItem(tree, constants.REMOTE_FILE_1_NAME);

    await selectContextMenuItem(localFile, "Disable Local File");
    await takeNotificationAction(BUSY_PROMPT, "Wait");
    const disabled = await waitForItem(tree, `${constants.LOCAL_FILE_1_NAME} (Disabled)`);

    await selectContextMenuItem(disabled, "Enable Local File");
    const enabled = await waitForItem(tree, constants.LOCAL_FILE_1_NAME);
    assert.equal(await enabled.getLabel(), constants.LOCAL_FILE_1_NAME);
  });

  it("should offer both enable and disable when a closed local file is un-enabled", async () => {
    // On a real region closing a file can leave it UNENABLED. The mock only changes the open status, so say so.
    await mock.configure({ actions: { CICSLocalFile: { CLOSE: { set: { enablestatus: "UNENABLED" } } } } });
    await openFiles();

    const localFile = await waitForItem(tree, constants.LOCAL_FILE_1_NAME);
    await selectContextMenuItem(localFile, "Close Local File");
    await takeNotificationAction(BUSY_PROMPT, "Wait");

    const closed = await waitForItem(tree, `${constants.LOCAL_FILE_1_NAME} (Unenabled) (Closed)`);
    const entries = await getContextMenuLabels(closed);
    assert.ok(entries.includes("Enable Local File"), entries.join(", "));
    assert.ok(entries.includes("Disable Local File"), entries.join(", "));
  });
});
