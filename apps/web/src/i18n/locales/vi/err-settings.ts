// Wording of the settings error codes (profiles, editors, backup/restore).
export const errSettings = {
  'err.PROFILE_NAME_CONFLICT.title': 'Tên profile đã tồn tại',
  'err.PROFILE_NAME_CONFLICT.desc': 'Đã có profile cùng tên. Chọn tên khác.',
  'err.PROFILE_NOT_FOUND.title': 'Profile không còn tồn tại',
  'err.PROFILE_NOT_FOUND.desc': 'Profile đã bị xóa ở nơi khác. Danh sách sẽ được làm mới.',
  'err.PROFILE_INVALID.title': 'Thiết lập của profile không hợp lệ',
  'err.PROFILE_INVALID.desc': '{message}',
  'err.EDITOR_NAME_CONFLICT.title': 'Tên editor đã tồn tại',
  'err.EDITOR_NAME_CONFLICT.desc': 'Đã có editor cùng tên. Chọn tên khác.',
  'err.EDITOR_NOT_FOUND.title': 'Editor không còn tồn tại',
  'err.EDITOR_NOT_FOUND.desc': 'Editor đã bị xóa ở nơi khác. Danh sách sẽ được làm mới.',
  'err.EDITOR_INVALID.title': 'Cấu hình editor không hợp lệ',
  'err.EDITOR_INVALID.desc': '{message}',
  'err.backup.SNAPSHOT_INVALID.title': 'Snapshot không dùng được',
  'err.backup.SNAPSHOT_INVALID.desc':
    'Chưa đổi gì. Xem các lỗi bên dưới (chỉ nêu bảng và vị trí, không có giá trị trong tệp).',
  'err.backup.CONFIRMATION_INVALID.title': 'Cần xem trước lại trước khi khôi phục',
  'err.backup.CONFIRMATION_INVALID.desc':
    '{reasonText} Chưa đổi gì; bấm “Xem trước” để lấy mã mới.',
  'err.backup.CONFIRMATION_REQUIRED.title': 'Cần xác nhận',
  'err.backup.CONFIRMATION_REQUIRED.desc':
    'Máy chủ yêu cầu xác nhận rõ ràng cho thao tác này. Chưa đổi gì.',
  'err.backup.ACTIVE_RUNS.title': 'Đang có tiến trình chạy',
  'err.backup.ACTIVE_RUNS.desc':
    '{executions} execution và {workflowRuns} workflow run đang hoạt động. Đã xem trước lại: tick xác nhận execution/workflow run ở bước xem trước rồi khôi phục, hoặc đợi chúng xong. Chưa đổi gì.',
  'err.backup.RESTORE_FAILED.title': 'Khôi phục lỗi giữa chừng',
  'err.backup.RESTORE_FAILED.desc': 'Khôi phục thất bại. Kiểm tra lại cấu hình.',
  'err.backup.BACKUP_WRITE_FAILED.title': 'Không ghi được bản sao lưu',
  'err.backup.BACKUP_WRITE_FAILED.desc':
    'Không ghi được file sao lưu (hoặc bản sao trước khi khôi phục) nên chưa đổi gì. Kiểm tra dung lượng và quyền ghi của thư mục backup.',
  'err.backup.BACKUP_NOT_FOUND.title': 'Không tìm thấy bản sao lưu',
  'err.backup.BACKUP_NOT_FOUND.desc': 'Tệp đã bị xóa hoặc tên không đúng. Làm mới danh sách.',
  'err.backup.PAYLOAD_TOO_LARGE.title': 'Snapshot quá lớn',
  'err.backup.PAYLOAD_TOO_LARGE.desc': 'Vượt giới hạn {limit}. Chưa đổi gì.',
} as const;
