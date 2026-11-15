import { test, expect } from "@playwright/test";

// A real PTY: the shell computes the marker, so seeing it proves the command ran
// (the typed text only contains the two halves). quickstart.md scenarios 10–13.
const marker = (label: string) =>
  process.platform === "win32" ? `Write-Output ('${label}' + '-ok')` : `echo ${label}''-ok`;

test("type into a real shell, refresh, and keep the same session", async ({ page }) => {
  await page.goto("/terminals");
  await page.getByRole("button", { name: "Open a terminal" }).click();

  const screen = page.locator("main .xterm-rows");
  const terminal = page.locator("main .xterm");
  await expect(screen).not.toBeEmpty({ timeout: 15_000 }); // the prompt

  await terminal.click();
  await page.keyboard.type(marker("before"));
  await page.keyboard.press("Enter");
  await expect(screen).toContainText("before-ok");

  await page.reload();

  // Same session: its earlier output is replayed, and it still accepts input.
  await expect(screen).toContainText("before-ok", { timeout: 15_000 });
  await terminal.click();
  await page.keyboard.type(marker("after"));
  await page.keyboard.press("Enter");
  await expect(screen).toContainText("after-ok");
  // A replayed terminal query must never be answered into the live command line.
  await expect(screen).not.toContainText("1;2c");

  await page.getByRole("button", { name: /^Close / }).click();
  await expect(page.getByText("No terminals open.")).toBeVisible();
});
