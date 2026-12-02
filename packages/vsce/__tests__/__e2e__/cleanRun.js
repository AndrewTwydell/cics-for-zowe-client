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

// Puts `.extester/` back to the state `test:e2e:setup` left it in, so every run starts the same way. Runs before VS Code starts.
//
// ExTester already recreates VS Code's user data dir (settings, workspace state, logs) on every run. These two survive it:
//  - the Zowe home: Zowe Explorer keeps its extender registrations and settings there, and
//  - the extensions dir: the setup installs Zowe Explorer and the CICS extension; the extender test extension is not part of
//    that. extender.test.ts installs it through the Extensions view and uninstalls it again, but a run that was killed halfway
//    would leave it behind, always active, for every later test. It is removed here.

const fs = require("node:fs");
const path = require("node:path");

const extesterDir = path.resolve(__dirname, "../../.extester");
const zoweHome = path.join(extesterDir, "zowe-home");
const extensionsDir = path.join(extesterDir, "extensions");
const EXTENDER_ID = "zowe.cics-extension-extender";

fs.rmSync(zoweHome, { recursive: true, force: true });
fs.mkdirSync(zoweHome, { recursive: true });

const manifest = path.join(extensionsDir, "extensions.json");
if (fs.existsSync(manifest)) {
  const installed = JSON.parse(fs.readFileSync(manifest, "utf8"));
  const kept = installed.filter((ext) => ext.identifier?.id !== EXTENDER_ID);
  if (kept.length !== installed.length) {
    fs.writeFileSync(manifest, JSON.stringify(kept));
    console.log(`Removed leftover ${EXTENDER_ID} from ${manifest}`);
  }
}
// Folders of uninstalled extensions are deleted by VS Code lazily; `.obsolete` lists them and would hide a fresh install of the same version.
fs.rmSync(path.join(extensionsDir, ".obsolete"), { force: true });
if (fs.existsSync(extensionsDir)) {
  for (const entry of fs.readdirSync(extensionsDir)) {
    if (entry.toLowerCase().startsWith(`${EXTENDER_ID}-`)) fs.rmSync(path.join(extensionsDir, entry), { recursive: true, force: true });
  }
}
