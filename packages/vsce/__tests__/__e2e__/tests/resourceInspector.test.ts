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

// Webview (the Resource Inspector is a WebviewView in the bottom panel).
// Ported from the removed Playwright resourceInspector.spec.ts.

import assert from "node:assert/strict";
import { By, CustomTreeSection, VSBrowser } from "vscode-extension-tester";
import {
  expandTo,
  openCicsTree,
  resetWorkbench,
  selectContextMenuItem,
  waitForItem,
  waitForNotification,
  withResourceInspector,
} from "../support/cics";
import { constants } from "../support/fixtures";
import { resetMock } from "../support/mockClient";

describe("Resource Inspector tests", () => {
  let tree: CustomTreeSection;

  beforeEach(async () => {
    await resetMock();
    tree = await openCicsTree();
    await expandTo(tree, constants.PROFILE_NAME, constants.CICSPLEX_NAME, "Regions", constants.REGION_NAME, "Programs");
    const item = await waitForItem(tree, constants.PROGRAM_1_NAME);
    await selectContextMenuItem(item, "Inspect Resource");
  });

  afterEach(async () => {
    await resetMock();
    await resetWorkbench();
  });

  it("should have a filterable table", async () => {
    await withResourceInspector(async (view) => {
      const driver = VSBrowser.instance.driver;
      const root = await driver.wait(async () => (await view.findWebElements(By.id("webviewRoot")))[0], 20_000);
      await driver.wait(
        // The name and type are separate elements, so getText() separates them with whitespace.
        async () => (await root.getText()).replace(/\s+/g, "").includes(`${constants.PROGRAM_1_NAME}(Program)`),
        20_000,
        "Resource name and type should be visible"
      );
      // Attribute names are upper-cased by CSS and getText() returns the rendered text.
      assert.ok((await root.getText()).toLowerCase().includes("cedfstatus"), "cedfstatus attribute should be visible");

      const filter = await view.findWebElement(By.css("input"));
      await filter.sendKeys("library");
      assert.equal(await filter.getAttribute("value"), "library");
      await driver.wait(async () => (await root.getText()).includes("Status: ENABLED"), 5_000, "Status should be visible after filtering");
    });
  });

  it("should refresh resource when clicking the refresh icon", async () => {
    await withResourceInspector(async (view) => {
      const driver = VSBrowser.instance.driver;
      const root = await driver.wait(async () => (await view.findWebElements(By.id("webviewRoot")))[0], 20_000);
      await driver.wait(async () => (await root.getText()).includes("Status: ENABLED"), 20_000);

      await (await view.findWebElement(By.id("refresh-icon"))).click();
    });
    await waitForNotification("Refreshing...");
  });
});
