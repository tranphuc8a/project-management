import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { SettingsScreen } from "../../src/modules/settings/SettingsScreen";

vi.mock("../../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/api/client")>();
  return {
    ...actual,
    getConfig: vi.fn(async () => ({
      sidebarCollapsed: false,
      bottomPanelSize: 240,
      defaultTerminalProfileId: 2,
      updatedAt: "2026-01-01T00:00:00.000Z",
    })),
    updateConfig: vi.fn(),
  };
});

vi.mock("../../src/api/terminalProfiles", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/api/terminalProfiles")>();
  return {
    ...actual,
    listTerminalProfiles: vi.fn(async () => [
      {
        id: 1,
        name: "Default",
        shell: "powershell",
        executable: null,
        arguments: [],
        workingDirectory: null,
        envVars: {},
        startupCommand: null,
        fontFamily: null,
        fontSize: null,
        theme: null,
        projectId: null,
        shellAvailable: true,
      },
      {
        id: 2,
        name: "Alt profile",
        shell: "zsh",
        executable: null,
        arguments: [],
        workingDirectory: null,
        envVars: {},
        startupCommand: null,
        fontFamily: null,
        fontSize: null,
        theme: null,
        projectId: null,
        shellAvailable: false,
      },
    ]),
  };
});

describe("SettingsScreen", () => {
  it("renders the persisted defaultTerminalProfileId as the selected dropdown value", async () => {
    render(<SettingsScreen />);

    await waitFor(() => {
      const select = screen.getByLabelText("Default terminal profile") as HTMLSelectElement;
      expect(select.value).toBe("2");
    });
  });
});
