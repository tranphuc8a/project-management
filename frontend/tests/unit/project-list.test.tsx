import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { ProjectListScreen } from "../../src/modules/projects/ProjectListScreen";
import type { Project } from "../../src/api/projects";

const FIXTURE_PROJECTS: Project[] = [
  {
    id: 1,
    name: "alpha-api",
    description: null,
    repositoryPath: null,
    gitRemoteUrl: null,
    defaultBranch: "main",
    projectType: "node",
    language: "TypeScript",
    framework: "React",
    workingDirectory: null,
    defaultPort: null,
    defaultEnvironmentProfileId: null,
    defaultBuildCommand: null,
    defaultRunCommand: null,
    icon: null,
    tags: ["backend"],
    isFavorite: false,
    workingDirectoryMissing: false,
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: 2,
    name: "beta-service",
    description: null,
    repositoryPath: null,
    gitRemoteUrl: null,
    defaultBranch: "main",
    projectType: "python",
    language: "Python",
    framework: "FastAPI",
    workingDirectory: null,
    defaultPort: null,
    defaultEnvironmentProfileId: null,
    defaultBuildCommand: null,
    defaultRunCommand: null,
    icon: null,
    tags: ["api"],
    isFavorite: true,
    workingDirectoryMissing: false,
    updatedAt: "2026-01-02T00:00:00.000Z",
  },
];

vi.mock("../../src/api/projects", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/api/projects")>();
  return {
    ...actual,
    listProjects: vi.fn(async () => FIXTURE_PROJECTS),
    updateProject: vi.fn(),
  };
});

describe("ProjectListScreen", () => {
  it("lists all projects and filters by search text", async () => {
    render(
      <MemoryRouter>
        <ProjectListScreen />
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByText("alpha-api")).toBeInTheDocument());
    expect(screen.getByText("beta-service")).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("Search projects"), "beta");

    expect(screen.queryByText("alpha-api")).not.toBeInTheDocument();
    expect(screen.getByText("beta-service")).toBeInTheDocument();
  });

  it("filters to favorites only", async () => {
    render(
      <MemoryRouter>
        <ProjectListScreen />
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByText("alpha-api")).toBeInTheDocument());
    await userEvent.click(screen.getByText("★ Favorites"));

    expect(screen.queryByText("alpha-api")).not.toBeInTheDocument();
    expect(screen.getByText("beta-service")).toBeInTheDocument();
  });

  it("filters by project type", async () => {
    render(
      <MemoryRouter>
        <ProjectListScreen />
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByText("alpha-api")).toBeInTheDocument());
    await userEvent.selectOptions(screen.getByLabelText("Filter by type"), "python");

    expect(screen.queryByText("alpha-api")).not.toBeInTheDocument();
    expect(screen.getByText("beta-service")).toBeInTheDocument();
  });
});
