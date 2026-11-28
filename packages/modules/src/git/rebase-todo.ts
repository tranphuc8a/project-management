import { chmod, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { GitRebaseTodoAction, GitRebaseTodoItem } from '@dwp/contracts';

/** A commit of the range `onto..HEAD`, oldest first as `git rev-list --reverse` lists them. */
export interface RangeCommit {
  sha: string;
  subject: string;
  parents: readonly string[];
}

export interface ResolvedTodoItem {
  action: GitRebaseTodoAction;
  /** Full commit id. */
  sha: string;
  message?: string;
}

export const REBASE_WORK_DIRECTORY = 'dwp-rebase';

/**
 * `GIT_SEQUENCE_EDITOR`: replaces git's todo file by the one the portal wrote. A fixed string: the
 * file name comes from the environment (`DWP_REBASE_TODO`), never from text spliced into a shell
 * command. Git runs it as `sh -c '<this> "$@"'` with the todo path as `$1`.
 */
export const SEQUENCE_EDITOR_COMMAND = `sh -c 'cat "$DWP_REBASE_TODO" > "$1"' sh`;

function short(sha: string): string {
  return sha.slice(0, 7);
}

/**
 * Checks a client-supplied todo against the real `onto..HEAD` range and resolves abbreviated ids.
 * Every commit of the range must appear exactly once (dropping is explicit), the first kept entry
 * cannot be `squash`/`fixup`, and messages only belong to `reword` (and optionally `squash`).
 */
export function resolveTodo(
  todo: readonly GitRebaseTodoItem[],
  range: readonly RangeCommit[],
): { items: ResolvedTodoItem[]; problems: string[] } {
  const problems: string[] = [];
  if (range.length === 0) {
    return { items: [], problems: ['There are no commits between onto and HEAD to rebase.'] };
  }
  for (const commit of range) {
    if (commit.parents.length > 1) {
      problems.push(
        `Commit ${short(commit.sha)} "${commit.subject}" is a merge commit; interactive rebase does not support merges.`,
      );
    }
  }
  const items: ResolvedTodoItem[] = [];
  const seen = new Set<string>();
  todo.forEach((entry, position) => {
    const prefix = entry.sha.toLowerCase();
    const matches = range.filter((commit) => commit.sha.startsWith(prefix));
    if (matches.length === 0) {
      problems.push(`Entry ${position + 1}: ${entry.sha} is not in the range onto..HEAD.`);
      return;
    }
    if (matches.length > 1) {
      problems.push(`Entry ${position + 1}: ${entry.sha} is ambiguous; use more characters.`);
      return;
    }
    const commit = matches[0] as RangeCommit;
    if (seen.has(commit.sha)) {
      problems.push(`Entry ${position + 1}: commit ${short(commit.sha)} is listed twice.`);
      return;
    }
    seen.add(commit.sha);
    const message = entry.message?.trim();
    if (entry.action === 'reword' && !message) {
      problems.push(`Entry ${position + 1}: reword ${short(commit.sha)} needs a message.`);
    }
    if (entry.message !== undefined && entry.action !== 'reword' && entry.action !== 'squash') {
      problems.push(
        `Entry ${position + 1}: a message is only allowed for reword and squash, not ${entry.action}.`,
      );
    }
    items.push({
      action: entry.action,
      sha: commit.sha,
      ...(message ? { message: entry.message as string } : {}),
    });
  });
  for (const commit of range) {
    if (!seen.has(commit.sha)) {
      problems.push(
        `Commit ${short(commit.sha)} "${commit.subject}" is missing from the todo; list it as drop to remove it.`,
      );
    }
  }
  const firstKept = items.find((item) => item.action !== 'drop');
  if (firstKept && (firstKept.action === 'squash' || firstKept.action === 'fixup')) {
    problems.push(
      `The first commit that is kept cannot be ${firstKept.action}: there is no earlier commit to merge it into.`,
    );
  }
  if (items.length > 0 && items.every((item) => item.action === 'drop')) {
    problems.push('Every commit is dropped: nothing would be left to rebase.');
  }
  return { items, problems };
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

export interface TodoFiles {
  /** Content of the todo file. */
  todo: string;
  /** Message files to write next to it (`name` is relative to the work directory). */
  messages: Array<{ name: string; content: string }>;
}

/**
 * Builds the text git executes. `reword` becomes `pick` plus an `exec git commit --amend -F <file>`
 * line, so the message never passes through an editor or a shell; a `squash` run with a message gets
 * the same line after its last member. `directory` is where the message files will live.
 */
export function buildTodoFiles(items: readonly ResolvedTodoItem[], directory: string): TodoFiles {
  const lines: string[] = [];
  const messages: TodoFiles['messages'] = [];
  let pending: string | null = null;
  const flush = (): void => {
    if (pending === null) return;
    const name = `message-${messages.length + 1}.txt`;
    messages.push({ name, content: pending.endsWith('\n') ? pending : `${pending}\n` });
    lines.push(`exec git commit --amend -q -F ${shellQuote(join(directory, name))}`);
    pending = null;
  };
  for (const item of items) {
    if (item.action === 'drop') {
      lines.push(`drop ${item.sha}`);
    } else if (item.action === 'squash' || item.action === 'fixup') {
      lines.push(`${item.action} ${item.sha}`);
      if (item.action === 'squash' && item.message !== undefined) pending = item.message;
    } else {
      flush();
      lines.push(`${item.action === 'reword' ? 'pick' : item.action} ${item.sha}`);
      if (item.action === 'reword' && item.message !== undefined) pending = item.message;
    }
  }
  flush();
  return { todo: `${lines.join('\n')}\n`, messages };
}

/** Writes the todo and message files (owner-only) into a fresh `directory`; returns the todo path. */
export async function writeTodoFiles(directory: string, files: TodoFiles): Promise<string> {
  await rm(directory, { recursive: true, force: true });
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const todoPath = join(directory, 'todo');
  await writeFile(todoPath, files.todo, { mode: 0o600 });
  for (const message of files.messages) {
    await writeFile(join(directory, message.name), message.content, { mode: 0o600 });
  }
  await chmod(directory, 0o700);
  return todoPath;
}

export async function removeWorkDirectory(directory: string): Promise<void> {
  await rm(directory, { recursive: true, force: true });
}

/** Human-readable plan: what happens to each commit, for the describe step. */
export function describeTodo(
  items: readonly ResolvedTodoItem[],
  range: readonly RangeCommit[],
): { consequences: string[]; summary: string } {
  const subject = new Map(range.map((commit) => [commit.sha, commit.subject]));
  const label = (sha: string) => `${short(sha)} ${subject.get(sha) ?? ''}`.trim();
  const dropped = items.filter((item) => item.action === 'drop');
  const reworded = items.filter((item) => item.action === 'reword');
  const edited = items.filter((item) => item.action === 'edit');
  const consequences: string[] = [];

  if (dropped.length > 0) {
    consequences.push(
      `${dropped.length} commit(s) will be dropped and disappear from the branch (recoverable only through the reflog):`,
      ...dropped.map((item) => `  - ${label(item.sha)}`),
    );
  }
  // Fold squash/fixup runs into the kept commit before them.
  let target: ResolvedTodoItem | null = null;
  const groups = new Map<string, ResolvedTodoItem[]>();
  for (const item of items) {
    if (item.action === 'drop') continue;
    if (item.action === 'squash' || item.action === 'fixup') {
      if (target) groups.set(target.sha, [...(groups.get(target.sha) ?? []), item]);
    } else {
      target = item;
    }
  }
  for (const [sha, members] of groups) {
    consequences.push(
      `${members.length} commit(s) will be combined into ${label(sha)}:`,
      ...members.map(
        (member) =>
          `  - ${member.action} ${label(member.sha)}${member.action === 'fixup' ? ' (its message is discarded)' : ''}`,
      ),
    );
  }
  for (const item of reworded) {
    consequences.push(
      `Reword ${label(item.sha)} -> "${(item.message ?? '').trim().split('\n')[0] ?? ''}"`,
    );
  }
  for (const item of edited) {
    consequences.push(`The rebase will stop after ${label(item.sha)} so you can edit it.`);
  }
  const kept = items.filter((item) => item.action !== 'drop').map((item) => item.sha);
  const original = range.map((commit) => commit.sha).filter((sha) => kept.includes(sha));
  if (kept.some((sha, index) => sha !== original[index])) {
    consequences.push('The order of the commits changes.');
  }
  consequences.push(
    `${items.length - dropped.length} commit(s) are replayed and get new ids; the branch moves to the rewritten head.`,
  );
  const summary = `Interactive rebase of ${range.length} commit(s): ${dropped.length} drop, ${groups.size === 0 ? 0 : [...groups.values()].reduce((n, m) => n + m.length, 0)} squash/fixup, ${reworded.length} reword, ${edited.length} edit.`;
  return { consequences, summary };
}
