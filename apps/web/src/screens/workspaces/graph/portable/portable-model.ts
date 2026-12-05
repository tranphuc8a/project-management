import type {
  WorkspaceExportFile,
  WorkspaceImportIssueDto,
  WorkspaceImportReportDto,
  WorkspaceImportResolution,
  WorkspaceImportWarningDto,
} from '@dwp/contracts';
import { translateDynamic } from '../../../../i18n';

// Helpers of the export/import UI: the file name, the download, reading a chosen file and the
// sentences for what the server reports about it.

/** Largest import file read (the server accepts far less than this in practice). */
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

/** "My Stack" -> "my-stack.dwp-workspace.json". */
export function exportFileName(workspaceName: string): string {
  const slug = workspaceName
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\u0111/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${slug || 'workspace'}.dwp-workspace.json`;
}

/** Saves `data` as a JSON file through the browser's download. */
export function downloadJson(fileName: string, data: unknown): void {
  const blob = new Blob([`${JSON.stringify(data, null, 2)}\n`], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The parsed JSON of a chosen file, or null when it is too large or not JSON. */
export async function readJsonFile(file: File): Promise<unknown | null> {
  if (file.size > MAX_IMPORT_BYTES) return null;
  try {
    const text = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(file);
    });
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export const SKIP = '__skip__';

/** What the project picker of a node shows: its resolution, or nothing yet. */
export function pickerValue(
  resolutions: Readonly<Record<string, WorkspaceImportResolution>>,
  key: string,
): string | undefined {
  const resolution = resolutions[key];
  if (!resolution) return undefined;
  return 'skip' in resolution ? SKIP : resolution.projectId;
}

export function withResolution(
  resolutions: Readonly<Record<string, WorkspaceImportResolution>>,
  key: string,
  value: string | undefined,
): Record<string, WorkspaceImportResolution> {
  const next = { ...resolutions };
  if (value === undefined) delete next[key];
  else next[key] = value === SKIP ? { skip: true } : { projectId: value };
  return next;
}

/** Name of a node of the file in a sentence: its label, else its project, else its key. */
export function memberNameIn(report: WorkspaceImportReportDto): (key: string) => string {
  const names = new Map(
    report.members.map((member) => [member.key, member.label ?? member.project.name]),
  );
  return (key) => names.get(key) ?? key;
}

export function importIssueText(
  issue: WorkspaceImportIssueDto,
  nameOf: (key: string) => string,
): string {
  return translateDynamic(`wsdag.portable.issue.${issue.code}`, {
    member: issue.key ? nameOf(issue.key) : '',
    dependency: issue.dependsOnKey ? nameOf(issue.dependsOnKey) : '',
    cycle: (issue.cycle ?? []).map(nameOf).join(' → '),
    name: issue.name ?? '',
    version: issue.version ?? '',
  });
}

export function importWarningText(
  warning: WorkspaceImportWarningDto,
  nameOf: (key: string) => string,
  actionOf: (key: string) => string,
): string {
  return translateDynamic(`wsdag.portable.warning.${warning.code}`, {
    member: nameOf(warning.key),
    action: actionOf(warning.key),
    n: warning.params?.n ?? 0,
  });
}

export type ImportFile = WorkspaceExportFile;
