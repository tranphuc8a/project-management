// Kept apart from the screens so App can read titles without pulling them into its chunk.
export type PortsPage = { title: string; description: string };

export function portsPage(): PortsPage {
  return {
    title: 'Ports',
    description: 'Cổng TCP đang lắng nghe, kiểm tra cổng trống và gán cổng cho project/action.',
  };
}
