import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../design-system/dialog";
import { Button } from "../../design-system/button";
import { Input } from "../../design-system/input";
import { createProject, detectProject, type DetectResponse, type DetectionCandidate } from "../../api/projects";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported: () => void;
  /** Pre-filled folder, e.g. one that was just cloned. */
  initialPath?: string;
}

type Step = "path" | "candidates" | "review";

export function ImportProjectDialog({ open, onOpenChange, onImported, initialPath }: Props) {
  const [step, setStep] = useState<Step>("path");
  const [directoryPath, setDirectoryPath] = useState("");

  useEffect(() => {
    if (open && initialPath) setDirectoryPath(initialPath);
  }, [open, initialPath]);
  const [detectError, setDetectError] = useState<string | null>(null);
  const [detectResult, setDetectResult] = useState<DetectResponse | null>(null);
  const [selected, setSelected] = useState<DetectionCandidate | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  function reset() {
    setStep("path");
    setDirectoryPath("");
    setDetectError(null);
    setDetectResult(null);
    setSelected(null);
    setName("");
    setCreateError(null);
  }

  async function runDetect() {
    setDetectError(null);
    setBusy(true);
    try {
      const result = await detectProject(directoryPath);
      setDetectResult(result);
      const suggestedName = directoryPath.split(/[\\/]/).filter(Boolean).pop() ?? "imported-project";
      setName(suggestedName);
      if (result.candidates.length <= 1) {
        setSelected(result.candidates[0] ?? null);
        setStep("review");
      } else {
        setStep("candidates");
      }
    } catch (err) {
      setDetectError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function confirmImport() {
    setCreateError(null);
    setBusy(true);
    try {
      await createProject({
        name,
        repositoryPath: directoryPath,
        workingDirectory: directoryPath,
        projectType: selected?.projectType ?? "unknown",
        language: selected?.language ?? null,
        framework: selected?.framework ?? null,
        defaultBranch: detectResult?.git?.defaultBranch ?? null,
        gitRemoteUrl: detectResult?.git?.gitRemoteUrl ?? null,
      });
      onImported();
      onOpenChange(false);
      reset();
    } catch (err) {
      setCreateError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) reset();
      }}
    >
      <DialogContent>
        <DialogTitle>Import a project</DialogTitle>
        <DialogDescription>
          This app runs as a browser page talking to a local backend, so it can't open a native
          folder picker — paste the project's absolute directory path instead.
        </DialogDescription>

        {step === "path" && (
          <div className="mt-4 flex flex-col gap-3">
            <Input
              autoFocus
              placeholder="C:\\dev\\my-project"
              value={directoryPath}
              onChange={(e) => setDirectoryPath(e.target.value)}
              aria-label="Directory path"
            />
            {detectError && <p className="text-sm text-status-danger">{detectError}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button size="sm" disabled={!directoryPath || busy} onClick={runDetect}>
                {busy ? "Detecting…" : "Detect"}
              </Button>
            </div>
          </div>
        )}

        {step === "candidates" && detectResult && (
          <div className="mt-4 flex flex-col gap-3">
            <p className="text-sm text-text-muted">
              Multiple ecosystems were detected. Choose the one that describes this project:
            </p>
            {detectResult.candidates.map((candidate) => (
              <button
                key={candidate.ecosystem}
                type="button"
                onClick={() => {
                  setSelected(candidate);
                  setStep("review");
                }}
                className="rounded-md border border-canvas-border bg-canvas-subtle p-2 text-left text-sm hover:border-accent"
              >
                <span className="font-medium text-text">{candidate.projectType}</span>{" "}
                <span className="text-text-muted">
                  {candidate.language ?? "—"} {candidate.framework ? `· ${candidate.framework}` : ""}
                </span>
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setSelected(null);
                setStep("review");
              }}
              className="rounded-md border border-canvas-border bg-canvas-subtle p-2 text-left text-sm text-text-muted hover:border-accent"
            >
              None of these — import as Unknown
            </button>
          </div>
        )}

        {step === "review" && (
          <div className="mt-4 flex flex-col gap-3">
            <label className="text-sm text-text-muted">
              Project name
              <Input value={name} onChange={(e) => setName(e.target.value)} className="mt-1 w-full" />
            </label>
            <div className="rounded-md border border-canvas-border bg-canvas-subtle p-2 text-sm text-text-muted">
              <p>Type: {selected?.projectType ?? "unknown"}</p>
              <p>Language: {selected?.language ?? "—"}</p>
              <p>Framework: {selected?.framework ?? "—"}</p>
              <p>Branch: {detectResult?.git?.defaultBranch ?? "—"}</p>
              <p>Remote: {detectResult?.git?.gitRemoteUrl ?? "—"}</p>
            </div>
            {createError && <p className="text-sm text-status-danger">{createError}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button size="sm" disabled={!name || busy} onClick={confirmImport}>
                {busy ? "Importing…" : "Import"}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
