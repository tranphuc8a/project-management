import { test, expect } from "@playwright/test";

// SC-001: a developer starting from a cold state reaches a fully rendered
// shell in under 5 seconds. Full backend-connected verification (status bar
// reaching "Connected") is covered by quickstart.md's manual scenario 1,
// since that requires the backend process running alongside this test's
// frontend-only webServer.
test("renders the full application shell within 5 seconds", async ({ page }) => {
  const start = Date.now();
  await page.goto("/");

  await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
  await expect(page.getByLabel("Global search")).toBeVisible();
  await expect(page.getByText(/connecting|connected|reconnecting|disconnected/i)).toBeVisible();

  expect(Date.now() - start).toBeLessThan(5000);
});

test("a still-placeholder module destination renders its labeled placeholder, never a blank route", async ({
  page,
}) => {
  // Phase 2 replaced the Projects/Environments/Settings placeholders with real
  // screens (specs/002-project-environment-management); Workspaces remains a
  // placeholder until its own later phase, so it still exercises this path.
  await page.goto("/workspaces");
  await expect(page.getByRole("main").getByText("Workspaces")).toBeVisible();
  await expect(page.getByText(/not yet implemented/i)).toBeVisible();
});
