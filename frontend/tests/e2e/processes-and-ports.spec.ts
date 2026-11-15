import os from "node:os";
import { spawn, type ChildProcess } from "node:child_process";
import { test, expect, type Page } from "@playwright/test";
import { removeProject } from "./cleanup";

// Real processes and sockets end to end (specs/004-process-port-git quickstart.md
// scenarios 1, 8, 9): an action that serves HTTP shows up under Processes and
// Ports, is stopped from Ports, and a port taken by a stranger blocks a start.

const freePort = () => 41_000 + Math.floor(Math.random() * 8_000);

async function createAction(page: Page, name: string, script: string, expectedPort: number) {
  await page.getByRole("button", { name: "+ New action" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill(name);
  await dialog.getByLabel("Command").fill(process.execPath);
  await dialog.getByLabel("Arguments (one per line)").fill(`-e\n${script}`);
  await dialog.getByLabel("Expected ports").fill(String(expectedPort));
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(dialog).toBeHidden();
}

const actionRow = (page: Page, name: string) => page.getByRole("listitem").filter({ hasText: name });

let stranger: ChildProcess | null = null;
const projectName = `e2e-ports-${Date.now()}`;
test.afterEach(({ page }) => removeProject(page, projectName));
test.afterAll(() => stranger?.kill());

test("an action's server appears under Processes and Ports, stops from Ports, and a taken port blocks a start", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const port = freePort();
  await page.goto("/projects");
  await page.getByRole("button", { name: "New Project", exact: true }).click();
  await page.getByLabel("Project name").fill(projectName);
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByRole("heading", { name: projectName })).toBeVisible();
  await page.getByLabel("Working directory").fill(os.tmpdir());
  await page.getByRole("button", { name: "Save changes" }).click();
  const projectUrl = page.url();

  await createAction(
    page,
    "Server",
    `require('http').createServer((q, s) => s.end('ok')).listen(${port}, '127.0.0.1', () => console.log('LISTENING'))`,
    port,
  );
  await actionRow(page, "Server").getByRole("button", { name: "Run" }).click();
  // Scrolled into view first: xterm only paints what is on screen, and the viewer can sit below a tall bottom panel.
  const output = page.locator(".xterm-rows");
  await expect
    .poll(async () => {
      await output.scrollIntoViewIfNeeded({ timeout: 1_000 }).catch(() => {});
      return output.textContent({ timeout: 1_000 }).catch(() => "");
    })
    .toContain("LISTENING");

  // Processes: the server's process, linked to its project and action.
  await page.goto("/processes");
  const owner = page.getByRole("link", { name: `${projectName} › Server` });
  await expect(owner).toBeVisible({ timeout: 20_000 });

  // Ports: the port, held by the same action, and expected by it.
  await page.goto("/ports");
  await page.getByLabel("Filter ports").fill(String(port));
  const row = page.getByRole("row").filter({ hasText: String(port) });
  await expect(row.getByRole("link", { name: `${projectName} › Server` })).toHaveCount(2, { timeout: 20_000 });

  await row.getByRole("button", { name: "Stop" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Stop" }).click();
  await expect(page.getByText("No port matches the filter.")).toBeVisible({ timeout: 20_000 });

  // A port held by a process the portal did not start: warned before anything starts.
  const strangerPort = freePort();
  stranger = spawn(
    process.execPath,
    ["-e", `require('net').createServer().listen(${strangerPort}, '127.0.0.1', () => console.log('LISTENING'))`],
    { stdio: ["ignore", "pipe", "ignore"] },
  );
  await new Promise<void>((resolve) => stranger!.stdout!.once("data", () => resolve()));
  await page.goto(projectUrl);
  await expect(actionRow(page, "Server").getByText("Cancelled")).toBeVisible();
  await createAction(page, "Blocked", "setInterval(() => {}, 1000)", strangerPort);
  await actionRow(page, "Blocked").getByRole("button", { name: "Run" }).click();
  // Naming the holder takes a process snapshot, which is slower the first time.
  const conflict = page.getByRole("dialog");
  await expect(conflict.getByText("Port already in use")).toBeVisible({ timeout: 15_000 });
  await expect(conflict).toContainText("which the portal did not start");
  await expect(conflict).toContainText("Free instead:");
  await conflict.getByRole("button", { name: "Cancel" }).click();
  await expect(actionRow(page, "Blocked").getByText("Running")).toHaveCount(0);

  // Clean up the project (and with it, its actions and history).
  await page.getByRole("button", { name: "Delete", exact: true }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await expect(page).toHaveURL(/\/projects$/);
});
