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
];
