import { useEffect, useState } from "react";
import { ACTION_CATEGORIES, type Action, type ActionCategory, type ActionInput } from "../../api/actions";
import { listProfiles, type EnvironmentProfile } from "../../api/environments";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../design-system/dialog";
import { Button } from "../../design-system/button";
import { Input } from "../../design-system/input";

interface Props {
  open: boolean;
  projectId: number;
  /** The action being edited, or null to create a new one. */
  action: Action | null;
  /** Other actions in the project, offered as pre/post steps. */
  siblings: Action[];
  onOpenChange: (open: boolean) => void;
  onSubmit: (input: ActionInput) => Promise<void>;
}

const EMPTY: ActionInput = {
  name: "",
  description: null,
  category: "build",
  command: "",
  arguments: [],
  workingDirectory: null,
  environmentProfileId: null,
  envOverrides: {},
  timeoutMs: null,
  allowConcurrent: true,
  preActionIds: [],
  postActionIds: [],
  successExitCodes: [0],
  retryCount: 0,
  retryDelayMs: 0,
  requiresConfirmation: false,
  expectedPorts: [],
};

// Arguments are one per line, never a single shell string (FR-024): an argument
// containing spaces stays one argument.
function argumentsToText(args: string[]): string {
  return args.join("\n");
}
function textToArguments(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.replace(/\r$/, ""))
    .filter((line) => line.length > 0);
}

function overridesToText(overrides: Record<string, string>): string {
  return Object.entries(overrides)
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
}
function textToOverrides(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    result[line.slice(0, eq).trim()] = line.slice(eq + 1).replace(/\r$/, "");
  }
  return result;
}

export function ActionForm({ open, projectId, action, siblings, onOpenChange, onSubmit }: Props) {
  const [draft, setDraft] = useState<ActionInput>(EMPTY);
  const [argumentsText, setArgumentsText] = useState("");
  const [overridesText, setOverridesText] = useState("");
  const [timeoutSeconds, setTimeoutSeconds] = useState("");
  const [exitCodesText, setExitCodesText] = useState("0");
  const [portsText, setPortsText] = useState("");
  const [profiles, setProfiles] = useState<EnvironmentProfile[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const source = action ?? EMPTY;
    setDraft(source);
    setArgumentsText(argumentsToText(source.arguments));
    setOverridesText(overridesToText(source.envOverrides));
    setTimeoutSeconds(source.timeoutMs ? String(source.timeoutMs / 1000) : "");
    setExitCodesText(source.successExitCodes.join(", "));
    setPortsText((source.expectedPorts ?? []).join(", "));
    setError(null);
    listProfiles(projectId)
      .then(setProfiles)
      .catch(() => setProfiles([]));
  }, [open, action, projectId]);

  const steps = siblings.filter((s) => s.id !== action?.id);

  function set<K extends keyof ActionInput>(key: K, value: ActionInput[K]) {
    setDraft((d) => ({ ...d, [key]: value }));
  }

  function toggleStep(key: "preActionIds" | "postActionIds", id: number) {
    setDraft((d) => ({
      ...d,
      [key]: d[key].includes(id) ? d[key].filter((x) => x !== id) : [...d[key], id],
    }));
  }

  async function submit() {
    const exitCodes = exitCodesText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map(Number);
    if (exitCodes.length === 0 || exitCodes.some((n) => !Number.isInteger(n))) {
      setError("Success exit codes must be a comma-separated list of integers");
      return;
    }
    const seconds = timeoutSeconds.trim() ? Number(timeoutSeconds) : null;
    if (seconds !== null && !(seconds > 0)) {
      setError("Timeout must be a positive number of seconds, or empty for none");
      return;
    }
    const ports = portsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map(Number);
    if (ports.some((p) => !Number.isInteger(p) || p < 1 || p > 65_535) || new Set(ports).size !== ports.length) {
      setError("Expected ports must be distinct port numbers (1–65535), separated by commas");
      return;
    }

    setBusy(true);
    setError(null);
    try {
      await onSubmit({
        ...draft,
        arguments: textToArguments(argumentsText),
        envOverrides: textToOverrides(overridesText),
        timeoutMs: seconds === null ? null : Math.round(seconds * 1000),
        successExitCodes: exitCodes,
        expectedPorts: ports,
      });
      onOpenChange(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const field = "mt-1 w-full";
  const select = "mt-1 h-8 w-full rounded-md border border-canvas-border bg-canvas-subtle px-2 text-sm text-text";
  const textarea =
    "mt-1 w-full rounded-md border border-canvas-border bg-canvas-subtle p-2 font-mono text-xs text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogTitle>{action ? `Edit "${action.name}"` : "New action"}</DialogTitle>
        <DialogDescription>
          The command runs directly with these arguments — never through a shell string — so an
          argument containing spaces stays a single argument.
        </DialogDescription>

        <div className="mt-4 grid grid-cols-2 gap-3 text-sm text-text-muted">
          <label>
            Name
            <Input value={draft.name} onChange={(e) => set("name", e.target.value)} className={field} />
          </label>
          <label>
            Category
            <select
              value={draft.category}
              onChange={(e) => set("category", e.target.value as ActionCategory)}
              className={select}
            >
              {ACTION_CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <label className="col-span-2">
            Description
            <Input
              value={draft.description ?? ""}
              onChange={(e) => set("description", e.target.value || null)}
              className={field}
            />
          </label>
          <label>
            Command
            <Input
              value={draft.command}
              onChange={(e) => set("command", e.target.value)}
              placeholder="npm"
              className={`${field} font-mono`}
            />
          </label>
          <label>
            Working directory
            <Input
              value={draft.workingDirectory ?? ""}
              onChange={(e) => set("workingDirectory", e.target.value || null)}
              placeholder="Defaults to the project's"
              className={field}
            />
          </label>
          <label className="col-span-2">
            Arguments (one per line)
            <textarea
              value={argumentsText}
              onChange={(e) => setArgumentsText(e.target.value)}
              rows={3}
              placeholder={"run\nbuild"}
              className={textarea}
            />
          </label>
          <label>
            Environment profile
            <select
              value={draft.environmentProfileId ?? ""}
              onChange={(e) => set("environmentProfileId", e.target.value ? Number(e.target.value) : null)}
              className={select}
            >
              <option value="">Project's active profile</option>
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Timeout (seconds)
            <Input
              type="number"
              min={1}
              value={timeoutSeconds}
              onChange={(e) => setTimeoutSeconds(e.target.value)}
              placeholder="No timeout"
              className={field}
            />
          </label>
          <label className="col-span-2">
            Environment overrides (KEY=value per line)
            <textarea
              value={overridesText}
              onChange={(e) => setOverridesText(e.target.value)}
              rows={2}
              className={textarea}
            />
          </label>
          <label>
            Success exit codes
            <Input value={exitCodesText} onChange={(e) => setExitCodesText(e.target.value)} className={field} />
          </label>
          <label>
            Expected ports
            <Input
              value={portsText}
              onChange={(e) => setPortsText(e.target.value)}
              placeholder="e.g. 3000, 5173"
              title="Checked before the action starts; if one is taken you are warned and offered free ports"
              className={`${field} font-mono`}
            />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label>
              Retries
              <Input
                type="number"
                min={0}
                value={draft.retryCount}
                onChange={(e) => set("retryCount", Math.max(0, Number(e.target.value) || 0))}
                className={field}
              />
            </label>
            <label>
              Retry delay (ms)
              <Input
                type="number"
                min={0}
                value={draft.retryDelayMs}
                onChange={(e) => set("retryDelayMs", Math.max(0, Number(e.target.value) || 0))}
                className={field}
              />
            </label>
          </div>

          {steps.length > 0 && (
            <>
              <StepPicker
                label="Run before (pre-actions)"
                steps={steps}
                selected={draft.preActionIds}
                onToggle={(id) => toggleStep("preActionIds", id)}
              />
              <StepPicker
                label="Run after (post-actions)"
                steps={steps}
                selected={draft.postActionIds}
                onToggle={(id) => toggleStep("postActionIds", id)}
              />
            </>
          )}

          <label className="col-span-2 flex items-center gap-2">
            <input
              type="checkbox"
              checked={!draft.allowConcurrent}
              onChange={(e) => set("allowConcurrent", !e.target.checked)}
            />
            Run exclusively — wait until nothing else is running, and block others while running
          </label>
          <label className="col-span-2 flex items-center gap-2">
            <input
              type="checkbox"
              checked={draft.requiresConfirmation}
              onChange={(e) => set("requiresConfirmation", e.target.checked)}
            />
            Ask for confirmation before running
          </label>
        </div>

        {error && <p className="mt-3 text-sm text-status-danger">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button size="sm" disabled={busy || !draft.name.trim() || !draft.command.trim()} onClick={submit}>
            {busy ? "Saving…" : action ? "Save" : "Create"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function StepPicker({
  label,
  steps,
  selected,
  onToggle,
}: {
  label: string;
  steps: Action[];
  selected: number[];
  onToggle: (id: number) => void;
}) {
  return (
    <fieldset>
      <legend>{label}</legend>
      <div className="mt-1 flex flex-col gap-1">
        {steps.map((step) => (
          <label key={step.id} className="flex items-center gap-2 text-text">
            <input type="checkbox" checked={selected.includes(step.id)} onChange={() => onToggle(step.id)} />
            {step.name}
            {selected.includes(step.id) && (
              <span className="text-xs text-text-faint">#{selected.indexOf(step.id) + 1}</span>
            )}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
