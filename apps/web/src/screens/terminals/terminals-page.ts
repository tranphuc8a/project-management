// Kept apart from the screens so App can read the title without pulling them into its chunk.
export type TerminalsPage = { title: string; description: string };

export function terminalsPage(): TerminalsPage {
  return {
    title: 'Terminals',
    description:
      'Terminal tương tác (shell thật) trong thư mục project: nhiều tab, chia màn hình, tìm và tải output.',
  };
}
