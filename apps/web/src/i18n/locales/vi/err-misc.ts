export const errMisc = {
  'err.ACKNOWLEDGEMENT_REQUIRED.title': 'Cần xác nhận trước khi dừng',
  'err.ACKNOWLEDGEMENT_REQUIRED.desc':
    'Process này không do portal quản lý; hãy xác nhận hậu quả trong hộp thoại rồi thử lại.',
  'err.IDENTITY_MISMATCH.title': 'Pid {pid} đã thuộc về một process khác',
  'err.IDENTITY_MISMATCH.desc':
    'Process bạn đã thấy đã thoát và pid được cấp cho process mới, nên portal từ chối dừng để không kết thúc nhầm. Danh sách đã được làm mới.',
  'err.PROTECTED_PROCESS.title': 'Process được bảo vệ',
  'err.PROTECTED_PROCESS.desc':
    'Process được bảo vệ: chính backend của portal, tiến trình cha của nó hoặc tiến trình hệ thống (pid ≤ 2). Portal không bao giờ dừng các process này.',
  'err.PROCESS_NOT_FOUND.title': 'Không tìm thấy process {pid}',
  'err.PROCESS_NOT_FOUND.desc': 'Process đã thoát. Danh sách đã được làm mới.',
  'err.NOTIFICATION_NOT_FOUND.title': 'Thông báo không còn tồn tại',
  'err.NOTIFICATION_NOT_FOUND.desc':
    'Thông báo đã bị dọn hoặc chưa từng được gửi. Làm mới danh sách.',
  'err.INVALID_EVENT_CURSOR.title': 'Danh sách đã thay đổi',
  'err.INVALID_EVENT_CURSOR.desc': 'Trang kế tiếp không còn hợp lệ. Làm mới để tải lại từ đầu.',
  'err.notifications.PROJECT_NOT_FOUND.title': 'Project không tồn tại',
  'err.notifications.PROJECT_NOT_FOUND.desc':
    'Project này đã bị xóa khỏi portal. Chọn project khác.',
  'err.notifications.EXECUTION_NOT_FOUND.title': 'Execution không tồn tại',
  'err.notifications.EXECUTION_NOT_FOUND.desc': 'Execution này đã bị xóa khỏi portal.',
  'err.notifications.generic.title': 'Thao tác thông báo thất bại',
  'err.ACTION_NOT_FOUND.title': 'Không tìm thấy action',
  'err.ACTION_NOT_FOUND.desc':
    'Action không còn tồn tại. Làm mới trang để xem trạng thái mới nhất.',
  'err.EXECUTION_NOT_FOUND.title': 'Không tìm thấy execution',
  'err.EXECUTION_NOT_FOUND.desc': 'Execution không tồn tại hoặc lịch sử của nó đã bị dọn.',
  'err.ACTION_ALREADY_ACTIVE.title': 'Action đang chạy',
  'err.ACTION_ALREADY_ACTIVE.desc':
    'Action này đã có một execution đang chờ hoặc đang chạy. Đợi nó kết thúc hoặc hủy nó trước.',
  'err.RERUN_NOT_ALLOWED.title': 'Chưa thể chạy lại',
  'err.RERUN_NOT_ALLOWED.desc':
    'Chỉ execution đã kết thúc mới chạy lại được (trạng thái hiện tại: {state}).',
} as const;
