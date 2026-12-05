// Chạy trong Terminal tương tác (FB-C7, docs/design/14-project-terminal-output.md §2.3, §5.4).
export const tty = {
  // --- tùy chọn Run / Chạy lại ---
  'tty.run.option': 'Chạy trong Terminal',
  'tty.run.hint':
    'Chạy action trong pseudo-terminal: có màu, prompt và nhận phím. Execution không sống sót khi backend khởi động lại.',
  'tty.run.windows': 'Trên Windows tính năng này đang thử nghiệm (ConPTY).',
  'tty.run.unavailable': 'Máy chủ đang tắt chế độ Chạy trong Terminal.',
  'tty.rerun.label': 'Chạy lại trong Terminal',
  'tty.rerun.note':
    'Bắt đầu lại action này trong pseudo-terminal để gõ phím; execution hiện tại không đổi.',
  'tty.rerun.failed': 'Không chạy lại được trong Terminal',
  // --- khung terminal ---
  'tty.region': 'Terminal tương tác',
  'tty.hint':
    'Terminal tương tác. Khi tắt nhập, Tab và Esc rời khung. Khi bật nhập, phím gõ được gửi tới chương trình; nhấn Esc hai lần hoặc Ctrl+Shift+M để rời terminal, Ctrl+Shift+C sao chép vùng chọn. Dùng chế độ Text để đọc bằng trình đọc màn hình.',
  'tty.input.toggle': 'Cho phép nhập',
  'tty.input.on': 'Nhập đang bật: phím gõ trong terminal được gửi tới chương trình.',
  'tty.input.off': 'Nhập đang tắt: phím không được gửi tới chương trình.',
  'tty.input.announceOn': 'Đã bật nhập vào terminal',
  'tty.input.announceOff': 'Đã tắt nhập vào terminal',
  'tty.keys.label': 'Phím gửi nhanh',
  'tty.keys.disabled': 'Bật "Cho phép nhập" để dùng các phím này.',
  'tty.key.ctrlC': 'Ctrl+C',
  'tty.key.ctrlC.aria': 'Gửi Ctrl+C (ngắt chương trình)',
  'tty.key.ctrlD': 'Ctrl+D',
  'tty.key.ctrlD.aria': 'Gửi Ctrl+D (kết thúc đầu vào)',
  'tty.key.ctrlL': 'Ctrl+L',
  'tty.key.ctrlL.aria': 'Gửi Ctrl+L (vẽ lại màn hình)',
  'tty.key.ctrlZ': 'Ctrl+Z',
  'tty.key.ctrlZ.aria': 'Gửi Ctrl+Z (tạm dừng chương trình)',
  'tty.key.enter': 'Enter',
  'tty.key.enter.aria': 'Gửi phím Enter',
  'tty.key.tab': 'Tab',
  'tty.key.tab.aria': 'Gửi phím Tab',
  'tty.key.esc': 'Esc',
  'tty.key.esc.aria': 'Gửi phím Esc',
  'tty.key.up': 'Lên',
  'tty.key.up.aria': 'Gửi phím mũi tên lên',
  'tty.key.down': 'Xuống',
  'tty.key.down.aria': 'Gửi phím mũi tên xuống',
  'tty.key.left': 'Trái',
  'tty.key.left.aria': 'Gửi phím mũi tên trái',
  'tty.key.right': 'Phải',
  'tty.key.right.aria': 'Gửi phím mũi tên phải',
  'tty.leave': 'Rời terminal',
  'tty.leave.aria': 'Rời terminal để dùng Tab trên trang (Esc hai lần hoặc Ctrl+Shift+M)',
  // --- dán nhiều dòng ---
  'tty.paste.title': 'Dán nhiều dòng vào terminal?',
  'tty.paste.body':
    'Đoạn dán có {lines} dòng, {chars} ký tự. Nó được gửi nguyên văn tới chương trình đang chạy và có thể thực thi lệnh ngay.',
  'tty.paste.preview': 'Nội dung đoạn dán',
  'tty.paste.ok': 'Dán và gửi',
  'tty.paste.cancel': 'Hủy',
  // --- banner ---
  'tty.banner.pipe':
    'Execution này chạy bằng pipe nên không tương tác được. Muốn gõ phím, hãy chạy lại action trong Terminal.',
  'tty.banner.ended': 'Execution đã kết thúc nên không còn nhận phím.',
  'tty.banner.lost':
    'Execution chạy trong Terminal đã bị ngắt khi backend khởi động lại (INTERRUPTED) và không nối lại được. Hãy chạy lại.',
  'tty.banner.windows':
    'Chạy trong Terminal trên Windows là tính năng thử nghiệm (ConPTY): hiển thị hoặc phím có thể khác Linux.',
  'tty.text.note':
    'Execution chạy trong Terminal nên output gộp một kênh (chỉ stdout). Chương trình dạng TUI (vim, top) không đọc được ở chế độ Text; hãy chuyển sang Terminal.',
} as const;
