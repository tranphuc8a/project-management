// Shared wording of the error layer (i18n/errors.ts). Per-code texts live in err-<module>.ts files
// as `err.<CODE>.title` / `err.<CODE>.desc`.
export const errors = {
  'errors.generic.title': 'Thao tác thất bại',
  'errors.unknown': 'Không rõ nguyên nhân.',
  'errors.serverContent': 'Nội dung từ máy chủ: {message}',
  'errors.requestId': 'Mã yêu cầu: {id}',
} as const;
