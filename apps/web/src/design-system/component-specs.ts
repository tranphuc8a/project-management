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
    purpose:
      'Điều hướng ứng dụng, vùng nội dung (Page), bottom panel và trạng thái kết nối; cao đúng 100dvh, không cuộn cả trang.',
    props: 'pathname, title, description?, children, kind?, showPageBar?',
    states: 'desktop expanded/collapsed; mobile navigation drawer; panel đóng/mở; offline.',
    variants: '1280px expanded; 1024px compact; dưới 768px overlay navigation.',
    accessibility:
      'Skip link; header/nav/main/footer landmarks; menu bàn phím; focus nhìn thấy; trạng thái kết nối live.',
    gallery: true,
  },
  {
    name: 'Page · PageBar · Tray',
    purpose:
      'Khung của mỗi route trong shell: thanh 36px (tiêu đề một lần, tóm tắt, nút Công cụ, hành động), hàng công cụ gập được và thân trang là vùng cuộn dọc duy nhất; không bao giờ cao hơn phần shell cấp nên cả trang không cuộn.',
    props:
      'Page: kind? flow|workbench, title, description?, summary?, leading?, actions?, tray?, trayKey?, trayLabel?, trayCount?, bar?, scrollResetKey?, bodyId?; PageBar: title, description?, summary?, leading?, actions?, tools?; Tray: open, label, id?; usePageKind(kind).',
    states:
      'flow (cuộn trong thân) / workbench (thân không cuộn, pane tự cuộn); Tray mở/đóng (150ms, nhớ theo trayKey trong dwp.layout.v1; mặc định mở từ 1280px); có/không tóm tắt, mô tả, hành động; thu gọn gutter theo bề rộng container (16/12/8px).',
    variants:
      'Khai báo kind trong bảng route (shell/navigation.tsx); màn con đổi kind bằng usePageKind. Ctrl+Shift+L bật/tắt Tray. Bề rộng container: xs <640, narrow 640–899, medium 900–1199, wide ≥1200.',
    accessibility:
      'Một h1 là PageBar; mô tả trang là nút "Mô tả trang" (tooltip) và được gắn aria-describedby cho h1; Tray là role=toolbar có tên, khi đóng thì inert và rời thứ tự Tab; nút Công cụ có aria-expanded/aria-controls; thân trang là mục tiêu của skip link (#main-content).',
    gallery: true,
  },
  {
    name: 'Panel',
    purpose:
      'Một khung mục duy nhất thay dwp-project-panel và dwp-exec-panel (cùng một quy tắc viết hai lần): tiêu đề mục 13/600, đường kẻ phân tách, không thẻ lồng thẻ.',
    props:
      'title?, headingLevel? 2|3|4, actions?, variant? plain|card, flush?, className?, id?, children.',
    states: 'có/không tiêu đề; có/không actions; plain/card; flush (không padding).',
    variants:
      'plain là mặc định mới; card giữ khung cũ và là khung mà hai class cũ đang trỏ tới trong layout.css cho tới khi từng màn chuyển sang.',
    accessibility:
      'section có aria-labelledby trỏ vào heading khi có tiêu đề; cấp heading do màn chọn.',
    gallery: true,
  },
  {
    name: 'TabStrip',
    purpose:
      'Một kiểu tab duy nhất (RepoTabs đã chuyển sang đây): một hàng cuộn ngang hoặc xuống dòng, tùy chọn kèm tabpanel đã thăm vẫn giữ mount.',
    props:
      'tabs: {key,label,badge?,disabled?,render?}[], active, onChange, label, idPrefix?, overflow? scroll|wrap, className?, panelClassName?.',
    states:
      'tab đang chọn / thường / disabled; có badge; nhiều tab hơn bề rộng (cuộn, tab chọn tự vào tầm nhìn).',
    variants: 'scroll (mặc định, một hàng) và wrap (màn chưa có bố cục một hàng).',
    accessibility:
      'role=tablist/tab/tabpanel; roving tabindex; mũi tên/Home/End bỏ qua tab disabled; aria-controls chỉ khi có panel.',
    gallery: true,
  },
  {
    name: 'MasterDetail (Splitter)',
    purpose:
      'Chia danh sách | chi tiết trên antd Splitter: kéo hoặc phím mũi tên đổi kích thước, thu gọn pane danh sách, nhớ vị trí theo storageKey; mỗi pane có thanh cuộn riêng.',
    props:
      'storageKey, master, detail, defaultMaster? (0.3), masterMin? (240), detailMin? (320), collapsible?, orientation? horizontal|vertical|auto, stackBelow? (640), masterLabel?, detailLabel?.',
    states: 'ngang/dọc (auto xếp dọc khi container hẹp); pane thu gọn; vị trí đã lưu hay mặc định.',
    variants: 'Tỉ lệ pane đầu lưu trong dwp.layout.v1 (chỉ khi cả hai pane > 0).',
    accessibility:
      'Thanh chia của Splitter là separator có thể focus và điều khiển bằng phím mũi tên; pane có nhãn region khi truyền masterLabel/detailLabel.',
    gallery: true,
  },
  {
    name: 'useContainerSize · useWindowedList',
    purpose:
      'Đo kích thước của chính vùng chứa (không phải viewport) và ảo hóa danh sách hàng cao cố định: chỉ dựng hàng nhìn thấy cộng overscan, thanh cuộn vẫn đúng kích thước dữ liệu.',
    props:
      'useContainerSize(ref) → {width,height,tier}; useWindowedList({containerRef,count,rowHeight,overscan?}) → {start,end,offsetTop,totalHeight,rendered,scrollToIndex}.',
    states:
      'danh sách rỗng; ngắn hơn khung; dài hàng chục nghìn hàng; cuộn tới hàng chưa dựng bằng index × rowHeight.',
    variants: 'Không có ResizeObserver (jsdom): đo một lần khi mount.',
    accessibility:
      'Hàng chưa dựng không có trong cây truy cập: container giữ aria-rowcount, mỗi hàng aria-rowindex = index + 1.',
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
    name: 'ListView v2 · ListTools · ListRegion · ListPagination · ColumnManager',
    purpose:
      'Khung danh sách dùng chung (docs/design/10 §C): một hàng công cụ mỏng trong Tray (tìm, Bộ lọc, chế độ, Hiển thị), một vùng cuộn có header bảng sticky, phân trang cố định đáy vùng, bảng >60 dòng ảo hóa; một registry trường nuôi cả thẻ, hàng và cột bảng, cỡ nhỏ→rất lớn là 4 tầng thông tin tích lũy; chọn/ẩn/đổi thứ tự cột và lưu bền.',
    props:
      'useListView(key, defaults, {url?}); useListColumns(key, fields, size) → {columns, tierFields, custom, setVisible, move, moveTo, reset}; ListField<T> {id, label, minTier 1-4, priority 1-5, width?, required?, sortKey?, role primary|meta|block|fact|actions, render(item, {tier,size,mode})}; ListView: items, getKey, mode, size, label, fields?, sort?, virtualize?, (cũ: renderRow, renderCard?, columns); ListTools (trong <PageTray>): label, search?, filters?, chips?, activeFilters?, filterCount?, onReset?, mode, effectiveMode, onModeChange, size, onSizeChange, columns?, onResetDisplay?; ListRegion: top? (dải cố định phía trên vùng cuộn: thông báo), footer?; ListPagination: label, page, pageSize, onPageChange, onPageSizeChange, total? | hasMore?; PageTray/PageSummary/PageActions: màn đưa nội dung vào PageBar/Tray qua portal. ListToolbar cũ chỉ còn cho Repositories (LR-5) và gallery; Projects, Executions, Processes, Ports (+Binding), Workspaces, Notifications, Workflows đã dùng ListTools + registry (LR-4d).',
    states:
      'loading/empty/error do StatePanel; grid/list/detail × 4 cỡ; Tray mở mặc định từ 1280px; chip bộ lọc (tối đa 3, +n) và "Bỏ lọc (n)"; trang 1..N (client có tổng, hoặc server Trước/Sau); bảng ≤60 dòng/trang: thường + header sticky, >60: antd `virtual` với scroll.y đo bằng ResizeObserver; bảng chưa tùy chỉnh tự ẩn cột theo priority khi hẹp (đã tùy chỉnh thì cuộn ngang); ≤768px Chi tiết đổi sang Danh sách và có chú thích.',
    variants:
      'Cỡ đổi mật độ (biến --dwp-lv-*) VÀ lượng thông tin: tầng 1 (nhỏ) chỉ định danh + hành động chính dạng icon, tầng 2 thêm stack/tag/nút đánh dấu, tầng 3 thêm đường dẫn rút gọn/cổng/cập nhật tương đối/mô tả 1 dòng/số action, tầng 4 thêm đường dẫn đầy đủ/ngày tuyệt đối + ngày tạo/mô tả 3 dòng/tên action. Registry riêng từng màn (executions/processes/ports/workspaces/notifications/workflows-fields.tsx): cỡ nhỏ ≤4 trường/mục, hành động chính (Dừng/Hủy/Mở/Chạy) luôn có, dạng icon ở cỡ nhỏ; trường không có giá trị thì không có trong DOM ở thẻ/hàng, bảng hiện dấu —. Mỗi trường trong DOM có data-field. Cột lưu ở dwp.list.<key>.cols.v1 {order, hidden, custom}.',
    accessibility:
      'Tray là role=toolbar có tên (đóng thì inert); Bộ lọc và Hiển thị mở hộp thoại role=dialog có tên: focus vào trong, Tab xoay vòng, Esc đóng và trả focus; nhóm "Chế độ xem"/"Cỡ hiển thị" là role=group với nút aria-pressed; ColumnManager: checkbox + nút ↑/↓ có tên "Chuyển cột X lên vị trí n" (aria-disabled ở hai đầu, giữ focus), Alt+↑/↓ trên dòng, vùng aria-live báo vị trí, kéo-thả chỉ là phụ; cột bắt buộc bị khóa; tiêu đề cột sắp xếp được bằng bàn phím; danh sách là ul/table có tên; phân trang là nav có tên.',
    gallery: true,
  },
  {
    name: 'BottomPanel · PanelResizeHandle',
    purpose:
      'Bảng công cụ dưới của shell (Terminals, Output, Executions, Tasks) và tay nắm đổi chiều cao; kích thước theo tỉ lệ cột nội dung.',
    props:
      'BottomPanel: variant, tab, onTabChange, height?, bounds?, onHeightChange?, onResetSize?, maximized?, onToggleMaximized?, hidden?, onClose, autoFollow, onAutoFollowChange, focusOnMount?; PanelResizeHandle: height, bounds {min,max}, onChange, onReset, controls. Hook: usePanelGeometry(columnRef, ratio, viewportHeight); mô hình: panel-model.ts (panelBounds, ratioToHeight, migratePanelPrefsV1).',
    states:
      'ẩn · docked · tối đa (bảng chiếm cả cột, trang ẩn bằng CSS, không unmount); `hidden` ẩn bằng CSS mà giữ nguyên trạng thái (cho Focus/Fullscreen); 4 tab; loading nội dung tab; tab Executions có số đang chạy; cao mặc định 30% cột (lưu theo tỉ lệ, `dwp.bottomPanel.v2`), tối thiểu 120px, tối đa chừa PageBar + 320px thân trang (cửa sổ < 600px: 40%); ≤768px mở trong Drawer 70dvh (không bao giờ tự mở lúc tải).',
    variants:
      'docked (kéo/phím đổi cao) và drawer (di động, nút "Bảng công cụ" trên topbar, có grabber). Tab Output một hàng: chọn execution, chuyển tự động, lọc kênh, tạm dừng cuộn, mở chi tiết, dừng; log lấp phần còn lại.',
    accessibility:
      'TabStrip (tablist/tab/tabpanel, roving tabindex, mũi tên/Home/End); tay nắm 12px role=separator có aria-valuenow/min/max, aria-controls, phím Lên/Xuống (Shift bước lớn), Home/End, nhấp đúp về mặc định; nút Phóng to/Khôi phục đổi nhãn (Ctrl+Shift+`, nhấp đúp vào header); Ctrl+` ẩn/hiện; mở bằng bàn phím chuyển focus vào tab; đóng trả focus; mỗi tab đúng một vùng cuộn.',
    gallery: true,
  },
];
