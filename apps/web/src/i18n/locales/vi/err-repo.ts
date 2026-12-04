export const errRepo = {
  'err.repo.AUTH_FAILED.title': 'Remote từ chối xác thực',
  'err.repo.AUTH_FAILED.desc': 'Máy chủ git từ chối thông tin xác thực mà máy này đang có.',
  'err.repo.AUTH_FAILED.hint':
    'Xác thực dùng ssh key hoặc credential helper của máy chạy portal; portal không lưu và không hỏi mật khẩu.',
  'err.repo.REMOTE_UNREACHABLE.title': 'Không kết nối được remote',
  'err.repo.REMOTE_UNREACHABLE.desc':
    'Không phân giải được máy chủ, không kết nối được, remote không tồn tại hoặc lỗi TLS.',
  'err.repo.REMOTE_UNREACHABLE.hint': 'Kiểm tra URL và kết nối mạng, rồi thử lại.',
  'err.repo.TIMEOUT.title': 'Quá thời gian chờ',
  'err.repo.TIMEOUT.desc': 'Máy chủ không phản hồi kịp nên thao tác đã bị dừng.',
  'err.repo.TIMEOUT.hint': 'Kiểm tra mạng/remote rồi thử lại (clone lớn có thể dùng depth nhỏ).',
  'err.repo.INVALID_URL.title': 'URL không hợp lệ hoặc không an toàn',
  'err.repo.INVALID_URL.desc':
    'Chỉ nhận https://, ssh://, user@host:đường-dẫn, file:// hoặc đường dẫn cục bộ tuyệt đối.',
  'err.repo.INVALID_URL.hint':
    'Bỏ mật khẩu/token khỏi URL: portal không lưu thông tin xác thực. Xác thực dùng ssh key hoặc credential helper của máy chạy portal; portal không lưu và không hỏi mật khẩu.',
  'err.repo.TARGET_EXISTS.title': 'Thư mục đích đã tồn tại',
  'err.repo.TARGET_EXISTS.desc':
    'Thư mục đích không rỗng, là một file hoặc đã được đăng ký làm repository.',
  'err.repo.TARGET_EXISTS.hint': 'Đổi tên thư mục đích hoặc chọn thư mục cha khác.',
  'err.repo.ALREADY_A_REPOSITORY.title': 'Thư mục đã là repository Git',
  'err.repo.ALREADY_A_REPOSITORY.desc': 'Không ghi đè một repository có sẵn; git init bị bỏ qua.',
  'err.repo.REPO_PATH_CONFLICT.title': 'Thư mục này đã được đăng ký',
  'err.repo.REPO_PATH_CONFLICT.desc':
    'Mỗi thư mục chỉ xuất hiện một lần trong danh sách repository.',
  'err.repo.REPO_PATH_CONFLICT.hint': 'Tìm repository đó trong danh sách.',
  'err.repo.REPO_PATH_NOT_ALLOWED.title': 'Đường dẫn không được phép',
  'err.repo.REPO_PATH_NOT_ALLOWED.desc':
    'Thư mục gốc, thư mục hệ thống, thư mục home, kho khóa (~/.ssh, ~/.aws…) và thư mục dữ liệu của portal không thể đăng ký.',
  'err.repo.REPO_PATH_NOT_ALLOWED.hint': 'Chọn một thư mục dự án cụ thể.',
  'err.repo.REPO_PATH_INVALID.title': 'Đường dẫn không hợp lệ',
  'err.repo.REPO_PATH_INVALID.desc': 'Thư mục không tồn tại hoặc không phải thư mục.',
  'err.repo.REPO_PATH_INVALID.hint': 'Kiểm tra đường dẫn tuyệt đối (phân biệt hoa/thường).',
  'err.repo.REPO_NOT_FOUND.title': 'Không tìm thấy repository',
  'err.repo.REPO_NOT_FOUND.desc': 'Repository này đã bị xóa khỏi danh sách hoặc không tồn tại.',
  'err.repo.REPO_NOT_FOUND.hint': 'Quay lại danh sách repository.',
  'err.repo.CLONE_JOB_NOT_FOUND.title': 'Không còn thông tin tiến độ clone',
  'err.repo.CLONE_JOB_NOT_FOUND.desc':
    'Job clone không còn trong bộ nhớ của máy chủ (có thể đã khởi động lại).',
  'err.repo.CLONE_JOB_NOT_FOUND.hint':
    'Kiểm tra danh sách repository: nếu clone đã xong, repository vẫn nằm ở đó.',
  'err.repo.CANCELLED.title': 'Đã hủy clone',
  'err.repo.CANCELLED.desc': 'Thư mục đã tạo dở được dọn dẹp.',
  'err.repo.GIT_UNAVAILABLE.title': 'Không chạy được git',
  'err.repo.GIT_UNAVAILABLE.desc': 'Máy chủ không tìm thấy hoặc không chạy được lệnh git.',
  'err.repo.GIT_UNAVAILABLE.hint': 'Kiểm tra git đã được cài đặt.',
} as const;
