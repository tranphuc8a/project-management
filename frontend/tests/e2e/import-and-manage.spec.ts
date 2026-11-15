import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, expect } from "@playwright/test";

// End-to-end "import → manage" flow this phase exists to deliver (quickstart.md).
// Requires both the backend and frontend dev servers (playwright.config.ts's
// webServer array starts both).

let fixtureDir: string;

test.beforeAll(() => {
  fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), "dwp-e2e-import-"));
  fs.writeFileSync(
    path.join(fixtureDir, "package.json"),
    JSON.stringify({ name: "e2e-sample", dependencies: { react: "^18.3.1" } }),
  );
});

test.afterAll(() => {
  fs.rmSync(fixtureDir, { recursive: true, force: true });
});

test("import a project, confirm detected fields, add an environment variable, see it resolved", async ({
  page,
}) => {
  await page.goto("/projects");

  await page.getByRole("button", { name: "Import", exact: true }).click();

  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Directory path").fill(fixtureDir);
  await dialog.getByRole("button", { name: "Detect" }).click();

  // Single ecosystem (node/React) matches, so the dialog advances straight to
  // the review step rather than a candidate-selection step.
  await expect(dialog.getByText("Type: node")).toBeVisible();
  await expect(dialog.getByText("Framework: React")).toBeVisible();

  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await expect(dialog).toBeHidden();

  const projectName = path.basename(fixtureDir);
  await expect(page.getByText(projectName)).toBeVisible();

  await page.getByText(projectName).click();
  await expect(page.getByRole("heading", { name: projectName })).toBeVisible();

  await page.getByText("Manage environment profiles").click();
  await page.getByPlaceholder("New profile name").fill("Development");
  await page.getByRole("button", { name: "Add profile" }).click();

  await expect(page.getByRole("heading", { name: "Development" })).toBeVisible();
  await page.getByRole("button", { name: "Set active" }).click();

  await page.getByRole("button", { name: "+ Add variable" }).click();

  const keyInput = page.locator("table").first().locator("tbody tr input").first();
  await keyInput.fill("API_URL");

  await page.getByRole("button", { name: "Save variables" }).click();
  await page.getByRole("button", { name: "Refresh" }).click();

  // The resolve preview renders the key as text; the editable row above holds it in an input.
  await expect(page.getByText("API_URL", { exact: true })).toBeVisible();
});
