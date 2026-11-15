import { useEffect, useState } from "react";
import { getBranches, gitAction, type Branch } from "../../api/git";
import { Badge } from "../../design-system/badge";
import { Button } from "../../design-system/button";
import { Input } from "../../design-system/input";
import { useRepository } from "./repository-context";

/** Local and remote branches: create, switch, merge, rebase, delete (spec.md US5, US6). */
export function BranchesPanel() {
  const { projectId, status, version, act, busy } = useRepository();
  const [branches, setBranches] = useState<{ local: Branch[]; remote: Branch[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [switchTo, setSwitchTo] = useState(true);

  useEffect(() => {
    getBranches(projectId).then(setBranches, (e: Error) => setError(e.message));
  }, [projectId, version]);

  const post = (path: string, body: Record<string, unknown>) => (confirm: boolean) => gitAction(projectId, "POST", path, { ...body, confirm });
  const current = status.branch ?? "HEAD";

  async function create() {
    await act(`Create branch ${name}`, post("/branches", { name, checkout: switchTo }));
    setName("");
  }

  if (error) return <p className="text-sm text-status-danger">Could not read branches: {error}</p>;
  if (!branches) return <p className="text-sm text-text-muted">Loading branches…</p>;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto">
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="new-branch-name" aria-label="New branch name" className="h-8 w-64 font-mono" />
        <label className="flex items-center gap-1.5 text-sm text-text-muted">
          <input type="checkbox" checked={switchTo} onChange={(e) => setSwitchTo(e.target.checked)} />
          Switch to it
        </label>
        <Button size="sm" type="submit" disabled={busy || !name.trim()}>
          Create branch
        </Button>
        <span className="text-xs text-text-faint">from {current}</span>
      </form>

      <section aria-label="Local branches">
        <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-text-faint">Local ({branches.local.length})</h3>
        <ul className="flex flex-col divide-y divide-canvas-border rounded-md border border-canvas-border">
          {branches.local.map((branch) => (
            <li key={branch.name} className="flex items-center gap-2 px-3 py-1.5 text-sm">
              <span className="font-mono text-text">{branch.name}</span>
              {branch.current && <Badge tone="info">current</Badge>}
              {branch.upstream && (
                <span className="text-xs text-text-faint">
                  ⇄ {branch.upstream}
                  {branch.ahead > 0 && ` ↑${branch.ahead}`}
                  {branch.behind > 0 && ` ↓${branch.behind}`}
                </span>
              )}
              <div className="ml-auto flex gap-1">
                {!branch.current && (
                  <>
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(`Switch to ${branch.name}`, post("/checkout", { branch: branch.name }))}>
                      Switch
                    </Button>
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(`Merge ${branch.name} into ${current}`, post("/merge", { branch: branch.name }))}>
                      Merge into {current}
                    </Button>
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(`Rebase ${current} onto ${branch.name}`, post("/rebase", { onto: branch.name }))}>
                      Rebase {current} onto it
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() =>
                        act(
                          `Delete branch ${branch.name}`,
                          (confirm) => gitAction(projectId, "DELETE", `/branches/${encodeURIComponent(branch.name)}${confirm ? "?confirm=true" : ""}`),
                          {
                            explanation: "This deletes the branch below. Any commits listed exist on no other branch and would be lost:",
                            confirmLabel: "Delete branch",
                          },
                        )
                      }
                    >
                      Delete
                    </Button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      </section>

      {branches.remote.length > 0 && (
        <section aria-label="Remote branches">
          <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-text-faint">Remote ({branches.remote.length})</h3>
          <ul className="flex flex-col divide-y divide-canvas-border rounded-md border border-canvas-border">
            {branches.remote.map((branch) => (
              <li key={branch.name} className="flex items-center gap-2 px-3 py-1.5 text-sm">
                <span className="font-mono text-text-muted">{branch.name}</span>
                <div className="ml-auto flex gap-1">
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(`Check out ${branch.name}`, post("/checkout", { branch: branch.name }))}>
                    Check out
                  </Button>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(`Merge ${branch.name} into ${current}`, post("/merge", { branch: branch.name }))}>
                    Merge into {current}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
