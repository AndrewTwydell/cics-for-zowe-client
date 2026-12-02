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

// Profile management from the CICS tree: hide, add, edit / delete (which open the team config), update credentials, ordering
// and the icon of a profile the server rejects. Ported from the removed Playwright profiles.spec.ts.
//
// Hiding and adding change which profiles the tree has loaded, and the extension keeps that in its persistent storage. Every
// test therefore starts from `cics_mock` only and `afterEach` puts that back, so the order of the tests does not matter.
// It does that by hiding every profile and adding `cics_mock` again, which also gives the next test a fresh profile node:
// after Update Credentials the old one skips its next fetch (it only refreshes its icon), so the next expand would not
// reach the server.

import assert from "node:assert/strict";
import path from "node:path";
import { By, CustomTreeSection, EditorView, TextEditor, VSBrowser, error } from "vscode-extension-tester";
import {
  getVisibleLabels,
  openCicsSection,
  openCicsTree,
  pickQuickPick,
  resetWorkbench,
  selectContextMenuItem,
  submitInputForPrompt,
  waitForItem,
  waitForNotification,
} from "../support/cics";
import { constants } from "../support/fixtures";
import { mock, resetMock } from "../support/mockClient";

const CREATE_PROFILE_ACTION = "Create a CICS Profile";

/** Right-clicks the profile and chooses an entry of its "Manage Profile" quick pick. */
async function manageProfile(tree: CustomTreeSection, profile: string, choice: string): Promise<void> {
  const item = await waitForItem(tree, profile);
  await selectContextMenuItem(item, "Manage Profile");
  await pickQuickPick(choice);
}

async function hideProfile(tree: CustomTreeSection, profile: string): Promise<void> {
  await manageProfile(tree, profile, "Hide Profile");
  await waitForProfileNames(tree, (names) => !names.includes(profile), `${profile} to leave the tree`);
}

/** The "+" action in the title bar of the CICS section, then the profile from the list of those not loaded yet. */
async function addProfile(tree: CustomTreeSection, profile: string): Promise<void> {
  const action = await tree.getAction(CREATE_PROFILE_ACTION);
  assert.ok(action, `the CICS section should offer "${CREATE_PROFILE_ACTION}"`);
  await action.click();
  await pickQuickPick(profile);
  await waitForProfileNames(tree, (names) => names.includes(profile), `${profile} to join the tree`);
}

/**
 * Names of the CICS profiles in the tree, in the order they are listed. Only top-level rows are rendered while the tree is
 * collapsed. A tree with no profile has no rows to read at all (`getVisibleItems` throws), which is an empty list here.
 */
async function getProfileNames(tree: CustomTreeSection): Promise<string[]> {
  const known = [constants.PROFILE_NAME, constants.UNREACHABLE_PROFILE_NAME];
  try {
    return (await getVisibleLabels(tree)).filter((label) => known.includes(label));
  } catch (e) {
    if (e instanceof error.ElementNotInteractableError || e instanceof error.StaleElementReferenceError) return [];
    throw e;
  }
}

async function waitForProfileNames(tree: CustomTreeSection, predicate: (names: string[]) => boolean, description: string): Promise<void> {
  await VSBrowser.instance.driver.wait(async () => predicate(await getProfileNames(tree)), 20_000, `Timed out waiting for ${description}`);
}

/** The `style` of a profile row's icon. The extension swaps the icon file to show whether the server accepted the profile. */
async function getProfileIconStyle(tree: CustomTreeSection, profile: string): Promise<string> {
  const item = await waitForItem(tree, profile);
  const icon = await item.findElement(By.css(".custom-view-tree-node-item-icon"));
  return (await icon.getAttribute("style")) ?? "";
}

describe("Profile tests", () => {
  let tree: CustomTreeSection;

  beforeEach(async () => {
    await resetMock();
    tree = await openCicsTree();
  });

  afterEach(async () => {
    await resetMock();
    await resetWorkbench();
    // The tree is empty if the test hid the only profile, so it cannot be waited on to become interactable.
    tree = await openCicsSection();
    for (const name of await getProfileNames(tree)) await hideProfile(tree, name);
    await addProfile(tree, constants.PROFILE_NAME);
  });

  it("should hide a profile from the tree", async () => {
    await hideProfile(tree, constants.PROFILE_NAME);

    assert.deepEqual(await getProfileNames(tree), []);
  });

  it("should add a profile to the tree", async () => {
    await hideProfile(tree, constants.PROFILE_NAME);
    assert.deepEqual(await getProfileNames(tree), []);

    await addProfile(tree, constants.PROFILE_NAME);

    assert.deepEqual(await getProfileNames(tree), [constants.PROFILE_NAME]);
  });

  it("should list profiles in alphabetical order", async () => {
    await addProfile(tree, constants.UNREACHABLE_PROFILE_NAME);

    assert.deepEqual(await getProfileNames(tree), [constants.PROFILE_NAME, constants.UNREACHABLE_PROFILE_NAME]);
  });

  // Edit and Delete both just open the team config file the profile is defined in; deleting is left to the user.
  for (const choice of ["Edit Profile", "Delete Profile"]) {
    it(`should open the team config file for "${choice}"`, async () => {
      await manageProfile(tree, constants.PROFILE_NAME, choice);

      await VSBrowser.instance.driver.wait(
        async () => (await new EditorView().getOpenEditorTitles()).includes(constants.ZOWE_CONFIG_FILE_NAME),
        20_000,
        `an editor titled ${constants.ZOWE_CONFIG_FILE_NAME} did not open`
      );
      const editor = new TextEditor();
      assert.equal(path.basename(path.dirname(await editor.getFilePath())), "workspace");
      assert.equal(path.basename(await editor.getFilePath()), constants.ZOWE_CONFIG_FILE_NAME);
      assert.ok((await editor.getText()).includes('"type": "zosmf"'), "the editor should show the team config");
    });
  }

  it("should prompt for credentials when choosing Update Credentials", async () => {
    await manageProfile(tree, constants.PROFILE_NAME, "Update Credentials");

    await submitInputForPrompt("User Name", "MYUSER");
    await submitInputForPrompt("Password", "MYPASS");

    await waitForNotification(`Credentials updated for profile ${constants.PROFILE_NAME}`);
  });

  it("should show a no entry icon for a profile the server rejects", async () => {
    // Every CMCI request is answered with 401, which is what a bad user name or password gets from CICS.
    await mock.configure({ rules: [{ then: { http: 401 } }] });
    const profile = await waitForItem(tree, constants.PROFILE_NAME);
    await profile.expand();

    // The 401 response triggers a notification asking the user to update credentials.  The
    // extension only sets the disconnected icon once that notification is dismissed (after the
    // await on Gui.errorMessage resolves), so dismiss it here to unblock the extension.
    const notif = await waitForNotification("Invalid credentials");
    await notif.dismiss();

    await VSBrowser.instance.driver.wait(
      async () => {
        try {
          const style = await getProfileIconStyle(tree, constants.PROFILE_NAME);
          return style.includes("profile-disconnected");
        } catch (e) {
          if (!(e instanceof error.StaleElementReferenceError)) throw e;
          return false;
        }
      },
      20_000,
      `${constants.PROFILE_NAME} did not get the disconnected icon`
    );
  });
});
