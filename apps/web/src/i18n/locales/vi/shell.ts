/**
 * Shell, navigation, page titles and shell-level messages.
 * Product nouns (Projects, Workspaces, Executions, Terminals…) stay English in Vietnamese and are
 * written the same in the menu and in the page title; see docs/design/12-glossary.md.
 */
export const shell = {
  // --- navigation labels (menu, palette, page title) ---------------------------------------
  'nav.overview': 'Tổng quan',
  'nav.projects': 'Projects',
  'nav.workspaces': 'Workspaces',
  'nav.executions': 'Executions',
  'nav.terminals': 'Terminals',
  'nav.processes': 'Processes',
  'nav.ports': 'Ports',
  'nav.repositories': 'Repositories',
  'nav.environments': 'Environments',
  'nav.workflows': 'Workflows',
  'nav.files': 'Files',
  'nav.notifications': 'Thông báo',
  'nav.settings': 'Cài đặt',
  'nav.designSystem': 'Design System',
  'nav.notFound': 'Không tìm thấy',

  // --- page titles and one-line descriptions ------------------------------------------------
  'page.default.description': 'Developer Workspace Portal · nền tảng giao diện',
  'page.gitAdvanced.title': 'Git nâng cao',
  'page.overview.description':
    'Execution, process, cổng, workspace, tài nguyên máy và cảnh báo đang cần chú ý.',
  'page.notifications.description':
    'Cảnh báo của portal: lọc, đánh dấu đã đọc và chọn cách nhận thông báo.',
  'page.files.description': 'Duyệt, tìm và sửa file văn bản trong project; mở bằng editor ngoài.',
  'page.settings.title': 'Cài đặt · {tab}',
  'page.settings.description': 'Giao diện, profile, editor ngoài và sao lưu.',
  'page.projects.description':
    'Tìm, nhóm và chạy project cục bộ; Build/Run/Stop ngay trong danh sách.',
  'page.projects.import.title': 'Import Project',
  'page.projects.import.description':
    'Phát hiện thư mục cục bộ, xem lại gợi ý và chỉ lưu những gì bạn chọn.',
  'page.projects.detail.title': 'Chi tiết Project',
  'page.projects.detail.description': 'Modules, actions và output của lần chạy gần nhất.',
  'page.executions.description': 'Hàng đợi, lịch sử và output của các lần chạy action.',
  'page.executions.detail.title': 'Chi tiết Execution',
  'page.executions.detail.description': 'Trạng thái, các lần thử, lệnh đã chạy và output.',
  'page.terminals.description':
    'Terminal tương tác (shell thật) trong thư mục project: nhiều tab, chia màn hình, tìm và tải output.',
  'page.processes.description':
    'Process do portal quản lý và (khi cần) mọi process của máy; dừng an toàn.',
  'page.ports.description':
    'Cổng TCP đang lắng nghe, kiểm tra cổng trống và gán cổng cho project/action.',
  'page.environments.description':
    'Profile biến môi trường, kế thừa, secret được che và giải biến theo action trước khi chạy.',
  'page.repositories.description':
    'Repository độc lập với project: thêm thư mục có sẵn (kể cả chưa phải git), clone từ remote, quản lý nhánh, remote, tag và đồng bộ.',
  'page.repositories.detail.title': 'Chi tiết Repository',
  'page.repositories.detail.description':
    'Thay đổi, lịch sử, nhánh, remote, tag và đồng bộ; thao tác hủy diệt luôn cần xác nhận.',
  'page.workspaces.description':
    'Nhóm project khởi động bằng một thao tác theo thứ tự phụ thuộc và dừng theo thứ tự ngược.',
  'page.workspaces.detail.title': 'Chi tiết Workspace',
  'page.workspaces.detail.description':
    'Member, đồ thị phụ thuộc, khởi động/dừng và trạng thái từng service.',
  'page.workflows.description':
    'Chuỗi hành động và script cục bộ có điều kiện, retry và phụ thuộc; lịch sử run.',
  'page.workflows.run.title': 'Chi tiết Workflow Run',
  'page.workflows.run.description': 'Trạng thái từng node, output và hủy cả cây tiến trình.',
  'page.workflows.new.title': 'Tạo Workflow',
  'page.workflows.new.description':
    'Dựng các node cục bộ, điều kiện, retry và phụ thuộc; kiểm tra trước khi lưu.',
  'page.workflows.edit.title': 'Sửa Workflow',
  'page.workflows.edit.description': 'Chỉnh định nghĩa, kiểm tra và chạy workflow.',

  'settings.tab.appearance': 'Giao diện',
  'settings.tab.appearance.description': 'Chủ đề, mật độ, ngôn ngữ và chuyển động.',
  'settings.tab.profiles': 'Profile ứng dụng',
  'settings.tab.profiles.description': 'Bộ thiết lập đặt tên; chuyển nhanh giữa các bộ.',
  'settings.tab.editors': 'Editor ngoài',
  'settings.tab.editors.description': 'Chương trình dùng để mở file từ portal.',
  'settings.tab.backup': 'Sao lưu & khôi phục',
  'settings.tab.backup.description': 'Xuất, kiểm tra và khôi phục cấu hình của portal.',

  // --- App --------------------------------------------------------------------------------
  'app.loading.screen': 'Đang tải màn hình {name}',
  'app.loading.overview': 'Đang tải Tổng quan',
  'app.loading.notifications': 'Đang tải Thông báo',
  'app.loading.settings': 'Đang tải Cài đặt',
  'app.loading.designSystem': 'Đang tải design system',
  'app.loading.gitAdvanced': 'Đang tải Git nâng cao',
  'app.notFound.title': 'Không tìm thấy trang',
  'app.notFound.description': 'Đường dẫn này không thuộc shell nền tảng.',
  'app.placeholder.ready': 'Nền tảng giao diện đã sẵn sàng',
  'app.placeholder.missing': 'Màn hình chưa được triển khai',
  'app.placeholder.description':
    'T013 chỉ cung cấp shell điều hướng và design system. Màn hình tính năng sẽ được thêm trong các task tiếp theo.',

  // --- shell chrome -----------------------------------------------------------------------
  'shell.skipLink': 'Bỏ qua tới nội dung',
  'shell.nav.aria': 'Điều hướng chính',
  'shell.nav.drawerTitle': 'Điều hướng',
  'shell.nav.open': 'Mở điều hướng',
  'shell.nav.expand': 'Mở rộng thanh điều hướng',
  'shell.nav.collapse': 'Thu gọn thanh điều hướng',
  'shell.search.tooltip': 'Tìm màn hình hoặc lệnh',
  'shell.search.label': 'Tìm / lệnh',
  'shell.options.label': 'Tùy chọn giao diện, mật độ và ngôn ngữ',
  'shell.theme.system': 'Giao diện theo hệ thống',
  'shell.theme.dark': 'Giao diện tối',
  'shell.theme.light': 'Giao diện sáng',
  'shell.density.compact': 'Mật độ gọn',
  'shell.density.comfortable': 'Mật độ thoáng',
  'shell.panel.show': 'Hiện bảng dưới',
  'shell.panel.hide': 'Ẩn bảng dưới',
  'shell.panel.toggleText': 'Bảng dưới',
  'shell.panel.mobileLabel': 'Bảng công cụ',
  'shell.statusbar.aria': 'Trạng thái hệ thống',
  'shell.statusbar.backend': 'Backend',
  'shell.statusbar.realtime': 'Realtime',

  // --- notification bell ------------------------------------------------------------------
  'bell.new_one': 'Có {n} thông báo mới, {unread} chưa đọc.',
  'bell.new_other': 'Có {n} thông báo mới, {unread} chưa đọc.',
  'bell.unread': 'Thông báo, {n} chưa đọc',
  'bell.unreadUnavailable': 'Thông báo (không tải được số chưa đọc)',

  // --- command palette commands -----------------------------------------------------------
  'palette.go': 'Mở {name}',
  'palette.keyword.navigate': 'điều hướng',
  'palette.repoAdd.title': 'Thêm repository',
  'palette.repoAdd.description': 'Đăng ký thư mục có sẵn (kể cả chưa phải git)',
  'palette.repoAdd.keywords': 'repo repository git thêm đăng ký init',
  'palette.repoClone.title': 'Clone repository từ remote',
  'palette.repoClone.description': 'Clone URL vào một thư mục và đăng ký vào danh sách',
  'palette.repoClone.keywords': 'repo repository git clone remote',
  'palette.sidebar.expand': 'Mở rộng thanh điều hướng',
  'palette.sidebar.collapse': 'Thu gọn thanh điều hướng',
  'palette.sidebar.keywords': 'sidebar menu thanh điều hướng',
  'palette.panel.show': 'Hiện bảng dưới',
  'palette.panel.hide': 'Ẩn bảng dưới',
  'palette.panel.keywords': 'terminal output panel bảng dưới',
  'palette.panelMax.maximize': 'Phóng to bảng dưới',
  'palette.panelMax.restore': 'Khôi phục kích thước bảng dưới',
  'palette.panelMax.keywords': 'terminal output panel maximize tối đa toàn cột',
} as const;
