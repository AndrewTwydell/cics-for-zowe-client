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

// JVM endpoints under a JVM server, and the plex-level "All JVM Servers" view.
// Ported from the removed Playwright jvmEndpoint.spec.ts.

import assert from "node:assert/strict";
import { CustomTreeSection } from "vscode-extension-tester";
import {
  clearFilterIfPresent,
  expandTo,
  filterResources,
  openCicsTree,
  openPlexResources,
  resetWorkbench,
  selectContextMenuItem,
  waitForItem,
  waitForItemWithDescription,
} from "../support/cics";
import { constants } from "../support/fixtures";
import { mock, resetMock } from "../support/mockClient";

describe("JVM Endpoint tests", () => {
  let tree: CustomTreeSection;

  beforeEach(async () => {
    // The generated endpoints have no port, which the label shows after the name; give the first one its port.
    await mock.configure({
      resources: {
        CICSJVMEndpoint: {
          items: [{ name: "JVMEND1", in: { region: constants.REGION_NAME }, attributes: { port: "9080" } }],
        },
      },
    });
    tree = await openCicsTree();
  });

  afterEach(async () => {
    // The resource filter is kept in workspace state, so it would leak into the next test.
    await clearFilterIfPresent(await tree.findItem(constants.ALL_JVM_SERVERS), "Clear Resource Filter");
    await resetMock();
    await resetWorkbench();
  });

  it("should enable and disable a jvm endpoint", async () => {
    await expandTo(tree, constants.PROFILE_NAME, constants.CICSPLEX_NAME, "Regions", constants.REGION_NAME, "JVM Servers", constants.JVM_SERVER_1_NAME);

    const endpoint = await waitForItem(tree, constants.JVM_ENDPOINT_1_NAME);
    assert.equal(await endpoint.getLabel(), constants.JVM_ENDPOINT_1_NAME);

    await selectContextMenuItem(endpoint, "Disable JVM Endpoint");
    const disabled = await waitForItem(tree, `${constants.JVM_ENDPOINT_1_NAME} (Disabled)`);

    await selectContextMenuItem(disabled, "Enable JVM Endpoint");
    const enabled = await waitForItem(tree, constants.JVM_ENDPOINT_1_NAME);
    assert.equal(await enabled.getLabel(), constants.JVM_ENDPOINT_1_NAME);
  });

  it("should show the endpoints of a JVM server from the plex-level view", async () => {
    const allJvmServers = await openPlexResources(tree, constants.ALL_JVM_SERVERS);
    await filterResources(allJvmServers, constants.JVM_SERVER_1_NAME);

    // The same JVM server exists in every region, so the plex-level view tells them apart by region.
    const jvmServer = await waitForItemWithDescription(tree, constants.JVM_SERVER_1_NAME, constants.REGION_NAME);
    await jvmServer.expand();
    await waitForItem(tree, constants.JVM_ENDPOINT_1_NAME);
  });
});
