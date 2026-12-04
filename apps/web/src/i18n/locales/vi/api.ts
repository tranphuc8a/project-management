export const apiText = {
  'api.sessionFailed': 'Không thể tạo phiên làm việc cục bộ.',
  'api.requestFailed': 'Yêu cầu thất bại (HTTP {status}).',
  'api.conn.connecting': 'Đang kết nối',
  'api.conn.live': 'Đang chạy',
  'api.conn.reconnecting': 'Đang nối lại',
  'api.conn.exited': 'Đã thoát',
  'api.conn.closed': 'Đã đóng',
  'api.conn.lost': 'Không khôi phục được',
  'api.sock.rateLimited':
    'Gửi phím quá nhanh, một phần đã bị bỏ qua. Hãy dán ít hơn hoặc chờ một chút.',
  'api.sock.notRunning': 'Phiên đã kết thúc nên không nhận thêm phím hay thay đổi kích thước.',
  'api.sock.notFound': 'Phiên này không còn trên máy chủ.',
  'api.sock.notSubscribed': 'Chưa gắn vào phiên, thao tác chưa được gửi. Đang nối lại.',
  'api.sock.invalid': 'Máy chủ từ chối dữ liệu vừa gửi.',
  'api.sock.tooMany': 'Đang xem quá nhiều terminal cùng lúc (tối đa 32 mỗi kết nối).',
  'api.sock.other': 'Máy chủ báo lỗi terminal.',
  'api.input.overflow': 'Đoạn dán quá lớn nên không được gửi.',
  'api.input.lost':
    'Mất kết nối khi đang gửi: phần phím chưa gửi đã bị bỏ để không chạy lại sau này.',
  'api.input.connecting': 'Đang kết nối nên phím chưa được gửi.',
  'api.input.ended': 'Phiên đã kết thúc nên không nhận phím.',
} as const;
