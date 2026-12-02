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

// CMCI NOTPERMIT responses: partial results (records plus an error code) and complete authorization failures (no records).
// Ported from the removed Playwright partialAuth.spec.ts, whose MYPLEX3 / MYPLEX4 Wiremock stubs become mock server rules.
//
// How the extension sees a result set: it asks for a summary (OK, with a cache token), then pages the records out of the
// result cache. NOTPERMIT on the cache page keeps the records and decorates the node: no notification, just a trailing
// "ⓘ" on the description. NOTPERMIT with no records is a failure and is reported in an error notification.

import assert from "node:assert/strict";
import { CustomTreeSection, NotificationType, Workbench } from "vscode-extension-tester";
import {
  expandTo,
  getVisibleLabels,
  openCicsTree,
  openRegionResources,
  resetWorkbench,
  waitForItem,
  waitForItemDescriptionMatching,
  waitForNotification,
} from "../support/cics";
import { constants } from "../support/fixtures";
import { mock, resetMock } from "../support/mockClient";

const NOTPERMIT = { response: 1031, response2: 1345 };
const FAILED_REGION = "REGION2";

/** Result cache pages come back with NOTPERMIT, but with every record the user may see. */
const partialResults = (resource: string) => ({
  name: `${resource}-partial`,
  when: { op: "cacheGet", resource },
  then: { cmci: NOTPERMIT, records: "keep" },
});

interface PartialType {
  resource: string;
  label: string;
  count: number;
  names: string[];
}

const PARTIAL_TYPES: PartialType[] = [
  { resource: "CICSProgram", label: "Programs", count: 3, names: ["PROG1", "PROG2", "PROG3"] },
  { resource: "CICSLocalTransaction", label: "Transactions", count: 4, names: ["TRAN1", "TRAN2", "TRAN3", "TRAN4"] },
  { resource: "CICSBundle", label: "Bundles", count: 2, names: ["BUNDLE1", "BUNDLE2"] },
];

/** Messages of every notification currently showing. */
async function notificationMessages(): Promise<string[]> {
  const messages: string[] = [];
  for (const n of await new Workbench().getNotifications()) messages.push(await n.getMessage());
  return messages;
}

describe("Authorization", () => {
  let tree: CustomTreeSection;

  beforeEach(async () => {
    await resetMock();
  });

  afterEach(async () => {
    await resetMock();
    await resetWorkbench();
  });

  describe("partial results", () => {
    for (const { resource, label, count, names } of PARTIAL_TYPES) {
      it(`should show the records and the record count of ${label} the user may see`, async () => {
        await mock.configure({ resources: { [resource]: { count } }, rules: [partialResults(resource)] });
        tree = await openCicsTree();

        await openRegionResources(tree, label);

        await waitForItemDescriptionMatching(tree, label, `[${count} of ${count}] ⓘ`);
        for (const name of names) await waitForItem(tree, name);
        // NOTPERMIT is advisory: the node is decorated instead of an error being raised.
        const messages = await notificationMessages();
        assert.ok(!messages.some((m) => m.includes("NOTPERMIT")), `Unexpected notification: ${messages.join(" | ")}`);
      });
    }

    it("should show the record counts of several resource types in one region", async () => {
      await mock.configure({
        resources: { CICSProgram: { count: 3 }, CICSLocalTransaction: { count: 4 } },
        rules: [partialResults("CICSProgram"), partialResults("CICSLocalTransaction")],
      });
      tree = await openCicsTree();

      await openRegionResources(tree, "Programs");
      await waitForItemDescriptionMatching(tree, "Programs", "[3 of 3] ⓘ");
      await openRegionResources(tree, "Transactions");

      await waitForItemDescriptionMatching(tree, "Transactions", "[4 of 4] ⓘ");
      // Programs is still showing its own count.
      await waitForItemDescriptionMatching(tree, "Programs", "[3 of 3] ⓘ");
    });

    it("should flag the Regions node when only some of the regions are returned", async () => {
      await mock.configure({
        rules: [
          {
            name: "regions-partial",
            when: { op: "get", resource: "CICSManagedRegion", plex: constants.CICSPLEX_NAME_2 },
            then: { cmci: NOTPERMIT, records: "keep" },
          },
        ],
      });
      tree = await openCicsTree();

      await expandTo(tree, constants.PROFILE_NAME, constants.CICSPLEX_NAME_2, "Regions");

      await waitForItemDescriptionMatching(tree, "Regions", "[5/5] ⓘ");
      await waitForItem(tree, constants.REGION_NAME);
    });
  });

  describe("complete authorization failure", () => {
    it("should report the failure and show no records for a region the user cannot access", async () => {
      await mock.configure({
        rules: [
          {
            name: "region-programs-not-permitted",
            when: { op: "get", resource: "CICSProgram", region: FAILED_REGION },
            then: { cmci: NOTPERMIT },
          },
        ],
      });
      tree = await openCicsTree();

      await expandTo(tree, constants.PROFILE_NAME, constants.CICSPLEX_NAME, "Regions", FAILED_REGION, "Programs");

      const error = await waitForNotification("NOTPERMIT");
      assert.equal(await error.getType(), NotificationType.Error);
      assert.ok((await error.getMessage()).includes("RESP: 1031 (NOTPERMIT)"), await error.getMessage());
      const labels = await getVisibleLabels(tree);
      assert.ok(!labels.some((l) => l.startsWith("PROG")), `No programs expected, saw: ${labels.join(", ")}`);
    });

    it("should leave the tree usable and the other regions unaffected", async () => {
      await mock.configure({
        rules: [
          {
            name: "region-programs-not-permitted",
            when: { op: "get", resource: "CICSProgram", region: FAILED_REGION },
            then: { cmci: NOTPERMIT },
          },
        ],
      });
      tree = await openCicsTree();
      await expandTo(tree, constants.PROFILE_NAME, constants.CICSPLEX_NAME, "Regions", FAILED_REGION, "Programs");
      await waitForNotification("NOTPERMIT");

      // Another region of the same plex still loads its programs.
      await openRegionResources(tree, "Programs");

      await waitForItem(tree, constants.PROGRAM_1_NAME);
      await waitForItem(tree, constants.PROFILE_NAME);
    });

    it("should report the failure and show no regions for a plex the user cannot access", async () => {
      await mock.configure({
        rules: [{ name: "plex-not-permitted", when: { plex: constants.CICSPLEX_NAME_2, resource: "CICSManagedRegion" }, then: { cmci: NOTPERMIT } }],
      });
      tree = await openCicsTree();

      await expandTo(tree, constants.PROFILE_NAME, constants.CICSPLEX_NAME_2, "Regions");

      const error = await waitForNotification("NOTPERMIT");
      assert.equal(await error.getType(), NotificationType.Error);
      assert.ok((await error.getMessage()).includes("RESP: 1031 (NOTPERMIT)"), await error.getMessage());
      const labels = await getVisibleLabels(tree);
      assert.ok(!labels.includes(constants.REGION_NAME), `No regions expected, saw: ${labels.join(", ")}`);
      // The plex node itself is still there, and the other plex still works.
      await waitForItem(tree, constants.CICSPLEX_NAME_2);
      await expandTo(tree, constants.PROFILE_NAME, constants.CICSPLEX_NAME, "Regions");
      await waitForItem(tree, constants.REGION_NAME);
    });
  });
});
