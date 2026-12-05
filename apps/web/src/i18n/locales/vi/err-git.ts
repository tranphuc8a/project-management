export const errGit = {
  'err.git.NOT_A_REPOSITORY.title': 'Thư mục này chưa phải repository Git',
  'err.git.NOT_A_REPOSITORY.desc':
    'Thư mục không phải gốc của một working tree Git (hoặc không còn tồn tại). Khởi tạo git (git init) cho thư mục hoặc làm mới trạng thái repository.',
  'err.git.GIT_UNAVAILABLE.title': 'Không chạy được git',
  'err.git.GIT_UNAVAILABLE.desc':
    'Máy chủ không tìm thấy hoặc không chạy được lệnh git. Kiểm tra git đã được cài đặt.',
  'err.git.DIRTY_WORKING_TREE.title': 'Working tree có thay đổi chưa commit',
  'err.git.DIRTY_WORKING_TREE.desc':
    'Thao tác bị từ chối để không mất thay đổi. Commit hoặc bỏ các file dưới đây trước, hoặc dùng thao tác force có xác nhận.',
  'err.git.NOTHING_TO_COMMIT.title': 'Không có gì để commit',
  'err.git.NOTHING_TO_COMMIT.desc': 'Chưa có thay đổi nào được stage.',
  'err.git.PATH_NOT_ALLOWED.title': 'Đường dẫn không được phép',
  'err.git.PATH_NOT_ALLOWED.desc':
    'File nằm ngoài repository, trong .git hoặc đi qua symlink thoát khỏi repository.',
  'err.git.REF_NOT_FOUND.title': 'Không tìm thấy nhánh hoặc commit',
  'err.git.REF_NOT_FOUND.desc':
    'Nhánh, tag hoặc commit này không tồn tại. Làm mới danh sách nhánh.',
  'err.git.REMOTE_NOT_FOUND.title': 'Không tìm thấy remote',
  'err.git.REMOTE_NOT_FOUND.desc': 'Remote này không tồn tại trong repository.',
  'err.git.OPERATION_FAILED.title': 'Git báo lỗi',
  'err.git.OPERATION_FAILED.desc':
    'Git đã chạy nhưng thao tác thất bại (ví dụ non-fast-forward hoặc xung đột). Repository không bị thay đổi thêm.',
  'err.git.TIMEOUT.title': 'Git quá thời gian',
  'err.git.TIMEOUT.desc': 'Thao tác chạy quá lâu và đã bị dừng. Kiểm tra mạng/remote rồi thử lại.',
  'err.git.AUTH_FAILED.title': 'Remote từ chối xác thực',
  'err.git.AUTH_FAILED.desc':
    'Xác thực dùng ssh key hoặc credential helper của máy chạy portal; portal không lưu và không hỏi mật khẩu. Chưa có gì bị thay đổi.',
  'err.git.REMOTE_UNREACHABLE.title': 'Không kết nối được remote',
  'err.git.REMOTE_UNREACHABLE.desc':
    'Không phân giải được máy chủ, không kết nối được, remote không tồn tại hoặc lỗi TLS. Kiểm tra URL của remote và mạng rồi thử lại.',
  'err.git.INVALID_URL.title': 'URL không hợp lệ hoặc không an toàn',
  'err.git.INVALID_URL.desc':
    'Chỉ nhận https://, ssh://, user@host:đường-dẫn, file:// hoặc đường dẫn cục bộ tuyệt đối. URL không được chứa mật khẩu/token (portal không lưu thông tin xác thực).',
  'err.git.REMOTE_REQUIRED.title': 'Cần chọn remote',
  'err.git.REMOTE_REQUIRED.desc': 'Portal không đoán remote: chọn remote cụ thể trước khi chạy.',
  'err.git.BRANCH_REQUIRED.title': 'Cần chọn nhánh',
  'err.git.BRANCH_REQUIRED.desc':
    'Portal không đoán nhánh: chọn nhánh cụ thể trước khi pull hoặc push.',
  'err.git.BRANCH_NOT_FOUND.title': 'Không tìm thấy nhánh',
  'err.git.BRANCH_NOT_FOUND.desc':
    'Nhánh này không có trên remote (hoặc chưa có tracking ref: fetch nhánh đó trước). Kiểm tra tên nhánh.',
  'err.git.TAG_NOT_FOUND.title': 'Không tìm thấy tag',
  'err.git.TAG_NOT_FOUND.desc': 'Tag này không tồn tại trong repository. Làm mới danh sách tag.',
  'err.git.ALREADY_EXISTS.title': 'Tên đã được dùng',
  'err.git.ALREADY_EXISTS.desc': 'Remote, nhánh hoặc tag với tên này đã tồn tại. Chọn tên khác.',
  'err.git.CANCELLED.title': 'Đã hủy',
  'err.git.CANCELLED.desc': 'Thao tác đã bị hủy; không có thay đổi nào được giữ lại.',
  'err.git.INVALID_ARGUMENT.title': 'Tham số không hợp lệ',
  'err.git.INVALID_ARGUMENT.desc': '{message}',
  'err.git.CONFIRMATION_REQUIRED.title': 'Cần xác nhận lại',
  'err.git.CONFIRMATION_REQUIRED.desc': 'Thao tác cần xác nhận mới. Xem mô tả mới và xác nhận lại.',
  'err.git.CONFLICTS.title': 'Thao tác dừng vì xung đột',
  'err.git.CONFLICTS.desc':
    'Repository ở lại giữa thao tác để bạn giải quyết: mở tab Xung đột, chọn cách giải quyết từng file rồi Tiếp tục (hoặc Bỏ qua / Hủy thao tác). Portal không tự hủy.',
  'err.git.OPERATION_IN_PROGRESS.title': 'Repository đang ở giữa một thao tác',
  'err.git.OPERATION_IN_PROGRESS.desc':
    'Thao tác ghi bị chặn cho tới khi thao tác đang dở kết thúc. Tiếp tục, bỏ qua hoặc hủy thao tác đang dở trước.',
  'err.git.NOTHING_TO_CONTINUE.title': 'Không có thao tác nào đang dở',
  'err.git.NOTHING_TO_CONTINUE.desc':
    'Repository đang ở trạng thái bình thường nên không có gì để tiếp tục.',
  'err.git.REBASE_TODO_INVALID.title': 'Danh sách rebase không hợp lệ',
  'err.git.REBASE_TODO_INVALID.desc':
    'Máy chủ từ chối danh sách commit. Chưa có gì bị thay đổi. Sửa các điểm dưới đây rồi thử lại.',
  'err.git.NOTHING_TO_STASH.title': 'Không có gì để cất vào stash',
  'err.git.NOTHING_TO_STASH.desc':
    'Không có thay đổi nào đang theo dõi (hoặc chưa theo dõi nếu bật tùy chọn).',
  'err.git.STASH_NOT_FOUND.title': 'Không tìm thấy stash',
  'err.git.STASH_NOT_FOUND.desc': 'Stash này không còn tồn tại. Làm mới danh sách stash.',
  'err.git.CONFLICT_NOT_FOUND.title': 'File không còn xung đột',
  'err.git.CONFLICT_NOT_FOUND.desc':
    'File này không nằm trong danh sách xung đột. Làm mới danh sách xung đột.',
  'err.git.CONFLICT_MARKERS_REMAIN.title': 'Nội dung còn dấu xung đột',
  'err.git.CONFLICT_MARKERS_REMAIN.desc':
    'File vẫn còn dòng <<<<<<<, ======= hoặc >>>>>>>. File chưa được ghi. Xóa các dòng này hoặc chọn Lấy ours / Lấy theirs.',
  'err.git.status404.title': 'Không còn tồn tại',
  'err.git.status404.desc': 'Repository hoặc đối tượng này không còn tồn tại. Làm mới danh sách.',
} as const;
