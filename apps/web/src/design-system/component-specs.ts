export type ComponentSpec = {
  name: string;
  purpose: string;
  props: string;
  states: string;
  variants: string;
  accessibility: string;
  gallery: true;
};

/** Lightweight, co-located contracts for the shared foundation components. */
export const componentSpecs: ComponentSpec[] = [
  {
    name: 'AppShell',
    purpose: 'Điều hướng ứng dụng, vùng nội dung, bottom panel và trạng thái kết nối.',
    props: 'pathname, title, description?, children, showPageHeader?',
    states: 'desktop expanded/collapsed; mobile navigation drawer; panel đóng/mở; offline.',
    variants: '1280px expanded; 1024px compact; dưới 768px overlay navigation.',
    accessibility:
      'Skip link; header/nav/main/footer landmarks; menu bàn phím; focus nhìn thấy; trạng thái kết nối live.',
    gallery: true,
  },
  {
    name: 'PageHeader',
    purpose: 'Heading trang gọn, mô tả tùy chọn và slot hành động.',
    props: 'title, description?, actions?',
    states: 'title-only; có mô tả; có actions.',
    variants: 'mặc định compact; tự co theo chiều rộng.',
    accessibility: 'Một h1 tối đa 20px; tên trang có văn bản.',
    gallery: true,
  },
  {
    name: 'StatusTag',
    purpose: 'Biểu diễn trạng thái execution/process/service theo một bản đồ màu.',
    props: 'kind, state, label?, detail?, variant?, size?, pulse?',
    states: 'mọi state đã biết; fallback Unknown; reduced-motion.',
    variants: 'tag/dot/icon; sm/md.',
    accessibility:
      'Nhãn không phụ thuộc màu; icon trang trí được ẩn; icon-only có role và tên truy cập.',
    gallery: true,
  },
  {
    name: 'ConnectionIndicator',
    purpose: 'Báo trạng thái backend/realtime và diễn giải rõ trạng thái offline.',
    props: 'state, label?',
    states: 'connected, reconnecting, resyncing, offline.',
    variants: 'tên dịch vụ tùy chọn; có tooltip giải thích.',
    accessibility: 'aria-live polite; nhãn luôn chứa trạng thái chữ.',
    gallery: true,
  },
  {
    name: 'CommandPalette',
    purpose: 'Tìm màn hình và điều hướng bằng bàn phím.',
    props: 'open, commands, onClose.',
    states: 'closed, idle, typing, filtered results, empty.',
    variants: 'query thường; lệnh có shortcut.',
    accessibility:
      'Modal giữ/trả focus; combobox/listbox; active descendant; Esc đóng; số kết quả live.',
    gallery: true,
  },
  {
    name: 'KeyHint',
    purpose: 'Trình bày phím tắt có nhãn đọc được.',
    props: 'keys, className?',
    states: 'modifier theo nền tảng; sequence.',
    variants: 'mod+k hoặc danh sách phím.',
    accessibility: 'Nhãn screen-reader đọc đầy đủ; từng kbd ẩn khỏi cây accessibility.',
    gallery: true,
  },
  {
    name: 'EmptyState',
    purpose: 'Giải thích nội dung chưa có và cung cấp hành động tùy chọn.',
    props: 'title, description?, action?, compact?',
    states: 'có/không mô tả; có/không CTA.',
    variants: 'compact/default.',
    accessibility: 'role=status; nội dung trạng thái là văn bản, CTA có thể focus.',
    gallery: true,
  },
  {
    name: 'ErrorState',
    purpose: 'Nêu lỗi, mã tùy chọn và hành động retry.',
    props: 'title, description, code?, onRetry?, retryLabel?',
    states: 'retryable/non-retryable; có/không mã lỗi.',
    variants: 'inline result.',
    accessibility: 'role=alert; retry là nút có nhãn.',
    gallery: true,
  },
  {
    name: 'LoadingState',
    purpose: 'Skeleton compact tránh spinner toàn trang.',
    props: 'label?',
    states: 'skeleton busy.',
    variants: 'hình khối mặc định theo content vùng.',
    accessibility: 'aria-busy và thông báo loading ẩn trực quan.',
    gallery: true,
  },
  {
    name: 'ListView · ListToolbar · ListPagination',
    purpose:
      'Khung danh sách dùng chung: tìm kiếm, bộ lọc, chế độ lưới/danh sách/chi tiết, 4 cỡ, phân trang; lưu lựa chọn theo màn và ghi vào URL.',
    props:
      'useListView(key, defaults, {url?}) → state/setters; ListToolbar: label, search?, filters?, onReset?, activeFilters?, actions?, mode, effectiveMode, onModeChange, size, onSizeChange; ListView: items, getKey, mode, size, label, renderRow, renderCard?, columns, rowClassName?, tableWrapClassName?, itemProps?; ListPagination: label, page, pageSize, onPageChange, onPageSizeChange, total? | hasMore?.',
    states:
      'loading/empty/error do StatePanel đảm nhiệm; grid/list/detail × nhỏ/vừa/lớn/rất lớn; trang 1..N; phân trang client (có tổng, nhảy trang) hoặc server (Trước/Sau); ≤768px chế độ Chi tiết đổi sang Danh sách và có chú thích; bộ lọc đang bật có nút "Bỏ lọc (N)".',
    variants:
      'Cỡ chỉ đổi biến --dwp-lv-* dựng từ token --dwp-* (độ rộng thẻ, chiều cao hàng, icon, padding, gap, cỡ chữ). Kích thước trang 10/25/50/100. URL chỉ chứa giá trị khác mặc định (view, size, page, pageSize, search, f_*).',
    accessibility:
      'Thanh công cụ role=toolbar có tên; nhóm "Chế độ xem" và "Cỡ hiển thị" là role=group với nút aria-pressed; chế độ bị ép ở màn hẹp được mô tả bằng aria-describedby; danh sách là ul/table có tên; phân trang là nav có tên; Back trả về trang trước.',
    gallery: true,
  },
  {
    name: 'BottomPanel · PanelResizeHandle',
    purpose:
      'Bảng công cụ dưới của shell (Terminals, Output, Executions, Tasks) và tay nắm đổi chiều cao.',
    props:
      'BottomPanel: variant, tab, onTabChange, height, viewportHeight, onHeightChange, onClose, autoFollow, onAutoFollowChange, focusOnMount?; PanelResizeHandle: height, viewportHeight, onChange, controls.',
    states:
      'đóng/mở; 4 tab; loading nội dung tab; tab Executions có badge số đang chạy; chiều cao 120px đến tối đa chừa chỗ cho trang; ≤768px mở trong Drawer dưới thay vì docked.',
    variants:
      'docked (kéo/phím đổi cao) và drawer (di động, nút "Bảng công cụ" trên topbar). Chiều cao và tab được nhớ theo người dùng.',
    accessibility:
      'tablist/tab/tabpanel với roving tabindex và phím mũi tên/Home/End; tay nắm role=separator có aria-valuenow/min/max, aria-controls, phím Lên/Xuống (Shift bước lớn), Home/End, nhấp đúp về mặc định; mở bằng bàn phím chuyển focus vào tab; đóng trả focus.',
    gallery: true,
  },
];
