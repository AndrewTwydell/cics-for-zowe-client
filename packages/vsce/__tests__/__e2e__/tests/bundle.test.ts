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

// "Show Bundle Directory" hands the bundle's directory to Zowe Explorer's USS view. Ported from the removed Playwright bundle.spec.ts.
// The USS listing comes from the z/OSMF routes in support/zosmf.ts.

import assert from "node:assert/strict";
import { CustomTreeSection } from "vscode-extension-tester";
import {
  ZoweSection,
  getVisibleLabels,
  isZoweSectionExpanded,
  openCicsTree,
  openRegionResources,
  openZoweSection,
  resetWorkbench,
  selectContextMenuItem,
  waitForItem,
  waitForItemDescriptionMatching,
} from "../support/cics";
import { constants } from "../support/fixtures";
import { mock, resetMock } from "../support/mockClient";
import { useZosmfRoutes, ussDirectoryRoute } from "../support/zosmf";

const BUNDLE_DIR = "/u/expauto/bundles/test_plugin_1.0.1";
const WAR = "test_app-0.0.1-SNAPSHOT.war";
const WAR_BUNDLE = "test_app-0.0.1-SNAPSHOT.warbundle";

describe("Bundle tests", () => {
  let tree: CustomTreeSection;

  beforeEach(async () => {
    await resetMock();
    await mock.configure({
      resources: {
        CICSBundle: { items: [{ name: constants.BUNDLE_1_NAME, in: { region: constants.REGION_NAME }, attributes: { bundledir: BUNDLE_DIR } }] },
      },
    });
    // After `configure`, which replaces the override and would drop the routes.
    await useZosmfRoutes(
      ussDirectoryRoute(BUNDLE_DIR, [
        { name: "META-INF", mode: "drwxrwx---" },
        { name: WAR, size: 4096 },
        { name: WAR_BUNDLE, size: 512 },
      ])
    );
    tree = await openCicsTree();
    await openRegionResources(tree, "Bundles");
  });

  afterEach(async () => {
    await resetMock();
    await resetWorkbench();
  });

  it("should show the bundle directory in the USS view", async () => {
    const bundle = await waitForItem(tree, constants.BUNDLE_1_NAME);
    await selectContextMenuItem(bundle, "Show Bundle Directory");

    const uss = await openZoweSection(ZoweSection.USS);
    assert.ok(await isZoweSectionExpanded(ZoweSection.USS), "the USS section should be expanded");
    // The session node carries the directory as its description, and the directory's contents sit directly under it.
    const session = await waitForItemDescriptionMatching(uss, constants.ZOSMF_PROFILE_NAME, BUNDLE_DIR);
    // Ensure the session node is expanded so its children (the directory contents) are rendered.
    if (!(await session.isExpanded())) {
      await session.expand();
    }
    await waitForItem(uss, WAR);
    await waitForItem(uss, WAR_BUNDLE);

    const labels = await getVisibleLabels(uss);
    assert.ok(labels.includes("META-INF"), `the bundle's META-INF directory should be listed, got: ${labels.join(" | ")}`);
  });
});
