// Kept apart from the screens so App can read titles without pulling them into its chunk.
export type OverviewPage = { title: string; description: string };

export function overviewPage(): OverviewPage {
  return {
    title: 'Tổng quan',
    description: 'Execution, process, cổng, workspace, tài nguyên máy và cảnh báo đang cần chú ý.',
  };
}
