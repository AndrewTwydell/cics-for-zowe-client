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

// The actions menu (kebab) of the Resource Inspector across resource types: which actions it offers, "Copy Name",
// "Compare to...", and the actions that change state. Ported from the removed Playwright resourceInspectorActions.spec.ts.

import assert from "node:assert/strict";
import { CustomTreeSection, TreeItem } from "vscode-extension-tester";
import {
  clearClipboard,
  clickInspectorMenuItem,
  compareInspectedResourceTo,
  expandTo,
  getInspectorMenuItems,
  inspectResource,
  openCicsTree,
  openRegionResources,
  resetWorkbench,
  waitForClipboard,
  waitForInspectorText,
  waitForItem,
  waitForItemGone,
  waitForItemLabelMatching,
  waitForNotification,
} from "../support/cics";
import { constants } from "../support/fixtures";
import { mock, resetMock } from "../support/mockClient";

const REGION = { region: constants.REGION_NAME };
const TASK_1 = "00001";
const TASK_2 = "00002";
const TASK_1_LABEL = `${TASK_1} - CEMT (Running)`;
const TRANSACTION_FOR_TASKS = "CEMT";

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

describe("Resource Inspector Actions", () => {
  let tree: CustomTreeSection;

  /** Waits for the row of a resource whose label starts with `name`, e.g. "URIMAP1" for "URIMAP1 [HTTP]". */
  const findResource = (name: string): Promise<TreeItem> => waitForItemLabelMatching(tree, new RegExp(`^${escapeRegExp(name)}( |$)`));

  /** Expands region > `type`, then inspects the resource called `name`. `inspected` is the name the inspector shows. */
  async function inspectRegionResource(type: string, name: string, inspected = name): Promise<void> {
    await openRegionResources(tree, type);
    await inspectResource(await findResource(name), inspected);
  }

  async function inspectJvmEndpoint(label: string, inspected: string): Promise<void> {
    await expandTo(
      tree,
      constants.PROFILE_NAME,
      constants.CICSPLEX_NAME,
      "Regions",
      constants.REGION_NAME,
      "JVM Servers",
      constants.JVM_SERVER_1_NAME
    );
    await inspectResource(await waitForItem(tree, label), inspected);
  }

  beforeEach(async () => {
    // The generated records are all enabled and identical but for their names; shape the few the tests care about.
    await mock.configure({
      resources: {
        CICSTask: {
          items: [
            { name: TASK_1, in: REGION, attributes: { tranid: TRANSACTION_FOR_TASKS, runstatus: "RUNNING" } },
            { name: TASK_2, in: REGION, attributes: { tranid: TRANSACTION_FOR_TASKS, runstatus: "RUNNING" } },
          ],
        },
        CICSLocalTransaction: { items: [{ name: TRANSACTION_FOR_TASKS, in: REGION, attributes: {} }] },
        CICSBundle: { items: [{ name: "BUNDLE1", in: REGION, attributes: { enablestatus: "DISABLED" } }] },
        CICSJVMEndpoint: {
          items: [
            { name: "JVMEND1", in: REGION, attributes: { port: "9080" } },
            // A generated endpoint belongs to the JVM server with the same index; this one is moved under JVMSERV1.
            { name: "JVMEND2", in: REGION, attributes: { port: "9081", enablestatus: "DISABLED", jvmserver: constants.JVM_SERVER_1_NAME } },
          ],
        },
      },
    });
    tree = await openCicsTree();
    await clearClipboard();
  });

  afterEach(async () => {
    await resetMock();
    await resetWorkbench();
  });

  /** Every resource type offers "Copy Name" and "Compare to...", and Copy Name puts the resource's name on the clipboard. */
  const menuCases: {
    title: string;
    open: () => Promise<void>;
    copied: string;
    offered: string[];
    notOffered?: string[];
  }[] = [
    {
      title: "Library",
      open: () => inspectRegionResource("Libraries", constants.LIBRARY_1_NAME),
      copied: constants.LIBRARY_1_NAME,
      offered: ["Disable Library"],
      notOffered: ["Enable Library"],
    },
    {
      title: "Program",
      open: () => inspectRegionResource("Programs", constants.PROGRAM_1_NAME),
      copied: constants.PROGRAM_1_NAME,
      offered: ["Disable Program", "New Copy"],
      notOffered: ["Enable Program"],
    },
    {
      title: "Transaction",
      open: () => inspectRegionResource("Transactions", "TRAN1"),
      copied: "TRAN1",
      offered: ["Disable Transaction"],
      notOffered: ["Enable Transaction"],
    },
    {
      title: "Local File",
      open: () => inspectRegionResource("Files", constants.LOCAL_FILE_1_NAME),
      copied: constants.LOCAL_FILE_1_NAME,
      offered: ["Disable Local File", "Close Local File"],
      notOffered: ["Enable Local File", "Open Local File"],
    },
    {
      title: "Task",
      // A task is listed as "<task> - <tranid> (<status>)" and inspected, and copied, by its number.
      open: () => inspectRegionResource("Tasks", TASK_1, TASK_1),
      copied: TASK_1,
      offered: ["Purge Task", "Inquire Transaction"],
    },
    {
      title: "JVM Server",
      open: () => inspectRegionResource("JVM Servers", constants.JVM_SERVER_1_NAME),
      copied: constants.JVM_SERVER_1_NAME,
      offered: ["Disable JVM Server"],
      notOffered: ["Enable JVM Server"],
    },
    {
      title: "enabled JVM Endpoint",
      open: () => inspectJvmEndpoint(constants.JVM_ENDPOINT_1_NAME, "JVMEND1"),
      copied: "JVMEND1",
      offered: ["Disable JVM Endpoint"],
      notOffered: ["Enable JVM Endpoint"],
    },
    {
      title: "disabled JVM Endpoint",
      open: () => inspectJvmEndpoint(constants.JVM_ENDPOINT_2_NAME, "JVMEND2"),
      copied: "JVMEND2",
      offered: ["Enable JVM Endpoint"],
      notOffered: ["Disable JVM Endpoint"],
    },
    { title: "Pipeline", open: () => inspectRegionResource("Pipelines", "PIPE1"), copied: "PIPE1", offered: [] },
    { title: "Web Service", open: () => inspectRegionResource("Web Services", "WEBSVC1"), copied: "WEBSVC1", offered: [] },
    { title: "TCP/IP Service", open: () => inspectRegionResource("TCP/IP Services", "TCPIP1"), copied: "TCPIP1", offered: [] },
    { title: "URI Map", open: () => inspectRegionResource("URI Maps", "URIMAP1"), copied: "URIMAP1", offered: [] },
    {
      title: "disabled Bundle",
      open: () => inspectRegionResource("Bundles", "BUNDLE1"),
      copied: "BUNDLE1",
      offered: ["Enable Bundle"],
      notOffered: ["Disable Bundle"],
    },
  ];

  for (const { title, open, copied, offered, notOffered = [] } of menuCases) {
    it(`should offer the right actions and copy the name for a ${title}`, async () => {
      await open();

      const items = await getInspectorMenuItems();
      for (const label of ["Copy Name", "Compare to...", ...offered]) {
        assert.ok(items.includes(label), `"${label}" should be offered, got: ${items.join(" | ")}`);
      }
      for (const label of notOffered) {
        assert.ok(!items.includes(label), `"${label}" should not be offered, got: ${items.join(" | ")}`);
      }

      await clickInspectorMenuItem("Copy Name");
      await waitForClipboard(copied);
    });
  }

  /** Compare to... in the same region: the inspector then shows both resources side by side. */
  const compareCases: { title: string; type: string; first: string; second: string }[] = [
    { title: "Task", type: "Tasks", first: TASK_1, second: TASK_2 },
    { title: "Pipeline", type: "Pipelines", first: "PIPE1", second: "PIPE2" },
    { title: "Web Service", type: "Web Services", first: "WEBSVC1", second: "WEBSVC2" },
    { title: "TCP/IP Service", type: "TCP/IP Services", first: "TCPIP1", second: "TCPIP2" },
    { title: "URI Map", type: "URI Maps", first: "URIMAP1", second: "URIMAP2" },
    { title: "Bundle", type: "Bundles", first: "BUNDLE1", second: "BUNDLE2" },
  ];

  for (const { title, type, first, second } of compareCases) {
    it(`should compare ${title} ${first} to ${second}`, async () => {
      await inspectRegionResource(type, first);
      await compareInspectedResourceTo(first, second);
    });
  }

  it("should disable and enable a library from the inspector", async () => {
    await inspectRegionResource("Libraries", constants.LIBRARY_1_NAME);
    await waitForInspectorText("Status: ENABLED");

    // Library actions refresh the inspector once they are done.
    await clickInspectorMenuItem("Disable Library");
    await waitForInspectorText("Status: DISABLED");

    await clickInspectorMenuItem("Enable Library");
    await waitForInspectorText("Status: ENABLED");
  });

  it("should enable and disable a bundle from the inspector", async () => {
    await inspectRegionResource("Bundles", "BUNDLE1");
    await waitForInspectorText("Enable status: DISABLED");

    await clickInspectorMenuItem("Enable Bundle");
    await waitForInspectorText("Enable status: ENABLED");

    await clickInspectorMenuItem("Disable Bundle");
    await waitForInspectorText("Enable status: DISABLED");
  });

  it("should purge a task from the inspector", async () => {
    await inspectRegionResource("Tasks", TASK_1);
    await clickInspectorMenuItem("Purge Task");

    const prompt = await waitForNotification("Choose one of the following options for Purge");
    const buttons = await Promise.all((await prompt.getActions()).map((button) => button.getTitle()));
    assert.deepEqual(buttons.sort(), ["Force Purge", "Purge"]);
    await prompt.takeAction("Purge");

    // The purge removes the task from the mock server, and the tree refreshes.
    await waitForItemGone(tree, TASK_1_LABEL);
    await waitForItem(tree, `${TASK_2} - CEMT (Running)`);
  });

  it("should reveal the transaction of a task from the inspector", async () => {
    await inspectRegionResource("Tasks", TASK_1);
    await clickInspectorMenuItem("Inquire Transaction");

    // Reveals the Transactions node, filtered to the task's transaction.
    await waitForItem(tree, TRANSACTION_FOR_TASKS);
  });
});
