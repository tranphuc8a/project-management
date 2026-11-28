// Wording of the Files error codes (details.errorCode), scope "files": err.files.<CODE>.title/desc.
export const errFiles = {
  'err.files.FILE_BINARY.title': 'File nhị phân hoặc không phải UTF-8',
  'err.files.FILE_BINARY.desc':
    'Portal chỉ xem và sửa file văn bản UTF-8. Mở file này bằng editor ngoài nếu cần.',
  'err.files.FILE_TOO_LARGE.title': 'File quá lớn để mở trong portal',
  'err.files.FILE_TOO_LARGE.desc': 'Giới hạn là 2 MiB. Mở file bằng editor ngoài.',
  'err.files.PAYLOAD_TOO_LARGE.title': 'Nội dung quá lớn để lưu',
  'err.files.PAYLOAD_TOO_LARGE.desc': 'Nội dung vượt giới hạn 2 MiB của portal; chưa ghi gì.',
  'err.files.INVALID_PATH.title': 'Đường dẫn không hợp lệ',
  'err.files.INVALID_PATH.desc':
    'Đường dẫn phải tương đối trong project: không tuyệt đối, không chứa “..”, không có ký tự lạ.',
  'err.files.PATH_NOT_ALLOWED.title': 'Đường dẫn bị chặn',
  'err.files.PATH_NOT_ALLOWED.desc':
    'Đường dẫn nằm ngoài project, đi qua symlink thoát project hoặc là dữ liệu được bảo vệ của portal.',
  'err.files.PROTECTED_PATH.title': 'Đường dẫn được bảo vệ',
  'err.files.PROTECTED_PATH.desc':
    'Thư mục .git chỉ đọc, và dữ liệu nội bộ của portal không được sửa qua đây.',
  'err.files.NOT_A_REGULAR_FILE.title': 'Không phải file thường',
  'err.files.NOT_A_REGULAR_FILE.desc': 'Thiết bị, socket và loại đặc biệt khác không mở được.',
  'err.files.FILE_NOT_FOUND.title': 'Không tìm thấy file hoặc thư mục',
  'err.files.FILE_NOT_FOUND.desc': 'Nó đã bị xóa hoặc đổi tên. Làm mới danh sách thư mục.',
  'err.files.BACKUP_NOT_FOUND.title': 'Bản sao phục hồi không còn',
  'err.files.BACKUP_NOT_FOUND.desc': 'Bản sao này đã bị dọn. Làm mới danh sách bản sao.',
  'err.files.NOT_A_DIRECTORY.title': 'Đây không phải thư mục',
  'err.files.NOT_A_DIRECTORY.desc': 'Mục này là file; mở nó trong trình sửa.',
  'err.files.FILE_CONFLICT.title': 'File đã đổi trên đĩa',
  'err.files.FILE_CONFLICT.desc':
    'Chưa ghi gì. Xem bản trên đĩa rồi quyết định tải lại hoặc ghi đè.',
  'err.files.EDITOR_UNAVAILABLE.title': 'Editor này không khả dụng',
  'err.files.EDITOR_UNAVAILABLE.desc':
    '{reasonText} Portal không tự chuyển sang editor khác; chọn editor khác hoặc sửa cấu hình editor.',
  'err.files.OUTSIDE_ACCESS_DENIED.title': 'Không được phép mở file ngoài project',
  'err.files.OUTSIDE_ACCESS_DENIED.desc': '{lead}Hãy xác nhận và cấp quyền lại cho đúng file đó.',
} as const;
