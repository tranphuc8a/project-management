import { useEffect, useState } from "react";
import { getConfig, updateConfig } from "../../api/client";
import { listTerminalProfiles, type TerminalProfile } from "../../api/terminalProfiles";
import { Button } from "../../design-system/button";
import { TerminalProfileEditor } from "../terminal-profiles/TerminalProfileEditor";

export function SettingsScreen() {
  const [defaultTerminalProfileId, setDefaultTerminalProfileId] = useState<number | null>(null);
  const [terminalProfiles, setTerminalProfiles] = useState<TerminalProfile[]>([]);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    getConfig().then((c) => setDefaultTerminalProfileId(c.defaultTerminalProfileId));
    listTerminalProfiles().then(setTerminalProfiles);
  }, []);

  async function save(value: number | null) {
    setDefaultTerminalProfileId(value);
    await updateConfig({ defaultTerminalProfileId: value });
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  }

  function refreshTerminalProfiles() {
    listTerminalProfiles().then(setTerminalProfiles);
  }

  return (
    <div className="flex flex-col gap-8">
      <div className="flex max-w-md flex-col gap-4">
        <h1 className="text-lg font-semibold text-text">Settings</h1>

        <label className="text-sm text-text-muted">
          Default terminal profile
          <select
            value={defaultTerminalProfileId ?? ""}
            onChange={(e) => save(e.target.value ? Number(e.target.value) : null)}
            className="mt-1 h-8 w-full rounded-md border border-canvas-border bg-canvas-subtle px-2 text-sm text-text"
          >
            <option value="">None</option>
            {terminalProfiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>

        {saved && <p className="text-sm text-status-success">Saved.</p>}

        <Button variant="secondary" size="sm" disabled title="More settings arrive in later phases">
          More settings coming in later phases
        </Button>
      </div>

      <div>
        <h2 className="mb-3 text-base font-semibold text-text">Terminal Profiles</h2>
        <TerminalProfileEditor onProfilesChanged={refreshTerminalProfiles} />
      </div>
    </div>
  );
}
