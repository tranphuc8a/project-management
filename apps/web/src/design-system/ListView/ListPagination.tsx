import { Button, Pagination, Select, Typography } from 'antd';
import { PAGE_SIZES } from './list-model';
import './list-view.css';

const paginationLocale = {
  items_per_page: '/ trang',
  // Reads "Đến [3] trang"; antd also uses `page` as the input's accessible name.
  jump_to: 'Đến',
  jump_to_confirm: 'xác nhận',
  page: 'trang',
  prev_page: 'Trang trước',
  next_page: 'Trang sau',
  prev_5: '5 trang trước',
  next_5: '5 trang sau',
  prev_3: '3 trang trước',
  next_3: '3 trang sau',
  page_size: 'Số dòng mỗi trang',
};

export type ListPaginationProps = {
  /** What is paged, e.g. "project" or "lịch sử"; names the navigation landmark. */
  label: string;
  page: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  /** Known total (lists loaded whole, paged on the client). */
  total?: number;
  /** Server paging without a total: whether another page exists after this one. */
  hasMore?: boolean;
  pageSizes?: readonly number[];
};

/**
 * Page selector with page size and (when the total is known) jump-to-page.
 * Renders nothing while everything fits on the first page.
 */
export function ListPagination({
  label,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
  total,
  hasMore = false,
  pageSizes = PAGE_SIZES,
}: ListPaginationProps) {
  const name = `Phân trang ${label}`;
  if (total !== undefined) {
    const smallest = Math.min(...pageSizes);
    if (total <= smallest) return null;
    return (
      <nav className="dwp-lv-pager" aria-label={name}>
        <Pagination
          size="small"
          current={page}
          pageSize={pageSize}
          total={total}
          showSizeChanger
          showQuickJumper
          pageSizeOptions={pageSizes.map(String)}
          locale={paginationLocale}
          showTotal={(count, range) => `${range[0]}–${range[1]} / ${count}`}
          onChange={(nextPage, nextSize) => {
            if (nextSize !== pageSize) onPageSizeChange(nextSize);
            else onPageChange(nextPage);
          }}
        />
      </nav>
    );
  }
  if (page <= 1 && !hasMore) return null;
  return (
    <nav className="dwp-lv-pager dwp-lv-pager-simple" aria-label={name}>
      <Button disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
        Trang trước
      </Button>
      <Typography.Text type="secondary" role="status">
        Trang {page}
      </Typography.Text>
      <Button disabled={!hasMore} onClick={() => onPageChange(page + 1)}>
        Trang sau
      </Button>
      <Select
        size="small"
        aria-label="Số dòng mỗi trang"
        value={pageSize}
        options={pageSizes.map((value) => ({ value, label: `${value} / trang` }))}
        onChange={onPageSizeChange}
      />
    </nav>
  );
}
