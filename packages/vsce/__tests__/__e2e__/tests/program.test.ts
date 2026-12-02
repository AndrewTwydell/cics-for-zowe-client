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

// Tree + context menu. Ported from the removed Playwright program.spec.ts.

import assert from "node:assert/strict";
import { CustomTreeSection } from "vscode-extension-tester";
import { expandTo, openCicsTree, resetWorkbench, selectContextMenuItem, waitForItem } from "../support/cics";
import { constants } from "../support/fixtures";
import { resetMock } from "../support/mockClient";

describe("Program tests", () => {
  let tree: CustomTreeSection;

  beforeEach(async () => {
    await resetMock();
    tree = await openCicsTree();
    await expandTo(tree, constants.PROFILE_NAME, constants.CICSPLEX_NAME, "Regions", constants.REGION_NAME, "Programs");
  });

  afterEach(async () => {
    await resetMock();
    await resetWorkbench();
  });

  it("should enable and disable a program", async () => {
    const item = await waitForItem(tree, constants.PROGRAM_1_NAME);
    assert.equal(await item.getLabel(), constants.PROGRAM_1_NAME);

    await selectContextMenuItem(item, "Disable Program");
    const disabled = await waitForItem(tree, `${constants.PROGRAM_1_NAME} (Disabled)`);

    await selectContextMenuItem(disabled, "Enable Program");
    const enabled = await waitForItem(tree, constants.PROGRAM_1_NAME);
    assert.equal(await enabled.getLabel(), constants.PROGRAM_1_NAME);
  });

  it("should new copy a program", async () => {
    const item = await waitForItem(tree, constants.PROGRAM_1_NAME);
    await selectContextMenuItem(item, "New Copy");
    await waitForItem(tree, `${constants.PROGRAM_1_NAME} (New copy count: 1)`);
  });
});
