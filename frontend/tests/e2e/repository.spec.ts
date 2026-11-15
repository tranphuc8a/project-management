import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { test, expect } from "@playwright/test";
import { removeProject } from "./cleanup";

// The repository view end to end with real Git (specs/004-process-port-git
// quickstart.md scenarios 12–14): see a change and its diff, stage and commit
// it, and find the commit in the history.

const projectName = `e2e-repo-${Date.now()}`;
let repo: string;

test.beforeAll(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), "dwp-e2e-repo-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "pipe" });
  git("init", "-q", "-b", "main");
  git("config", "user.name", "E2E Test");
  git("config", "user.email", "e2e@example.com");
  git("config", "commit.gpgsign", "false");
  fs.writeFileSync(path.join(repo, "notes.txt"), "first line\n");
  git("add", "notes.txt");
  git("commit", "-q", "-m", "initial notes");
});

test.afterEach(({ page }) => removeProject(page, projectName));
test.afterAll(() => fs.rmSync(repo, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

test("see a change and its diff, stage and commit it, and find it in the history", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/projects");
  await page.evaluate(
    ({ name, dir }) =>
      fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, workingDirectory: dir, repositoryPath: dir }),
      }),
    { name: projectName, dir: repo },
  );

  await page.goto("/repositories");
  const row = page.getByRole("listitem").filter({ hasText: projectName });
  await expect(row.getByText("main")).toBeVisible({ timeout: 15_000 });
  await expect(row.getByText("clean")).toBeVisible();
  await row.getByRole("link", { name: projectName }).click();

  // A change made outside the portal shows up with its diff.
  fs.appendFileSync(path.join(repo, "notes.txt"), "a line written by the e2e test\n");
  await page.getByRole("button", { name: "Refresh" }).click();
  const changes = page.getByRole("region", { name: "Changes" });
  await changes.getByRole("button", { name: "notes.txt" }).click();
  await expect(page.getByLabel("Changes in notes.txt")).toContainText("a line written by the e2e test");

  await changes.getByRole("button", { name: "Stage" }).click();
  await expect(page.getByRole("region", { name: "Staged" }).getByText("notes.txt")).toBeVisible();
  await page.getByLabel("Commit message").fill("e2e: add a line");
  await page.getByRole("button", { name: /^Commit 1 staged file/ }).click();
  await expect(page.getByText("Commit: done.")).toBeVisible();
  await expect(page.getByText("No changes — the working tree matches the last commit.")).toBeVisible();

  // The commit is in the history, with its diff.
  await page.getByRole("tab", { name: "History" }).click();
  await page.getByRole("listitem").filter({ hasText: "e2e: add a line" }).click();
  await page.getByRole("list", { name: "Changed files" }).getByRole("button", { name: /notes\.txt/ }).click();
  await expect(page.getByLabel("Changes in notes.txt")).toContainText("a line written by the e2e test");
  expect(execFileSync("git", ["log", "-1", "--format=%s"], { cwd: repo, encoding: "utf8" }).trim()).toBe("e2e: add a line");
});
