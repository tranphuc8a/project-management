import { Button, Pagination, Select, Typography } from 'antd';
import { useT, type TFunction } from '../../i18n';
import { PAGE_SIZES } from './list-model';
import './list-view.css';

function paginationLocale(t: TFunction) {
  return {
    items_per_page: t('list.pager.itemsPerPage'),
    // Reads "Đến [3] trang"; antd also uses `page` as the input's accessible name.
    jump_to: t('list.pager.jumpTo'),
    jump_to_confirm: t('list.pager.jumpConfirm'),
    page: t('list.pager.page'),
    prev_page: t('list.pager.prev'),
    next_page: t('list.pager.next'),
    prev_5: t('list.pager.prev5'),
    next_5: t('list.pager.next5'),
    prev_3: t('list.pager.prev3'),
    next_3: t('list.pager.next3'),
    page_size: t('list.pager.pageSize'),
  };
}

export type ListPaginationProps = {
  /** What is paged, e.g. "projects" or "history"; names the navigation landmark. */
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
  const { t } = useT();
  const name = t('list.pager.aria', { label });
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
          locale={paginationLocale(t)}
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
        {t('list.pager.prev')}
      </Button>
      <Typography.Text type="secondary" role="status">
        {t('list.pager.pageN', { n: page })}
      </Typography.Text>
      <Button disabled={!hasMore} onClick={() => onPageChange(page + 1)}>
        {t('list.pager.next')}
      </Button>
      <Select
        size="small"
        aria-label={t('list.pager.pageSize')}
        value={pageSize}
        options={pageSizes.map((value) => ({
          value,
          label: t('list.pager.sizeOption', { n: value }),
        }))}
        onChange={onPageSizeChange}
      />
    </nav>
  );
}
