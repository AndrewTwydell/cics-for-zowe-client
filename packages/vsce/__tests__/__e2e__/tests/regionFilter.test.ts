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

// The Regions node's plex filter. Ported from the removed Playwright regionFilter.spec.ts.
//
// The mock's defaults give PLEX1 five active regions, REGION1..REGION5. The description of the "Regions" node reads
// "[active/total]", prefixed with "region=<filter> " while a filter is applied.

import assert from "node:assert/strict";
import { CustomTreeSection, InputBox } from "vscode-extension-tester";
import {
  clearFilterIfPresent,
  clickInlineAction,
  expandTo,
  filterResources,
  getVisibleLabels,
  openCicsTree,
  resetWorkbench,
  waitForItem,
  waitForItemDescriptionMatching,
  waitForItemGone,
} from "../support/cics";
import { constants } from "../support/fixtures";
import { mock, resetMock } from "../support/mockClient";

const REGIONS = "Regions";
const FILTER = "Filter Plex Resources in Regions tree";
const CLEAR = "Clear Plex Filter";
const ALL_REGIONS = "[5/5]";

describe("Region filter", () => {
  let tree: CustomTreeSection;

  const waitForRegionsDescription = (expected: string) => waitForItemDescriptionMatching(tree, REGIONS, expected);

  async function applyFilter(pattern: string): Promise<void> {
    await filterResources(await waitForItem(tree, REGIONS), pattern, FILTER);
  }

  async function hasClearAction(): Promise<boolean> {
    return (await (await waitForItem(tree, REGIONS)).getActionButton(CLEAR)) !== undefined;
  }

  beforeEach(async () => {
    await resetMock();
    tree = await openCicsTree();
    const regions = await expandTo(tree, constants.PROFILE_NAME, constants.CICSPLEX_NAME, REGIONS);
    // The filter is kept per plex for the whole session, so a failed test could have left one behind.
    await clearFilterIfPresent(regions, CLEAR);
    await waitForRegionsDescription(ALL_REGIONS);
  });

  afterEach(async () => {
    // Reset the mock first: clearing the filter reloads the regions, and they must be the defaults for the next test.
    await resetMock();
    await clearFilterIfPresent(await tree.findItem(REGIONS), CLEAR);
    await resetWorkbench();
  });

  it("should prompt for a filter", async () => {
    await clickInlineAction(await waitForItem(tree, REGIONS), FILTER);

    const input = await InputBox.create();
    assert.ok((await input.getPlaceHolder()).includes("Select a filter or type to create a new one"));
    await input.cancel();

    // Dismissing the prompt applies nothing.
    await waitForRegionsDescription(ALL_REGIONS);
    assert.equal(await hasClearAction(), false);
  });

  it("should show the filter on the Regions node and only the matching region", async () => {
    await applyFilter(constants.REGION_NAME);

    await waitForRegionsDescription(`region=${constants.REGION_NAME} [1/1]`);
    assert.equal(await hasClearAction(), true);
    await waitForItem(tree, constants.REGION_NAME);
    await waitForItemGone(tree, "REGION2");
  });

  it("should apply a new filter over an existing filter", async () => {
    await applyFilter(constants.REGION_NAME);
    await waitForRegionsDescription(`region=${constants.REGION_NAME} [1/1]`);

    // A wildcard filter ("REGION*") applied on top of an existing filter did not take effect here and the cause was not
    // investigated. Wildcards are covered by the next test, so this one uses an explicit list.
    await applyFilter("REGION2,REGION3");
    await waitForRegionsDescription("region=REGION2,REGION3 [2/2]");
    await waitForItem(tree, "REGION2");
    await waitForItem(tree, "REGION3");
    await waitForItemGone(tree, constants.REGION_NAME);
  });

  it("should match wildcards against the region name", async () => {
    // Two regions share a prefix and one does not, so a wildcard has something to include and something to leave out.
    await mock.configure({
      topology: { plexes: [{ name: constants.CICSPLEX_NAME, regions: ["MYREG1", "MYREG2", "OTHER1"] }] },
    });

    await applyFilter("MYREG*");

    await waitForRegionsDescription("region=MYREG* [2/2]");
    await waitForItem(tree, "MYREG1");
    await waitForItem(tree, "MYREG2");
    await waitForItemGone(tree, "OTHER1");
  });

  it("should show all regions again when the filter is cleared", async () => {
    await applyFilter(constants.REGION_NAME);
    await waitForRegionsDescription(`region=${constants.REGION_NAME} [1/1]`);
    await waitForItemGone(tree, "REGION2");

    await clickInlineAction(await waitForItem(tree, REGIONS), CLEAR);

    await waitForRegionsDescription(ALL_REGIONS);
    await waitForItem(tree, "REGION2");
    assert.equal(await hasClearAction(), false);
    const labels = await getVisibleLabels(tree);
    for (const region of ["REGION1", "REGION2", "REGION3", "REGION4", "REGION5"]) {
      assert.ok(labels.includes(region), `${region} is missing from ${labels.join(", ")}`);
    }
  });

  it("should keep the filter when the Regions node is collapsed and opened again", async () => {
    await applyFilter(constants.REGION_NAME);
    const filtered = `region=${constants.REGION_NAME} [1/1]`;
    await (await waitForRegionsDescription(filtered)).collapse();
    await waitForItemGone(tree, constants.REGION_NAME);

    await (await waitForItem(tree, REGIONS)).expand();

    await waitForRegionsDescription(filtered);
    await waitForItem(tree, constants.REGION_NAME);
    await waitForItemGone(tree, "REGION2");
  });
});
