/** Path of an execution's detail page (shared by lists, panels and workflow screens). */
export function executionPath(id: string): string {
  return `/executions/${encodeURIComponent(id)}`;
}
