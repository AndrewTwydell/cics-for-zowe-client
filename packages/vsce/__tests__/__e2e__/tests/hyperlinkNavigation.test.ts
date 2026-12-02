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

// A //DD:JVMLOG value in the Resource Inspector is a hyperlink to the region's job in Zowe Explorer's Jobs view.
// Ported from the removed Playwright hyperlinkNavigation.spec.ts. The job comes from the z/OSMF routes in support/zosmf.ts.

import assert from "node:assert/strict";
import { By, CustomTreeSection, VSBrowser } from "vscode-extension-tester";
import {
  ZoweSection,
  inspectResource,
  isZoweSectionExpanded,
  openCicsTree,
  openRegionResources,
  openZoweSection,
  resetWorkbench,
  waitForItem,
  waitForItemLabelMatching,
  withResourceInspector,
} from "../support/cics";
import { constants } from "../support/fixtures";
import { mock, resetMock } from "../support/mockClient";
import { jobRoute, useZosmfRoutes } from "../support/zosmf";

const JOB_ID = "STC10451";
const JOB_LABEL = `${constants.REGION_NAME}(${JOB_ID}) - ACTIVE`;
const JVM_LOG = "//DD:JVMLOG";

describe("Hyperlink navigation tests", () => {
  let tree: CustomTreeSection;

  beforeEach(async () => {
    await resetMock();
    await mock.configure({
      resources: {
        // The region's job id is what the hyperlink resolves; the generated regions have none.
        CICSRegion: { fields: { jobid: JOB_ID } },
        CICSJVMServer: { items: [{ name: constants.JVM_SERVER_1_NAME, in: { region: constants.REGION_NAME }, attributes: { log: JVM_LOG } }] },
      },
    });
    // After `configure`, which replaces the override and would drop the routes.
    await useZosmfRoutes(jobRoute({ jobid: JOB_ID, jobname: constants.REGION_NAME }));
    tree = await openCicsTree();
    await openRegionResources(tree, "JVM Servers");
  });

  afterEach(async () => {
    await resetMock();
    await resetWorkbench();
  });

  it("should click on a //DD:JVMLOG hyperlink and navigate to the job in the Jobs view", async () => {
    assert.equal(await isZoweSectionExpanded(ZoweSection.JOBS), false, "the Jobs section should start collapsed");

    await inspectResource(await waitForItem(tree, constants.JVM_SERVER_1_NAME));

    await withResourceInspector(async (view) => {
      // Narrow the attributes to the log one so the link is the only match.
      await (await view.findWebElement(By.css("input"))).sendKeys("LOG");
      const link = await view.getDriver().wait(
        async () => {
          const links = await view.findWebElements(By.css("a"));
          for (const candidate of links) if ((await candidate.getText()).trim() === JVM_LOG) return candidate;
          return undefined;
        },
        20_000,
        `The Resource Inspector has no ${JVM_LOG} hyperlink`
      );
      await link.click();
    });

    // The command expands the Jobs section and reveals the job in it. Expanding the section from the test while the command is
    // still running leaves the profile node collapsed about every other run, so wait for the command to do it.
    await VSBrowser.instance.driver.wait(() => isZoweSectionExpanded(ZoweSection.JOBS), 20_000, "the Jobs section should be expanded");
    const jobs = await openZoweSection(ZoweSection.JOBS);
    await waitForItemLabelMatching(jobs, new RegExp(constants.ZOSMF_PROFILE_NAME));
    await waitForItem(jobs, JOB_LABEL);
  });
});
