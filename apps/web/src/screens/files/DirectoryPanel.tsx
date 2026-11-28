import { useState } from 'react';
import {
  FileOutlined,
  FileAddOutlined,
  FolderOpenOutlined,
  FolderOutlined,
  LockOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { Alert, Button, Checkbox, Input, Select, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import type { FileSearchMode } from '@dwp/contracts';
import { fileKeys, listDirectory, searchFiles, type FileSearchParams } from '../../api/files';
import { EmptyState, ErrorState, LoadingState } from '../../design-system';
import {
  baseName,
  breadcrumbs,
  describeFileError,
  describeSearch,
  entryAccess,
  formatSize,
  joinPath,
  sortEntries,
  validateNewFilePath,
} from './files-model';

const MAX_RESULTS = 100;

type Props = {
  projectId: string;
  projectName: string;
  directory: string;
  selectedPath: string | null;
  onDirectory: (path: string) => void;
  onOpenFile: (path: string, line?: number | null) => void;
  onNewFile: (path: string) => void;
};

/** Folder browser + name/content search of one project. Every path is project-relative. */
export function DirectoryPanel({
  projectId,
  projectName,
  directory,
  selectedPath,
  onDirectory,
  onOpenFile,
  onNewFile,
}: Props) {
  const [term, setTerm] = useState('');
  const [mode, setMode] = useState<FileSearchMode>('name');
  const [includeIgnored, setIncludeIgnored] = useState(false);
  const [submitted, setSubmitted] = useState<FileSearchParams | null>(null);
  const [newPath, setNewPath] = useState('');
  const [newPathError, setNewPathError] = useState<string | null>(null);

  const listing = useQuery({
    queryKey: fileKeys.listing(projectId, directory),
    queryFn: () => listDirectory(projectId, directory),
    retry: false,
  });
  const search = useQuery({
    queryKey: fileKeys.search(projectId, submitted ?? { query: '', mode: 'name' }),
    queryFn: () => searchFiles(projectId, submitted as FileSearchParams),
    enabled: submitted !== null,
    retry: false,
  });

  const submitSearch = () => {
    const query = term.trim();
    if (query === '') {
      setSubmitted(null);
      return;
    }
    setSubmitted({
      query,
      mode,
      path: directory,
      includeIgnored,
      maxResults: MAX_RESULTS,
    });
  };

  const submitNewFile = () => {
    const path = joinPath(directory, newPath.trim());
    const problem = validateNewFilePath(newPath);
    if (problem) {
      setNewPathError(problem);
      return;
    }
    setNewPathError(null);
    setNewPath('');
    onNewFile(path);
  };

  const crumbs = breadcrumbs(directory, projectName);
  const entries = listing.data ? sortEntries(listing.data.entries) : [];

  return (
    <section className="dwp-exec-panel dwp-files-dir" aria-labelledby="files-dir-heading">
      <Typography.Title level={2} id="files-dir-heading" className="dwp-exec-heading">
        Thư mục
      </Typography.Title>

      <form
        className="dwp-files-search"
        role="search"
        aria-label="Tìm trong project"
        onSubmit={(event) => {
          event.preventDefault();
          submitSearch();
        }}
      >
        <Input
          value={term}
          onChange={(event) => setTerm(event.target.value)}
          placeholder="Tìm trong project"
          maxLength={200}
          allowClear
          aria-label="Từ khóa tìm kiếm"
        />
        <div className="dwp-files-search-row">
          <Select<FileSearchMode>
            value={mode}
            onChange={setMode}
            aria-label="Kiểu tìm kiếm"
            options={[
              { value: 'name', label: 'Theo tên file' },
              { value: 'content', label: 'Theo nội dung' },
            ]}
          />
          <Button
            htmlType="submit"
            type="primary"
            icon={<SearchOutlined aria-hidden="true" />}
            loading={search.isFetching}
          >
            Tìm
          </Button>
          {submitted ? (
            <Button
              onClick={() => {
                setSubmitted(null);
                setTerm('');
              }}
            >
              Xóa kết quả
            </Button>
          ) : null}
        </div>
        <Checkbox
          checked={includeIgnored}
          onChange={(event) => setIncludeIgnored(event.target.checked)}
        >
          Gồm .git và node_modules
        </Checkbox>
      </form>

      {submitted ? (
        <div aria-live="polite" className="dwp-files-results">
          <Typography.Title level={3} className="dwp-exec-heading">
            Kết quả cho “{submitted.query}”{submitted.path ? ` trong ${submitted.path}` : ''}
          </Typography.Title>
          {search.isPending && search.isFetching ? (
            <LoadingState label="Đang tìm" />
          ) : search.isError ? (
            <ErrorState
              title="Tìm kiếm thất bại"
              description={describeFileError(search.error).description}
              onRetry={() => void search.refetch()}
            />
          ) : search.data ? (
            <>
              <Typography.Text type="secondary">
                {describeSearch(search.data, submitted.maxResults ?? MAX_RESULTS)}
              </Typography.Text>
              {search.data.matches.length === 0 ? (
                <EmptyState compact title="Không có kết quả" />
              ) : (
                <ul className="dwp-exec-list" aria-label="Kết quả tìm kiếm">
                  {search.data.matches.map((match, index) => (
                    <li key={`${match.path}:${match.line ?? 0}:${index}`} className="dwp-exec-row">
                      <div className="dwp-exec-row-main">
                        <Button
                          type="link"
                          className="dwp-exec-link"
                          onClick={() => onOpenFile(match.path, match.line)}
                          aria-label={`${match.path}${match.line ? `:${match.line}` : ''} (mở file${match.line ? ` tại dòng ${match.line}` : ''})`}
                        >
                          {match.path}
                          {match.line ? `:${match.line}` : ''}
                        </Button>
                        {match.preview ? (
                          <code className="dwp-files-preview">{match.preview}</code>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : null}
        </div>
      ) : null}

      <nav aria-label="Đường dẫn thư mục" className="dwp-files-crumbs">
        {crumbs.map((crumb, index) => (
          <span key={crumb.path} className="dwp-files-crumb">
            {index > 0 ? <span aria-hidden="true">/</span> : null}
            {index === crumbs.length - 1 ? (
              <span aria-current="location">{crumb.name}</span>
            ) : (
              <Button type="link" size="small" onClick={() => onDirectory(crumb.path)}>
                {crumb.name}
              </Button>
            )}
          </span>
        ))}
      </nav>

      {listing.isPending ? (
        <LoadingState label="Đang tải thư mục" />
      ) : listing.isError ? (
        <ErrorState
          title={describeFileError(listing.error).title}
          description={describeFileError(listing.error).description}
          onRetry={() => void listing.refetch()}
        />
      ) : entries.length === 0 ? (
        <EmptyState compact title="Thư mục trống" description="Chưa có file hay thư mục con nào." />
      ) : (
        <>
          <ul className="dwp-files-list" aria-label={`Nội dung ${directory || projectName}`}>
            {entries.map((entry) => {
              const access = entryAccess(entry);
              const icon =
                access.kind === 'directory' ? (
                  <FolderOutlined aria-hidden="true" />
                ) : access.kind === 'file' ? (
                  <FileOutlined aria-hidden="true" />
                ) : (
                  <LockOutlined aria-hidden="true" />
                );
              return (
                <li
                  key={entry.path}
                  className={`dwp-files-entry${selectedPath === entry.path ? ' is-selected' : ''}`}
                  data-entry-kind={access.kind}
                >
                  {access.openable ? (
                    <Button
                      type="text"
                      className="dwp-files-entry-button"
                      icon={icon}
                      aria-current={selectedPath === entry.path ? 'true' : undefined}
                      onClick={() =>
                        access.kind === 'directory'
                          ? onDirectory(entry.path)
                          : onOpenFile(entry.path)
                      }
                    >
                      <span className="dwp-files-entry-name">
                        {entry.name}
                        {access.kind === 'directory' ? '/' : ''}
                      </span>
                    </Button>
                  ) : (
                    <span className="dwp-files-entry-blocked">
                      {icon}
                      <span className="dwp-files-entry-name">
                        {entry.name}
                        {entry.linkTarget ? ` → ${entry.linkTarget}` : ''}
                      </span>
                    </span>
                  )}
                  <span className="dwp-files-entry-meta">
                    {access.kind === 'file' ? formatSize(entry.size) : null}
                    {access.note ? (
                      <span className="dwp-files-tag">
                        <FolderOpenOutlined aria-hidden="true" /> {access.note}
                      </span>
                    ) : null}
                  </span>
                  {access.reason ? (
                    <span className="dwp-files-entry-reason" data-blocked="true">
                      {access.reason}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {listing.data?.truncated ? (
            <Alert
              type="info"
              showIcon
              title="Thư mục có nhiều mục hơn danh sách hiển thị"
              description="Dùng tìm kiếm theo tên để tới mục không thấy ở đây."
            />
          ) : null}
        </>
      )}

      <form
        className="dwp-files-newfile"
        aria-label="Tạo file mới"
        onSubmit={(event) => {
          event.preventDefault();
          submitNewFile();
        }}
      >
        <label htmlFor="new-file-path" className="dwp-files-newfile-label">
          Tạo file mới trong {directory || projectName}
        </label>
        <div className="dwp-files-search-row">
          <Input
            id="new-file-path"
            value={newPath}
            onChange={(event) => {
              setNewPath(event.target.value);
              setNewPathError(null);
            }}
            placeholder="ten-file.txt"
            status={newPathError ? 'error' : ''}
            aria-invalid={newPathError ? true : undefined}
            aria-describedby={newPathError ? 'new-file-error' : undefined}
          />
          <Button htmlType="submit" icon={<FileAddOutlined aria-hidden="true" />}>
            Tạo
          </Button>
        </div>
        {newPathError ? (
          <Typography.Text type="danger" id="new-file-error" role="alert">
            {newPathError}
          </Typography.Text>
        ) : null}
      </form>
      <Typography.Text type="secondary" className="dwp-files-hint">
        {baseName(directory) ? `Đang ở: ${directory}. ` : ''}Thư mục .git hiển thị để xem, không ghi
        được.
      </Typography.Text>
    </section>
  );
}
