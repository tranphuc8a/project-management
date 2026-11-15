import type { Page } from "@playwright/test";

/**
 * Safety net for tests that start real processes: if a test fails midway, its
 * project (and anything it left running) is removed anyway, so leftovers never
 * hold concurrency slots or ports for the next run. Only the named project is
 * touched.
 */
export async function removeProject(page: Page, projectName: string): Promise<void> {
  if (!page.url().startsWith("http")) await page.goto("/projects");
  await page.evaluate(async (name) => {
    const projects: Array<{ id: number; name: string }> = await fetch("/api/projects").then((r) => r.json());
    const project = projects.find((p) => p.name === name);
    if (!project) return;
    const executions: Array<{ id: number; projectId: number; state: string }> = await fetch("/api/executions?limit=200").then(
      (r) => r.json(),
    );
    for (const e of executions) {
      if (e.projectId === project.id && ["pending", "queued", "starting", "running"].includes(e.state)) {
        await fetch(`/api/executions/${e.id}/cancel`, { method: "POST" });
      }
    }
    // Deleting is refused while a cancelled run is still winding down.
    for (let attempt = 0; attempt < 50; attempt++) {
      const response = await fetch(`/api/projects/${project.id}`, { method: "DELETE" });
      if (response.ok || response.status === 404) return;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }, projectName);
}
