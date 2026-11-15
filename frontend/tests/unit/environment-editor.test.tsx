import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { EnvironmentEditor } from "../../src/modules/environments/EnvironmentEditor";

const PROFILE = { id: 10, projectId: 1, name: "Development", kind: "development" as const, isActive: true };

vi.mock("../../src/api/projects", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/api/projects")>();
  return { ...actual, listProjects: vi.fn(async () => []) };
});

vi.mock("../../src/api/environments", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/api/environments")>();
  return {
    ...actual,
    listProfiles: vi.fn(async () => [PROFILE]),
    getProfileVariables: vi.fn(async () => [
      { key: "API_URL", value: "http://localhost:3000", isRequired: false, isSecret: false },
    ]),
    resolveEnvironment: vi.fn(async () => ({
      effective: [
        { key: "API_URL", value: "http://localhost:3000", source: "profile", isSecret: false },
        { key: "PATH", value: "/usr/bin", source: "system", isSecret: false },
      ],
      missingRequired: [],
    })),
    importDotenv: vi.fn(async () => ({
      conflicts: [{ key: "API_URL", existingValue: "http://localhost:3000", incomingValue: "http://localhost:4000" }],
      additions: [{ key: "NEW_KEY", value: "hello" }],
    })),
    replaceProfileVariables: vi.fn(async (_id, vars) => vars),
    exportDotenvUrl: vi.fn(() => "/api/environment/profiles/10/variables/export"),
  };
});

describe("EnvironmentEditor", () => {
  it("renders the effective configuration with each key's source", async () => {
    render(
      <MemoryRouter initialEntries={["/environments?project=1"]}>
        <EnvironmentEditor />
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByText("Effective configuration")).toBeInTheDocument());
    expect(screen.getByText("profile")).toBeInTheDocument();
    expect(screen.getByText("system")).toBeInTheDocument();
  });

  it("shows a conflict-resolution choice after previewing a .env import", async () => {
    render(
      <MemoryRouter initialEntries={["/environments?project=1"]}>
        <EnvironmentEditor />
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByPlaceholderText("KEY=value")).toBeInTheDocument());
    await userEvent.type(screen.getByPlaceholderText("KEY=value"), "API_URL=http://localhost:4000");
    await userEvent.click(screen.getByText("Preview import"));

    await waitFor(() => expect(screen.getByText(/1 new variable/)).toBeInTheDocument());
    expect(screen.getAllByText("API_URL").length).toBeGreaterThan(0);
    expect(screen.getByText("Apply import")).toBeInTheDocument();
  });
});
