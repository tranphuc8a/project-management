// Wording of the environment error codes.
export const errEnv = {
  'err.ENV_PROFILE_NAME_CONFLICT.title': 'Tên profile đã tồn tại',
  'err.ENV_PROFILE_NAME_CONFLICT.desc':
    'Đã có profile cùng tên. Chọn tên khác (khi nhập tệp: bật “Đổi tên tự động”).',
  'err.ENV_INHERITANCE_CYCLE.title': 'Kế thừa tạo chu trình',
  'err.ENV_INHERITANCE_CYCLE.desc':
    'Profile không thể kế thừa vòng tròn{cycleSuffix}. Chọn profile cha khác.',
  'err.ENV_REQUIRED_MISSING.title': 'Thiếu biến bắt buộc',
  'err.ENV_REQUIRED_MISSING.desc': '{missingPrefix}Hãy nhập giá trị cho các biến này.',
  'err.ENV_SECRET_UNREADABLE.title': 'Không đọc được secret',
  'err.ENV_SECRET_UNREADABLE.desc':
    'Secret không giải mã được (khóa mã hóa đã đổi hoặc bị mất). Nhập lại giá trị secret rồi lưu.',
  'err.ENV_IMPORT_INVALID.title': 'Tệp nhập không hợp lệ',
  'err.ENV_IMPORT_INVALID.desc': '{message}',
  'err.ENV_INVALID.title': 'Dữ liệu biến không hợp lệ',
  'err.ENV_INVALID.desc': '{message}',
  'err.ENV_PROFILE_NOT_FOUND.title': 'Không còn tồn tại',
  'err.ENV_PROFILE_NOT_FOUND.desc':
    'Profile hoặc biến này đã bị xóa. Làm mới danh sách để xem trạng thái mới nhất.',
  'err.ENV_VARIABLE_NOT_FOUND.title': 'Không còn tồn tại',
  'err.ENV_VARIABLE_NOT_FOUND.desc':
    'Profile hoặc biến này đã bị xóa. Làm mới danh sách để xem trạng thái mới nhất.',
} as const;
