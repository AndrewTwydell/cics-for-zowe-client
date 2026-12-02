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

import fs from "node:fs";
import path from "node:path";
import {
  ActivityBar,
  By,
  CustomTreeSection,
  EditorView,
  ExtensionsViewSection,
  InputBox,
  Key,
  Notification,
  TreeItem,
  VSBrowser,
  WebviewView,
  Workbench,
  error,
} from "vscode-extension-tester";
import { constants } from "./fixtures";

const TIMEOUT = 20_000;

/**
 * Opens the Zowe Explorer activity bar view and returns the CICS tree section.
 * The Data Sets, USS and Jobs sections are collapsed so the CICS tree gets enough room to be interactable.
 */
export async function openCicsTree(): Promise<CustomTreeSection> {
  const cics = await openCicsSection();
  await VSBrowser.instance.driver.wait(
    async () => {
      try {
        await cics.getVisibleItems();
        return true;
      } catch {
        return false;
      }
    },
    TIMEOUT,
    "CICS tree did not become interactable"
  );
  return cics;
}

/**
 * Same as `openCicsTree`, but does not wait for the tree to be interactable. A tree with no profile loaded has no rows to read
 * (`getVisibleItems` throws), so use this one when the test may have emptied it.
 */
export async function openCicsSection(): Promise<CustomTreeSection> {
  const control = await new ActivityBar().getViewControl("Zowe Explorer");
  if (!control) throw new Error("Zowe Explorer view control not found in the activity bar");
  const view = await control.openView();
  const content = view.getContent();

  for (const section of await content.getSections()) {
    if ((await section.getTitle()) !== "CICS" && (await section.isExpanded())) {
      await section.collapse();
    }
  }

  const cics = (await content.getSection("CICS")) as CustomTreeSection;
  await cics.expand();
  // The tree is virtualised: rows a previous test left expanded push later siblings out of the rendered window.
  await (await cics.getAction("Collapse All"))?.click();
  return cics;
}

/**
 * Expands the tree along `path` (profile, plex, region, ...) and returns the last item.
 * The last item is collapsed and expanded again: the extension only drops a container's cached
 * children when it is collapsed, so this is what makes it re-fetch from the (reset) mock server.
 */
export async function expandTo(section: CustomTreeSection, ...path: string[]): Promise<TreeItem> {
  await section.openItem(...path);
  const last = await waitForItem(section, path[path.length - 1]);
  if (await last.isExpanded()) {
    await last.collapse();
  }
  await last.expand();
  return last;
}

/** Waits for a tree item with exactly this label to be visible. Labels change as state does, e.g. "PROG1 (Disabled)". */
export async function waitForItem(section: CustomTreeSection, label: string, timeout = TIMEOUT): Promise<TreeItem> {
  let found: TreeItem | undefined;
  await VSBrowser.instance.driver.wait(
    async () => {
      found = await section.findItem(label);
      return found !== undefined;
    },
    timeout,
    `Tree item "${label}" did not appear within ${timeout}ms`
  );
  return found as TreeItem;
}

/** Right-clicks an item and picks a context menu entry by title. */
export async function selectContextMenuItem(item: TreeItem, title: string): Promise<void> {
  const menu = await item.openContextMenu();
  await menu.select(title);
}

/** Titles of the entries in an item's context menu. The menu is closed again before returning. */
export async function getContextMenuLabels(item: TreeItem): Promise<string[]> {
  const menu = await item.openContextMenu();
  try {
    const labels: string[] = [];
    for (const entry of await menu.getItems()) labels.push(await entry.getLabel());
    return labels;
  } finally {
    await menu.close();
  }
}

/**
 * Waits for a row with this label and description. Combined (plex-level) views repeat a resource name once per region
 * and show the region as the description, e.g. "JVMSERV1" "(REGION1)".
 */
export async function waitForItemWithDescription(
  section: CustomTreeSection,
  label: string,
  description: string,
  timeout = TIMEOUT
): Promise<TreeItem> {
  let found: TreeItem | undefined;
  await VSBrowser.instance.driver.wait(
    async () => {
      try {
        for (const item of await section.getVisibleItems()) {
          if ((await item.getLabel()) === label && (await getDescription(item)).includes(description)) {
            found = item;
            return true;
          }
        }
      } catch (e) {
        if (!(e instanceof error.StaleElementReferenceError)) throw e;
      }
      return false;
    },
    timeout,
    `Tree item "${label}" with description "${description}" did not appear within ${timeout}ms`
  );
  return found as TreeItem;
}

/**
 * Waits for the row with this label to show this description, e.g. "[3 of 3] ⓘ" on a resource container or
 * "region=REGION1 [1/1]" on the Regions node. A string must match exactly, a RegExp is tested against it.
 * The row is re-rendered whenever its description changes, so the returned item is a fresh reference.
 */
export async function waitForItemDescriptionMatching(
  section: CustomTreeSection,
  label: string,
  expected: string | RegExp,
  timeout = TIMEOUT
): Promise<TreeItem> {
  let found: TreeItem | undefined;
  let last = "";
  await VSBrowser.instance.driver.wait(
    async () => {
      try {
        const item = await section.findItem(label);
        if (item) {
          last = await getDescription(item);
          if (typeof expected === "string" ? last === expected : expected.test(last)) {
            found = item;
            return true;
          }
        }
      } catch (e) {
        if (!(e instanceof error.StaleElementReferenceError)) throw e;
      }
      return false;
    },
    timeout,
    `Tree item "${label}" did not show description ${expected} within ${timeout}ms (last seen: "${last}")`
  );
  return found as TreeItem;
}

/**
 * Waits for a visible row whose label matches. For resources whose label carries decorations that depend on the data,
 * e.g. "TCPIP1 [Port #0]" or "URIMAP1 [HTTP]", where `waitForItem` would need the exact text.
 */
export async function waitForItemLabelMatching(section: CustomTreeSection, pattern: RegExp, timeout = TIMEOUT): Promise<TreeItem> {
  let found: TreeItem | undefined;
  await VSBrowser.instance.driver.wait(
    async () => {
      try {
        for (const item of await section.getVisibleItems()) {
          if (pattern.test(await item.getLabel())) {
            found = item;
            return true;
          }
        }
      } catch (e) {
        if (!(e instanceof error.StaleElementReferenceError)) throw e;
      }
      return false;
    },
    timeout,
    `No tree item with a label matching ${pattern} appeared within ${timeout}ms`
  );
  return found as TreeItem;
}

/** Resolves with the first notification whose message contains `text`. */
export async function waitForNotification(text: string, timeout = TIMEOUT): Promise<Notification> {
  let found: Notification | undefined;
  await VSBrowser.instance.driver.wait(
    async () => {
      try {
        for (const n of await new Workbench().getNotifications()) {
          if ((await n.getMessage()).includes(text)) {
            found = n;
            return true;
          }
        }
      } catch (e) {
        // Notifications come and go while we poll (e.g. progress toasts); retry on the next tick.
        if (!(e instanceof error.StaleElementReferenceError)) throw e;
      }
      return false;
    },
    timeout,
    `Notification containing "${text}" did not appear within ${timeout}ms`
  );
  return found as Notification;
}

/** Clears notifications and editors left behind by a previous test. */
export async function resetWorkbench(): Promise<void> {
  // Dismiss a quick pick / input box / menu a failed test may have left open.
  await VSBrowser.instance.driver.actions().sendKeys(Key.ESCAPE).perform();
  const workbench = new Workbench();
  await workbench.executeCommand("Notifications: Clear All Notifications");
  await new EditorView().closeAllEditors();
}

/** Runs `fn` inside the Resource Inspector webview view, always switching back afterwards. */
export async function withResourceInspector<T>(fn: (view: WebviewView) => Promise<T>): Promise<T> {
  const view = new WebviewView();
  await view.switchToFrame(TIMEOUT);
  try {
    return await fn(view);
  } finally {
    await view.switchBack();
  }
}

/* ------------------------------------------------------------------------------------------------
 * Tree helpers
 * ---------------------------------------------------------------------------------------------- */

/** Expands profile > plex > Regions > region > `type` (e.g. "Programs"). Defaults are the mock's PLEX1/REGION1. */
export function openRegionResources(section: CustomTreeSection, type: string, where: { plex?: string; region?: string } = {}): Promise<TreeItem> {
  const { plex = constants.CICSPLEX_NAME, region = constants.REGION_NAME } = where;
  return expandTo(section, constants.PROFILE_NAME, plex, "Regions", region, type);
}

/** Expands profile > plex > "All <type>", the plex-level combined view (e.g. "All JVM Servers"). */
export function openPlexResources(section: CustomTreeSection, allLabel: string, plex = constants.CICSPLEX_NAME): Promise<TreeItem> {
  return expandTo(section, constants.PROFILE_NAME, plex, allLabel);
}

/** `TreeItem.getDescription()` throws when a row has no description; treat that as "". */
export async function getDescription(item: TreeItem): Promise<string> {
  try {
    return (await item.getDescription()) ?? "";
  } catch (e) {
    if (e instanceof error.NoSuchElementError) return "";
    throw e;
  }
}

/** Labels of the rows currently rendered in the tree, top to bottom. */
export async function getVisibleLabels(section: CustomTreeSection): Promise<string[]> {
  const labels: string[] = [];
  for (const item of await section.getVisibleItems()) {
    labels.push(await item.getLabel());
  }
  return labels;
}

/** Waits until no row with exactly this label is rendered. */
export async function waitForItemGone(section: CustomTreeSection, label: string, timeout = TIMEOUT): Promise<void> {
  await VSBrowser.instance.driver.wait(async () => (await section.findItem(label)) === undefined, timeout, `Tree item "${label}" did not disappear`);
}

/** Clicks one of the inline (hover) action buttons of a tree row, e.g. "Filter Resources" or "View in table". */
export async function clickInlineAction(item: TreeItem, title: string): Promise<void> {
  let action = await item.getActionButton(title);
  await VSBrowser.instance.driver.wait(
    async () => {
      action = await item.getActionButton(title);
      return action !== undefined;
    },
    TIMEOUT,
    `Inline action "${title}" not found on the tree item`
  );
  await action!.click();
}

/** Types into the open input box / quick pick and presses Enter. Used for the filter and compare prompts. */
export async function submitInput(text: string): Promise<void> {
  const input = await InputBox.create(TIMEOUT);
  await input.setText(text);
  await input.confirm();
}

/**
 * Like `submitInput`, for a chain of prompts that reuse one input box (e.g. user name, then password): waits for the box to show
 * `placeholder` first, so the text cannot go to the previous prompt before it has been replaced.
 */
export async function submitInputForPrompt(placeholder: string, text: string): Promise<void> {
  const input = await InputBox.create(TIMEOUT);
  let last = "";
  await VSBrowser.instance.driver.wait(
    async () => {
      try {
        last = (await input.getPlaceHolder()) ?? "";
        return last.includes(placeholder);
      } catch (e) {
        if (!(e instanceof error.StaleElementReferenceError)) throw e;
        return false;
      }
    },
    TIMEOUT,
    `Input box did not show the "${placeholder}" prompt within ${TIMEOUT}ms (last seen: "${last}")`
  );
  await input.setText(text);
  await input.confirm();
}

/** Picks a quick pick entry, waiting for it to be listed (`InputBox.selectQuickPick` silently does nothing if it is not there yet). */
export async function pickQuickPick(label: string, timeout = TIMEOUT): Promise<void> {
  const input = await InputBox.create(timeout);
  await VSBrowser.instance.driver.wait(
    async () => {
      try {
        const pick = await input.findQuickPick(label);
        if (pick) {
          await pick.select();
          return true;
        }
      } catch (e) {
        if (!(e instanceof error.StaleElementReferenceError)) throw e;
      }
      return false;
    },
    timeout,
    `Quick pick "${label}" did not appear within ${timeout}ms`
  );
}

/** Opens a container's "Filter Resources" prompt, applies `pattern` and waits for the node to show it. */
export async function filterResources(container: TreeItem, pattern: string, title = "Filter Resources"): Promise<void> {
  await clickInlineAction(container, title);
  await submitInput(pattern);
}

/**
 * Removes a filter the previous test left behind. Resource filters are kept in workspace state and the Regions filter on
 * the node, so they would leak into the next test.
 */
export async function clearFilterIfPresent(container: TreeItem | undefined, title: string): Promise<void> {
  if (!container) return;
  const action = await container.getActionButton(title);
  if (action) await action.click();
}

/** Notification with action buttons: waits for it, then clicks the button (e.g. the "Wait" / "Kill" prompts). */
export async function takeNotificationAction(text: string, button: string): Promise<void> {
  const notification = await waitForNotification(text);
  await notification.takeAction(button);
}

/** Selects every row between `first` and `last` (click, then shift-click) and right-clicks `last` for its menu. */
export async function selectRange(first: TreeItem, last: TreeItem, menuTitle: string): Promise<void> {
  await first.select();
  await VSBrowser.instance.driver.actions().keyDown(Key.SHIFT).click(last).keyUp(Key.SHIFT).perform();
  await selectContextMenuItem(last, menuTitle);
}

/** Adds each item to the selection with Ctrl (Cmd on macOS) + click, then right-clicks the last one for its menu. */
export async function selectItems(items: TreeItem[], menuTitle: string): Promise<void> {
  const modifier = process.platform === "darwin" ? Key.COMMAND : Key.CONTROL;
  await items[0].select();
  const actions = VSBrowser.instance.driver.actions().keyDown(modifier);
  for (const item of items.slice(1)) actions.click(item);
  await actions.keyUp(modifier).perform();
  await selectContextMenuItem(items[items.length - 1], menuTitle);
}

/** Titles of the Zowe Explorer sections that sit next to the CICS tree. */
export const ZoweSection = {
  DATA_SETS: "Data Sets",
  USS: "Unix System Services (USS)",
  JOBS: "Jobs",
} as const;
export type ZoweSectionTitle = (typeof ZoweSection)[keyof typeof ZoweSection];

/**
 * A Zowe Explorer section other than CICS: "Data Sets", "Unix System Services (USS)" or "Jobs" (see `ZoweSection`).
 * Expands it and waits until its rows can be read. The other sections stay as they are, so call `openCicsTree()` again to
 * give the CICS tree its room back.
 */
export async function openZoweSection(title: ZoweSectionTitle): Promise<CustomTreeSection> {
  const control = await new ActivityBar().getViewControl("Zowe Explorer");
  if (!control) throw new Error("Zowe Explorer view control not found in the activity bar");
  const view = await control.openView();
  const section = (await view.getContent().getSection(title)) as CustomTreeSection;
  await section.expand();
  await VSBrowser.instance.driver.wait(
    async () => {
      try {
        await section.getVisibleItems();
        return true;
      } catch {
        return false;
      }
    },
    TIMEOUT,
    `Zowe Explorer section "${title}" did not become interactable`
  );
  return section;
}

/** Whether a Zowe Explorer section is currently expanded. Used to assert that a command moved focus to it. */
export async function isZoweSectionExpanded(title: ZoweSectionTitle): Promise<boolean> {
  const control = await new ActivityBar().getViewControl("Zowe Explorer");
  if (!control) throw new Error("Zowe Explorer view control not found in the activity bar");
  const view = await control.openView();
  const section = await view.getContent().getSection(title);
  return section.isExpanded();
}

/* ------------------------------------------------------------------------------------------------
 * Resource Inspector helpers
 * ---------------------------------------------------------------------------------------------- */

const INSPECTOR_MENU_ITEM = By.css('[role="menuitem"]');
const normalise = (text: string) => text.replace(/\s+/g, "");

/** Right-clicks a resource and waits for the Resource Inspector to show it. `expected` defaults to the item's label. */
export async function inspectResource(item: TreeItem, expected?: string, menuTitle = "Inspect Resource"): Promise<void> {
  const name = expected ?? (await item.getLabel());
  await selectContextMenuItem(item, menuTitle);
  await waitForInspectorText(name);
}

/** Waits for `text` (whitespace-insensitive, case-insensitive) to be rendered in the inspector. Rendered text is upper-cased by CSS in places. */
export async function waitForInspectorText(text: string, timeout = TIMEOUT): Promise<void> {
  await withResourceInspector(async (view) => {
    const root = await getInspectorRoot(view, timeout);
    await VSBrowser.instance.driver.wait(
      async () =>
        normalise(await root.getText())
          .toLowerCase()
          .includes(normalise(text).toLowerCase()),
      timeout,
      `Resource Inspector did not show "${text}" within ${timeout}ms`
    );
  });
}

/** The inspector's visible text. */
export function getInspectorText(): Promise<string> {
  return withResourceInspector(async (view) => (await getInspectorRoot(view)).getText());
}

/** Resolves the `#webviewRoot` element once the webview has rendered. Call from inside `withResourceInspector`. */
export async function getInspectorRoot(view: WebviewView, timeout = TIMEOUT) {
  return VSBrowser.instance.driver.wait(
    async () => (await view.findWebElements(By.id("webviewRoot")))[0],
    timeout,
    "Resource Inspector did not render"
  );
}

/** Opens the kebab menu in the inspector, calls `fn` while it is open, then closes it again. */
async function withInspectorMenu<T>(fn: (view: WebviewView) => Promise<T>, keepOpen = false): Promise<T> {
  return withResourceInspector(async (view) => {
    const driver = VSBrowser.instance.driver;
    const kebab = await driver.wait(
      async () => (await view.findWebElements(By.css(".codicon-kebab-vertical")))[0],
      TIMEOUT,
      "Actions menu not found"
    );
    await kebab.click();
    // The dropdown is portalled into document.body, outside #webviewRoot.
    await driver.wait(async () => (await view.findWebElements(INSPECTOR_MENU_ITEM)).length > 0, TIMEOUT, "Actions menu did not open");
    const result = await fn(view);
    if (!keepOpen) await kebab.click();
    return result;
  });
}

/** Labels offered by the inspector's actions menu. */
export function getInspectorMenuItems(): Promise<string[]> {
  return withInspectorMenu(async (view) => {
    const labels: string[] = [];
    for (const item of await view.findWebElements(INSPECTOR_MENU_ITEM)) labels.push((await item.getText()).trim());
    return labels;
  });
}

/** Clicks an entry of the inspector's actions menu. */
export async function clickInspectorMenuItem(label: string): Promise<void> {
  await withInspectorMenu(async (view) => {
    for (const item of await view.findWebElements(INSPECTOR_MENU_ITEM)) {
      if ((await item.getText()).trim() === label) {
        await item.click();
        return;
      }
    }
    throw new Error(`Resource Inspector menu has no "${label}" entry`);
  }, true);
}

/** Clicks the refresh icon in the inspector. */
export async function refreshInspector(): Promise<void> {
  await withResourceInspector(async (view) => {
    await (await view.findWebElement(By.id("refresh-icon"))).click();
  });
}

/* ------------------------------------------------------------------------------------------------
 * Multi-resource (table) view helpers. The table is rendered in the same Resource Inspector webview.
 * ---------------------------------------------------------------------------------------------- */

const TABLE_HEADER = By.css("thead th");
const TABLE_ROW = By.css("tbody tr");

/** Waits for the table view to render and resolves with its header texts (the first is "RESOURCE"). */
export function getTableHeaders(): Promise<string[]> {
  return withResourceInspector(async (view) => {
    await getInspectorRoot(view);
    // The table re-renders after a refresh, so a header found a moment ago can be stale by the time its text is read.
    return VSBrowser.instance.driver.wait(
      async () => {
        try {
          const found = await view.findWebElements(TABLE_HEADER);
          if (found.length === 0) return undefined;
          return await Promise.all(found.map(async (h) => (await h.getText()).trim()));
        } catch (e) {
          if (!(e instanceof error.StaleElementReferenceError)) throw e;
          return undefined;
        }
      },
      TIMEOUT,
      "Table view did not render"
    );
  });
}

/** The first cell of every table row currently shown, i.e. the resource names. */
export function getTableRowNames(): Promise<string[]> {
  return withResourceInspector(async (view) => {
    const names: string[] = [];
    for (const row of await view.findWebElements(TABLE_ROW)) {
      const cells = await row.findElements(By.css("td"));
      if (cells.length > 0) names.push((await cells[0].getText()).trim());
    }
    return names;
  });
}

/** The text of every table row, cells separated by a space, e.g. "PROG1 ENABLED 0 LIB1". */
export function getTableRowTexts(): Promise<string[]> {
  return withResourceInspector(async (view) => {
    const texts: string[] = [];
    for (const row of await view.findWebElements(TABLE_ROW)) texts.push((await row.getText()).replace(/\s+/g, " ").trim());
    return texts;
  });
}

/** Waits until the table shows exactly the rows `predicate` accepts, e.g. after typing in the search box. */
export async function waitForTableRows(predicate: (names: string[]) => boolean, description: string, timeout = TIMEOUT): Promise<string[]> {
  let names: string[] = [];
  await VSBrowser.instance.driver.wait(
    async () => {
      try {
        names = await getTableRowNames();
        return predicate(names);
      } catch (e) {
        if (!(e instanceof error.StaleElementReferenceError)) throw e;
        return false;
      }
    },
    timeout,
    `Table rows did not match: ${description}`
  );
  return names;
}

/** Types into the table's search box (the first input of the webview). An empty string clears it. */
export async function searchTable(text: string): Promise<void> {
  await withResourceInspector(async (view) => {
    const input = await view.findWebElement(By.css("input"));
    // WebElement.clear() does not reach React's onChange, so delete the characters with the keyboard.
    const current = (await input.getAttribute("value")) ?? "";
    if (current) await input.sendKeys(Key.BACK_SPACE.repeat(current.length));
    if (text) await input.sendKeys(text);
  });
}

/** Whether a header cell is sticky-positioned, which keeps the RESOURCE column in view while scrolling. */
export function isTableHeaderSticky(index = 0): Promise<boolean> {
  return withResourceInspector(async (view) => {
    const headers = await view.findWebElements(TABLE_HEADER);
    return ((await headers[index].getAttribute("class")) ?? "").includes("sticky");
  });
}

/* ------------------------------------------------------------------------------------------------
 * Portalled menus. The webview's dropdowns (kebab menus, row actions) render into document.body rather than under #webviewRoot.
 * ---------------------------------------------------------------------------------------------- */

/** Opens the n-th kebab menu in the webview (0 = the first, e.g. the resource title or first table row) and waits for its items. */
export async function openWebviewKebabMenu(index = 0): Promise<void> {
  await withResourceInspector(async (view) => {
    const driver = VSBrowser.instance.driver;
    const kebab = await driver.wait(
      async () => (await view.findWebElements(By.css(".codicon-kebab-vertical")))[index],
      TIMEOUT,
      `Kebab menu ${index} not found`
    );
    await kebab.click();
    await driver.wait(async () => (await view.findWebElements(INSPECTOR_MENU_ITEM)).length > 0, TIMEOUT, "Menu did not open");
  });
}

/** Labels of the entries of a menu left open by `openWebviewKebabMenu`. */
export function getOpenWebviewMenuItems(): Promise<string[]> {
  return withResourceInspector(async (view) => {
    const labels: string[] = [];
    for (const item of await view.findWebElements(INSPECTOR_MENU_ITEM)) labels.push((await item.getText()).trim());
    return labels;
  });
}

/** Closes a menu left open by `openWebviewKebabMenu`. */
export async function closeWebviewMenu(): Promise<void> {
  // The key has to go to the webview: an Escape sent to the workbench leaves the menu open and focus inside the webview.
  await withResourceInspector(async () => {
    await VSBrowser.instance.driver.actions().sendKeys(Key.ESCAPE).perform();
  });
  await VSBrowser.instance.driver.wait(
    () => withResourceInspector(async (view) => (await view.findWebElements(INSPECTOR_MENU_ITEM)).length === 0),
    TIMEOUT,
    "Menu did not close"
  );
}

/**
 * Runs the inspector's "Compare to..." action against `name` in the default region: "Other CICS Region" > profile > plex > region,
 * then the resource name. Waits for both resource names to be shown side by side.
 */
export async function compareInspectedResourceTo(current: string, name: string, where: { plex?: string; region?: string } = {}): Promise<void> {
  const { plex = constants.CICSPLEX_NAME, region = constants.REGION_NAME } = where;
  const STEP_TIMEOUT = 8_000;
  const ATTEMPTS = 3;

  // The region prompts are a chain of quick picks the extension hides and shows again while it loads the next one. Once in a
  // while one of them is not visible when the test looks for it. Dismiss what is left and run the prompts again from the menu.
  for (let attempt = 1; ; attempt++) {
    let step = "open Compare to...";
    try {
      await clickInspectorMenuItem("Compare to...");
      for (const label of ["Other CICS Region", constants.PROFILE_NAME, plex, region]) {
        step = `pick "${label}"`;
        await pickQuickPick(label, STEP_TIMEOUT);
      }
      // Either an input box (no recent resources of this type) or a quick pick that turns the typed text into its first entry.
      step = `enter "${name}"`;
      const input = await InputBox.create(STEP_TIMEOUT);
      await input.setText(name);
      await input.confirm();
      break;
    } catch (e) {
      if (!(e instanceof error.TimeoutError)) throw e;
      if (attempt === ATTEMPTS) throw new Error(`Compare to... failed to ${step} after ${ATTEMPTS} attempts: ${e.message}`);
      await VSBrowser.instance.driver.actions().sendKeys(Key.ESCAPE, Key.ESCAPE).perform();
    }
  }
  await waitForInspectorText(current);
  await waitForInspectorText(name);
}

/** The system clipboard, as seen by the test process. Loaded lazily: clipboardy is ESM-only. */
export async function readClipboard(): Promise<string> {
  const { default: clipboard } = await import("clipboardy");
  return clipboard.read();
}

/** Empties the system clipboard, so a later `waitForClipboard` cannot be satisfied by an earlier test. */
export async function clearClipboard(): Promise<void> {
  const { default: clipboard } = await import("clipboardy");
  await clipboard.write("");
}

/** Waits for the system clipboard to hold exactly `expected`. */
export async function waitForClipboard(expected: string, timeout = TIMEOUT): Promise<void> {
  let last = "";
  await VSBrowser.instance.driver.wait(
    async () => {
      last = await readClipboard();
      return last === expected;
    },
    timeout,
    `Clipboard did not become "${expected}" within ${timeout}ms (last seen: "${last}")`
  );
}

/* ------------------------------------------------------------------------------------------------
 * Extension lifecycle
 * ---------------------------------------------------------------------------------------------- */

/** Installs a .vsix through "Extensions: Install from VSIX..." and waits for VS Code to report it. */
export async function installVsix(vsixPath: string): Promise<void> {
  await new Workbench().executeCommand("Extensions: Install from VSIX...");
  // ExTester runs VS Code with custom dialogs, so the file picker is an input box that takes the full path.
  const input = await InputBox.create(TIMEOUT);
  await input.setText(vsixPath);
  await input.confirm();
  await waitForNotification("Completed installing extension", 60_000);
}

/** Ids (lower case, `publisher.name`) of the extensions VS Code has recorded as installed in the test instance's extensions folder. */
export function getInstalledExtensionIds(): string[] {
  const folder = process.env.EXTENSIONS_FOLDER;
  if (!folder) throw new Error("EXTENSIONS_FOLDER is not set; ExTester should have set it from the extensionsDir option");
  const manifest = path.join(folder, "extensions.json");
  if (!fs.existsSync(manifest)) return [];
  return JSON.parse(fs.readFileSync(manifest, "utf8")).map((ext: { identifier: { id: string } }) => ext.identifier.id.toLowerCase());
}

/**
 * Uninstalls an extension through the Extensions view and waits until VS Code has dropped it from its extensions folder.
 * The Extensions view keeps listing it with "Restart Required" (it stays active until the window is reloaded), so the folder
 * is what tells whether it will be gone the next time VS Code starts.
 */
export async function uninstallExtension(id: string, name: string): Promise<void> {
  if (!getInstalledExtensionIds().includes(id.toLowerCase())) return;
  const control = await new ActivityBar().getViewControl("Extensions");
  if (!control) throw new Error("Extensions view control not found in the activity bar");
  const view = await control.openView();
  const section = (await view.getContent().getSection("Installed")) as ExtensionsViewSection;
  // The manage context menu can fail to open on the first attempt (the right-click produces no
  // menu, e.g. when the UI hasn't fully settled after a resetWorkbench).  Retry until it works.
  await VSBrowser.instance.driver.wait(
    async () => {
      const item = await section.findItem(`@installed ${name}`);
      if (!item) return false;
      try {
        await (await item.manage()).select("Uninstall");
        return true;
      } catch {
        return false;
      }
    },
    TIMEOUT,
    `Could not open the manage menu for extension "${name}" to uninstall it`
  );
  await VSBrowser.instance.driver.wait(
    () => !getInstalledExtensionIds().includes(id.toLowerCase()),
    TIMEOUT,
    `Extension "${id}" is still recorded as installed`
  );
}
