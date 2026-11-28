// Kept apart from the screens so App can read titles without pulling them into its chunk.
export type EnvironmentsPage = { title: string; description: string };

export function environmentsPage(): EnvironmentsPage {
  return {
    title: 'Environments',
    description:
      'Profile biến môi trường, kế thừa, secret được che và giải biến theo action trước khi chạy.',
  };
}
