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

// The multi-resource (table) view of the Resource Inspector. Ported from the removed Playwright tableView.spec.ts.

import assert from "node:assert/strict";
import { CustomTreeSection } from "vscode-extension-tester";
import {
  closeWebviewMenu,
  getInspectorText,
  getOpenWebviewMenuItems,
  getTableHeaders,
  getTableRowNames,
  isTableHeaderSticky,
  openCicsTree,
  openRegionResources,
  openWebviewKebabMenu,
  refreshInspector,
  resetWorkbench,
  searchTable,
  selectContextMenuItem,
  waitForNotification,
  waitForTableRows,
} from "../support/cics";
import { constants } from "../support/fixtures";
import { resetMock } from "../support/mockClient";

/** Resources generated per type and region by default. */
const PROGRAM_COUNT = 10;

describe("Table View tests", () => {
  let tree: CustomTreeSection;

  beforeEach(async () => {
    await resetMock();
    tree = await openCicsTree();
    const programs = await openRegionResources(tree, "Programs");
    await selectContextMenuItem(programs, "View in table");
    await getTableHeaders();
  });

  afterEach(async () => {
    await resetMock();
    await resetWorkbench();
  });

  it("should show a column for the name and one for each attribute, with the first column sticky", async () => {
    const headers = await getTableHeaders();
    assert.equal(headers[0], "RESOURCE");
    for (const header of ["STATUS", "USE COUNT", "LIBRARY"]) {
      assert.ok(headers.includes(header), `Expected a ${header} column, got: ${headers.join(" | ")}`);
    }
    assert.ok(await isTableHeaderSticky(0), "The RESOURCE column header should be sticky");

    // The breadcrumb names the resource type.
    assert.ok((await getInspectorText()).includes("Programs"));
  });

  it("should list every resource of the type in a row", async () => {
    const names = await waitForTableRows((rows) => rows.length === PROGRAM_COUNT, `${PROGRAM_COUNT} rows`);
    assert.ok(names.includes(constants.PROGRAM_1_NAME));
    assert.ok(names.includes(constants.PROGRAM_2_NAME));
  });

  it("should filter the rows with the search box and restore them when it is cleared", async () => {
    await waitForTableRows((rows) => rows.length === PROGRAM_COUNT, `${PROGRAM_COUNT} rows`);

    // Matches PROG1 and PROG10 (and nothing else) because the search covers every column.
    await searchTable("PROG1");
    const filtered = await waitForTableRows((rows) => rows.length < PROGRAM_COUNT, "fewer rows once filtered");
    assert.deepEqual(filtered.sort(), [constants.PROGRAM_1_NAME, "PROG10"].sort());

    await searchTable("");
    await waitForTableRows((rows) => rows.length === PROGRAM_COUNT, `all ${PROGRAM_COUNT} rows again after clearing the search`);

    await searchTable("NOSUCHPROGRAM");
    await waitForTableRows((rows) => rows.length === 0, "no rows when nothing matches");
    assert.ok((await getInspectorText()).includes("No results found"));
  });

  it("should refresh the table", async () => {
    await refreshInspector();
    await waitForNotification("Refreshing...");

    await getTableHeaders();
    await waitForTableRows((rows) => rows.length === PROGRAM_COUNT, `${PROGRAM_COUNT} rows after refreshing`);
    assert.ok((await getTableRowNames()).includes(constants.PROGRAM_1_NAME));
  });

  it("should offer the resource's actions from the menu of a row", async () => {
    await openWebviewKebabMenu(0);
    const items = await getOpenWebviewMenuItems();
    await closeWebviewMenu();

    for (const label of ["Disable Program", "New Copy", "Copy Name", "Compare to..."]) {
      assert.ok(items.includes(label), `"${label}" should be offered for a row, got: ${items.join(" | ")}`);
    }
  });
});
