// Kept apart from the screens so App can read titles without pulling them into its chunk.
export type RepositoriesPage = { title: string; description: string };

export function repositoriesPage(): RepositoriesPage {
  return {
    title: 'Repositories',
    description:
      'Trạng thái Git của project: diff, stage, commit, nhánh, lịch sử; thao tác hủy diệt luôn cần xác nhận.',
  };
}

/** `?project=<id>` pre-selects that project; anything else is ignored. */
export function projectFromSearch(search: string): string | undefined {
  const value = new URLSearchParams(search).get('project');
  return value && value.length <= 200 ? value : undefined;
}
