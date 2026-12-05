/** Processes and Ports: ownership labels (glossary: translated, see docs/design/12-glossary.md). */
export const monitoring = {
  'process.status.managed': 'Do portal quản lý',
  'process.status.orphan': 'Mất theo dõi',
  'process.status.lost': 'Đã mất',
  'process.status.unmanaged': 'Ngoài portal',
  'process.status.managed.description': 'Do portal khởi chạy và đang được portal điều khiển.',
  'process.status.orphan.description':
    'Do portal khởi chạy, còn sống nhưng không còn execution nào của portal điều khiển nó.',
  'process.status.lost.description':
    'Portal từng ghi nhận process này đang chạy nhưng nó đã thoát hoặc pid đã bị tái sử dụng.',
  'process.status.unmanaged.description':
    'Không do portal quản lý. Dừng nó có thể làm mất dữ liệu của chương trình khác.',
  'port.owner.managed': 'Do portal quản lý',
  'port.owner.unmanaged': 'Ngoài portal',
  'port.owner.unknown': 'Không rõ quyền',
  'port.owner.managed.description': 'Do portal khởi chạy và đang quản lý.',
  'port.owner.unmanaged.description': 'Không do portal quản lý.',
  'port.owner.unknown.description': 'Backend không đủ quyền đọc chủ của cổng này.',
} as const;
