// Kept apart from the screens so App can read titles without pulling them into its chunk.
export type NotificationsPage = { title: string; description: string };

export function notificationsPage(): NotificationsPage {
  return {
    title: 'Thông báo',
    description: 'Cảnh báo của portal: lọc, đánh dấu đã đọc và chọn cách nhận thông báo.',
  };
}
