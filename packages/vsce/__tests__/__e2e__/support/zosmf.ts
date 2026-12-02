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

// z/OSMF REST endpoints used by the cross-tree specs (bundle, library, hyperlink navigation).
// The mock server only speaks CMCI by itself; non-CMCI endpoints are `routes:` pushed with the per-test config
// (first match wins, routes in an override are prepended). The builders are parameterised so a test states the data
// it needs.

import { MOCK_PORT } from "../mock/mockServer";
import { mock } from "./mockClient";

type Route = Record<string, unknown>;

export interface UssItem {
  name: string;
  mode?: string;
  size?: number;
}

export interface DataSetItem {
  dsname: string;
  dsorg?: string;
  recfm?: string;
  lrecl?: string;
}

export interface JobItem {
  jobid: string;
  jobname: string;
  status?: string;
  owner?: string;
  retcode?: string | null;
}

/** GET /zosmf/info, which Zowe Explorer calls when it validates a z/OSMF profile. */
export function zosmfInfoRoute(): Route {
  return {
    when: { method: "GET", path: "/zosmf/info" },
    then: {
      body: {
        zos_version: "05.29.00",
        zosmf_port: String(MOCK_PORT),
        zosmf_version: "29",
        zosmf_hostname: "localhost",
        plugins: [],
        zosmf_saf_realm: "SAFRealm",
        zosmf_full_version: "29.0",
        api_version: "1",
      },
    },
  };
}

/**
 * GET /zosmf/restfiles/fs?path=<directory>: the USS directory listing. The path matches as a prefix, so one route also
 * answers for the subdirectories the test expands (e.g. `META-INF`).
 */
export function ussDirectoryRoute(directory: string, items: UssItem[]): Route {
  const entries = [{ name: ".", mode: "drwxrwx---" }, { name: "..", mode: "drwxrwxrwx" }, ...items].map((item) => ({
    mode: "-rw-rw----",
    size: 128,
    uid: 254,
    user: "EXPAUTO",
    gid: 5,
    group: "TSOUSER",
    mtime: "2025-03-03T09:08:50",
    ...item,
  }));
  return {
    when: { method: "GET", path: "/zosmf/restfiles/fs", query: { path: `${directory}*` } },
    then: { body: { items: entries, returnedRows: entries.length, totalRows: entries.length, JSONversion: 1 } },
  };
}

/** Builds the response of the data set list endpoint. */
const dataSetList = (items: DataSetItem[]) => ({
  items: items.map((item) => ({
    blksz: "32760",
    catnm: "CATALOG.MASTER",
    dsntp: "PDS",
    dsorg: "PO",
    recfm: "FB",
    lrecl: "80",
    migr: "NO",
    vol: "USER01",
    ...item,
  })),
  returnedRows: items.length,
  totalRows: items.length,
  JSONversion: 1,
});

/**
 * GET /zosmf/restfiles/ds?dslevel=<level>: lists `items` when the data set level contains `match`, and an empty list for any
 * other level (so unrelated lookups from Zowe Explorer do not 404).
 */
export function dataSetRoutes(match: string, items: DataSetItem[]): Route[] {
  return [
    { when: { method: "GET", path: "/zosmf/restfiles/ds", query: { dslevel: `*${match}*` } }, then: { body: dataSetList(items) } },
    { when: { method: "GET", path: "/zosmf/restfiles/ds" }, then: { body: dataSetList([]) } },
  ];
}

/** GET /zosmf/restjobs/jobs?owner=*&jobid=<id>: the job list for one job id. */
export function jobRoute(job: JobItem): Route {
  const base = `http://localhost:${MOCK_PORT}/zosmf/restjobs/jobs/${job.jobid}`;
  return {
    when: { method: "GET", path: "/zosmf/restjobs/jobs", query: { jobid: job.jobid } },
    then: {
      body: [
        {
          owner: "EXPAUTO",
          phase: 14,
          subsystem: "JES2",
          "phase-name": "Job is actively executing",
          "job-correlator": `${job.jobid}:`,
          type: "JOB",
          url: base,
          class: "A",
          "files-url": `${base}/files`,
          status: "ACTIVE",
          retcode: null,
          ...job,
        },
      ],
    },
  };
}

/** Pushes z/OSMF routes on top of the current mock config. Call after any `mock.configure(...)`, which would replace them. */
export function useZosmfRoutes(...routes: (Route | Route[])[]): Promise<unknown> {
  return mock.patch({ routes: [zosmfInfoRoute(), ...routes.flat()] });
}
