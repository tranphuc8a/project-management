import os from "node:os";
import { test, expect, type Page } from "@playwright/test";

// Real processes end to end: the backend spawns `node`, output streams over the
// WebSocket, and xterm renders it (quickstart.md scenarios 1 and 3).

async function createAction(page: Page, name: string, script: string) {
  await page.getByRole("button", { name: "+ New action" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill(name);
  await dialog.getByLabel("Command").fill(process.execPath);
  await dialog.getByLabel("Arguments (one per line)").fill(`-e\n${script}`);
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(dialog).toBeHidden();
}

function actionRow(page: Page, name: string) {
  return page.getByRole("listitem").filter({ hasText: name });
}

test("run an action, watch output stream in, then cancel a long-running one", async ({ page }) => {
  const projectName = `e2e-actions-${Date.now()}`;
  await page.goto("/projects");
  await page.getByRole("button", { name: "New Project", exact: true }).click();
  await page.getByLabel("Project name").fill(projectName);
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByRole("heading", { name: projectName })).toBeVisible();

  await page.getByLabel("Working directory").fill(os.tmpdir());
  await page.getByRole("button", { name: "Save changes" }).click();

  await createAction(
    page,
    "Progressive",
    "let i = 0; const t = setInterval(() => { console.log('e2e-line-' + (++i)); if (i === 4) clearInterval(t); }, 600)",
  );
  await actionRow(page, "Progressive").getByRole("button", { name: "Run" }).click();

  const output = page.locator(".xterm-rows");
  await expect(output).toContainText("e2e-line-1");
  // The first line is visible while the process is still running: output streams, it is not buffered.
  await expect(page.getByText("Running").first()).toBeVisible();
  await expect(output).toContainText("e2e-line-4");
  await expect(actionRow(page, "Progressive").getByText("Succeeded")).toBeVisible();

  await createAction(page, "Forever", "let i = 0; setInterval(() => console.log('tick-' + (++i)), 300)");
  await actionRow(page, "Forever").getByRole("button", { name: "Run" }).click();
  await expect(output).toContainText("tick-2");
  await actionRow(page, "Forever").getByRole("button", { name: "Cancel" }).click();
  await expect(actionRow(page, "Forever").getByText("Cancelled")).toBeVisible();

  // Clean up the project (and with it, its actions and history).
  await page.getByRole("button", { name: "Delete", exact: true }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await expect(page).toHaveURL(/\/projects$/);
});
