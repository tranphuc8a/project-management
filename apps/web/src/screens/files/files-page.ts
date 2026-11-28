// Kept apart from the screens so App can read titles without pulling them into its chunk.
export type FilesPage = { title: string; description: string };

export function filesPage(): FilesPage {
  return {
    title: 'Files',
    description: 'Duyệt, tìm và sửa file văn bản trong project; mở bằng editor ngoài.',
  };
}

/** `?project=<id>` of /files, or undefined. */
export function projectFromSearch(search: string): string | undefined {
  const value = new URLSearchParams(search).get('project');
  return value && value.length > 0 ? value : undefined;
}
