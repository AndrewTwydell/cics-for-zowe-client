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

// Enabling and disabling a library. Ported from the first half of the removed Playwright library.spec.ts;
// "Show in Data Sets View" is in libraryDataSets.test.ts (Batch 4).

import assert from "node:assert/strict";
import { CustomTreeSection } from "vscode-extension-tester";
import { openCicsTree, openRegionResources, resetWorkbench, selectContextMenuItem, waitForItem } from "../support/cics";
import { constants } from "../support/fixtures";
import { resetMock } from "../support/mockClient";

describe("Library tests", () => {
  let tree: CustomTreeSection;

  beforeEach(async () => {
    await resetMock();
    tree = await openCicsTree();
    await openRegionResources(tree, "Libraries");
  });

  afterEach(async () => {
    await resetMock();
    await resetWorkbench();
  });

  it("should enable and disable a library", async () => {
    const library = await waitForItem(tree, constants.LIBRARY_1_NAME);
    assert.equal(await library.getLabel(), constants.LIBRARY_1_NAME);

    await selectContextMenuItem(library, "Disable Library");
    const disabled = await waitForItem(tree, `${constants.LIBRARY_1_NAME} (Disabled)`);

    await selectContextMenuItem(disabled, "Enable Library");
    const enabled = await waitForItem(tree, constants.LIBRARY_1_NAME);
    assert.equal(await enabled.getLabel(), constants.LIBRARY_1_NAME);
  });
});
