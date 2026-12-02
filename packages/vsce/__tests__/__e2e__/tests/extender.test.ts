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

// Extenders. The extender extension is not part of the setup: this file installs it through the Extensions view, tests it and
// uninstalls it again, so no other test runs with it present (and cleanRun.js removes it if a run was killed halfway).
// Ported from the removed Playwright extender.spec.ts.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { CustomTreeSection, Workbench } from "vscode-extension-tester";
import {
  closeWebviewMenu,
  expandTo,
  getInstalledExtensionIds,
  getOpenWebviewMenuItems,
  installVsix,
  openCicsTree,
  openWebviewKebabMenu,
  resetWorkbench,
  selectContextMenuItem,
  uninstallExtension,
  waitForItem,
  waitForNotification,
} from "../support/cics";
import { constants } from "../support/fixtures";
import { resetMock } from "../support/mockClient";

const ACTION_NAME = "MY TEST ACTION";
const EXTENDER_ID = "zowe.cics-extension-extender";
const EXTENDER_NAME = "cics-extension-extender";
// Built by `test:e2e:setupExtenderExtension`.
const EXTENDER_DIR = path.resolve(__dirname, "../resources/extender-extension");

describe("Extender tests", () => {
  let tree: CustomTreeSection;

  /** Opens the Resource Inspector for PROG1 and returns the labels shown in its kebab menu. */
  async function inspectProgramAndOpenMenu(): Promise<string[]> {
    const item = await waitForItem(tree, constants.PROGRAM_1_NAME);
    await selectContextMenuItem(item, "Inspect Resource");

    await openWebviewKebabMenu();
    const labels = await getOpenWebviewMenuItems();
    await closeWebviewMenu();
    return labels;
  }

  before(async () => {
    const vsix = fs.readdirSync(EXTENDER_DIR).find((file) => file.endsWith(".vsix"));
    assert.ok(vsix, `No extender .vsix in ${EXTENDER_DIR}; run pnpm run test:e2e:setup`);
    assert.ok(!getInstalledExtensionIds().includes(EXTENDER_ID), "the extender extension should not be installed when the suite starts");

    await resetMock();
    // Install only once Zowe Explorer and the CICS extension are up. Installed during their start-up, the extender can wait on the
    // CICS API for longer than the notification wait below.
    await openCicsTree();
    await installVsix(path.join(EXTENDER_DIR, vsix));
    await waitForNotification("Registered TEST.ACTION.1");
    await resetWorkbench();
    tree = await openCicsTree();
    await expandTo(tree, constants.PROFILE_NAME, constants.CICSPLEX_NAME, "Regions", constants.REGION_NAME, "Programs");
  });

  after(async () => {
    await resetMock();
    await resetWorkbench();
    await uninstallExtension(EXTENDER_ID, EXTENDER_NAME);
  });

  it("should contribute to RI actions", async () => {
    const lines = await inspectProgramAndOpenMenu();
    assert.ok(lines.includes(ACTION_NAME), `Resource Inspector menu should offer "${ACTION_NAME}", got: ${lines.join(" | ")}`);
  });

  it("should dispose the extended action", async () => {
    await new Workbench().executeCommand("Remove Action");
    await waitForNotification("Removed TEST.ACTION.1");
    await resetWorkbench();

    const lines = await inspectProgramAndOpenMenu();
    assert.ok(!lines.includes(ACTION_NAME), `"${ACTION_NAME}" should have been removed from the menu`);
  });
});
