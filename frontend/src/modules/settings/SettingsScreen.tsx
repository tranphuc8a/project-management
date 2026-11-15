import { useEffect, useState } from "react";
import { getConfig, updateConfig, type AppConfigDto } from "../../api/client";
import { listTerminalProfiles, type TerminalProfile } from "../../api/terminalProfiles";
import { Input } from "../../design-system/input";
import { TerminalProfileEditor } from "../terminal-profiles/TerminalProfileEditor";

const MAX_CONCURRENT_LIMIT = 32;

export function SettingsScreen() {
  const [defaultTerminalProfileId, setDefaultTerminalProfileId] = useState<number | null>(null);
  const [maxConcurrent, setMaxConcurrent] = useState("");
  const [terminalProfiles, setTerminalProfiles] = useState<TerminalProfile[]>([]);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getConfig().then((c) => {
      setDefaultTerminalProfileId(c.defaultTerminalProfileId);
      setMaxConcurrent(String(c.maxConcurrentExecutions));
    });
    listTerminalProfiles().then(setTerminalProfiles);
  }, []);

  async function save(partial: Parameters<typeof updateConfig>[0]) {
    setError(null);
    try {
      const next: AppConfigDto = await updateConfig(partial);
      setDefaultTerminalProfileId(next.defaultTerminalProfileId);
      setMaxConcurrent(String(next.maxConcurrentExecutions));
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  function saveMaxConcurrent() {
    const value = Number(maxConcurrent);
    if (!Number.isInteger(value) || value < 1 || value > MAX_CONCURRENT_LIMIT) {
      setError(`Concurrent executions must be a whole number between 1 and ${MAX_CONCURRENT_LIMIT}`);
      return;
    }
    void save({ maxConcurrentExecutions: value });
  }

  return (
    <div className="flex flex-col gap-8">
      <div className="flex max-w-md flex-col gap-4">
        <h1 className="text-lg font-semibold text-text">Settings</h1>

        <label className="text-sm text-text-muted">
          Default terminal profile
          <select
            value={defaultTerminalProfileId ?? ""}
            onChange={(e) => save({ defaultTerminalProfileId: e.target.value ? Number(e.target.value) : null })}
            className="mt-1 h-8 w-full rounded-md border border-canvas-border bg-canvas-subtle px-2 text-sm text-text"
          >
            <option value="">Platform default shell</option>
            {terminalProfiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>

        <label className="text-sm text-text-muted">
          Maximum concurrent executions
          <Input
            type="number"
            min={1}
            max={MAX_CONCURRENT_LIMIT}
            value={maxConcurrent}
            onChange={(e) => setMaxConcurrent(e.target.value)}
            onBlur={saveMaxConcurrent}
            onKeyDown={(e) => e.key === "Enter" && saveMaxConcurrent()}
            className="mt-1 w-full"
          />
          <span className="mt-1 block text-xs text-text-faint">
            Further actions wait in a visible queue until a slot frees up.
          </span>
        </label>

        {saved && <p className="text-sm text-status-success">Saved.</p>}
        {error && <p className="text-sm text-status-danger">{error}</p>}
      </div>

      <div>
        <h2 className="mb-3 text-base font-semibold text-text">Terminal Profiles</h2>
        <TerminalProfileEditor onProfilesChanged={() => listTerminalProfiles().then(setTerminalProfiles)} />
      </div>
    </div>
  );
}
