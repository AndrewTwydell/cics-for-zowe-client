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

// Inspecting a region from the tree and from the command palette. Ported from the removed Playwright inspectRegion.spec.ts.

import assert from "node:assert/strict";
import { CustomTreeSection, VSBrowser, Workbench } from "vscode-extension-tester";
import {
  expandTo,
  getInspectorText,
  inspectResource,
  openCicsTree,
  pickQuickPick,
  resetWorkbench,
  searchTable,
  waitForInspectorText,
  waitForItem,
} from "../support/cics";
import { constants } from "../support/fixtures";
import { resetMock } from "../support/mockClient";

describe("Inspect Region tests", () => {
  let tree: CustomTreeSection;

  beforeEach(async () => {
    await resetMock();
    tree = await openCicsTree();
  });

  afterEach(async () => {
    await resetMock();
    await resetWorkbench();
  });

  it("should inspect a region from the tree and filter its attributes", async () => {
    await expandTo(tree, constants.PROFILE_NAME, constants.CICSPLEX_NAME, "Regions");
    const region = await waitForItem(tree, constants.REGION_NAME);
    await inspectResource(region, `${constants.REGION_NAME}(Region)`, "Inspect Region");

    // "secbypass" is an attribute row that does not contain "name"; "cmasname" does. The highlights above the table
    // spell their keys "Security Bypass" and "CICS Name", so these strings only match the attribute table.
    const text = async () => (await getInspectorText()).toLowerCase();
    assert.ok((await text()).includes("secbypass"), "secbypass should be listed before filtering");

    await searchTable("name");
    await VSBrowser.instance.driver.wait(
      async () => !(await text()).includes("secbypass"),
      5_000,
      "Attributes that do not match the filter should be hidden"
    );
    assert.ok((await text()).includes("cmasname"), "The cmasname attribute matches the filter and should stay");
  });

  it("should inspect a region from the command palette", async () => {
    await new Workbench().executeCommand("Zowe Explorer for IBM CICS TS: Inspect CICS Region");
    await pickQuickPick(constants.PROFILE_NAME);
    await pickQuickPick(constants.CICSPLEX_NAME);
    await pickQuickPick(constants.REGION_NAME);

    await waitForInspectorText(`${constants.REGION_NAME}(Region)`);
    await waitForInspectorText(`CICS Name: ${constants.REGION_NAME}`);
  });
});
