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

// "Show in Data Sets View" on a library's data set. Ported from the second half of the removed Playwright library.spec.ts.
// The data set listing comes from the z/OSMF routes in support/zosmf.ts.

import assert from "node:assert/strict";
import { CustomTreeSection } from "vscode-extension-tester";
import {
  ZoweSection,
  isZoweSectionExpanded,
  openCicsTree,
  openRegionResources,
  openZoweSection,
  resetWorkbench,
  selectContextMenuItem,
  waitForItem,
  waitForItemLabelMatching,
} from "../support/cics";
import { constants } from "../support/fixtures";
import { resetMock } from "../support/mockClient";
import { dataSetRoutes, useZosmfRoutes } from "../support/zosmf";

describe("Library data set tests", () => {
  let tree: CustomTreeSection;

  beforeEach(async () => {
    await resetMock();
    await useZosmfRoutes(dataSetRoutes(constants.LIBRARY_DS_1_NAME, [{ dsname: constants.LIBRARY_DS_1_NAME }]));
    tree = await openCicsTree();
    await openRegionResources(tree, "Libraries");
  });

  afterEach(async () => {
    await resetMock();
    await resetWorkbench();
  });

  it("should show the library data set in the Data Sets view", async () => {
    assert.equal(await isZoweSectionExpanded(ZoweSection.DATA_SETS), false, "the Data Sets section should start collapsed");

    const library = await waitForItem(tree, constants.LIBRARY_1_NAME);
    await library.expand();
    const dataSet = await waitForItem(tree, constants.LIBRARY_DS_1_NAME);
    await selectContextMenuItem(dataSet, "Show in Data Sets View");

    const dataSets = await openZoweSection(ZoweSection.DATA_SETS);
    assert.ok(await isZoweSectionExpanded(ZoweSection.DATA_SETS), "the Data Sets section should be expanded");
    await waitForItemLabelMatching(dataSets, new RegExp(constants.ZOSMF_PROFILE_NAME));
    await waitForItem(dataSets, constants.LIBRARY_DS_1_NAME);
  });
});
