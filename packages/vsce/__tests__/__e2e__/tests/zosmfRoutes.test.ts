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

// The z/OSMF route builders in support/zosmf.ts, checked directly against the mock server. The cross-tree specs
// (bundle, library, hyperlink navigation) build on these, so a broken route shows up here rather than as a UI timeout.

import assert from "node:assert/strict";
import { MOCK_PORT } from "../mock/mockServer";
import { resetMock } from "../support/mockClient";
import { dataSetRoutes, jobRoute, useZosmfRoutes, ussDirectoryRoute } from "../support/zosmf";

const get = (path: string) => fetch(`http://localhost:${MOCK_PORT}${path}`);

describe("z/OSMF mock routes", () => {
  beforeEach(async () => {
    await resetMock();
  });

  afterEach(async () => {
    await resetMock();
  });

  it("should serve /zosmf/info", async () => {
    await useZosmfRoutes();
    const res = await get("/zosmf/info");
    assert.equal(res.status, 200);
    assert.equal((await res.json()).zosmf_hostname, "localhost");
  });

  it("should list a USS directory and its subdirectories", async () => {
    const dir = "/u/expauto/bundles/test_plugin_1.0.1";
    await useZosmfRoutes(ussDirectoryRoute(dir, [{ name: "META-INF", mode: "drwxrwx---" }, { name: "test_app.war" }]));

    for (const path of [dir, `${dir}/META-INF`]) {
      const res = await get(`/zosmf/restfiles/fs?path=${encodeURIComponent(path)}`);
      assert.equal(res.status, 200);
      const names = (await res.json()).items.map((i: { name: string }) => i.name);
      assert.deepEqual(names, [".", "..", "META-INF", "test_app.war"]);
    }
    assert.equal((await get("/zosmf/restfiles/fs?path=%2Fother")).status, 404);
  });

  it("should list a data set for a matching level and nothing for another", async () => {
    await useZosmfRoutes(dataSetRoutes("MYLIBDS1", [{ dsname: "MYLIBDS1" }]));

    const match = await (await get("/zosmf/restfiles/ds?dslevel=MYLIBDS1")).json();
    assert.deepEqual(
      match.items.map((i: { dsname: string }) => i.dsname),
      ["MYLIBDS1"]
    );
    const other = await (await get("/zosmf/restfiles/ds?dslevel=OTHER.DS")).json();
    assert.equal(other.returnedRows, 0);
  });

  it("should return a job by id", async () => {
    await useZosmfRoutes(jobRoute({ jobid: "STC10451", jobname: "job1" }));

    const jobs = await (await get("/zosmf/restjobs/jobs?owner=*&jobid=STC10451")).json();
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].jobid, "STC10451");
    assert.equal(jobs[0].jobname, "job1");
    assert.equal(jobs[0].status, "ACTIVE");
  });

  it("should drop the routes on reset", async () => {
    await useZosmfRoutes();
    await resetMock();
    assert.equal((await get("/zosmf/info")).status, 404);
  });
});
