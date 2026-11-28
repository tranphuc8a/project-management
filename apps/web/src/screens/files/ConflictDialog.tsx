import { useState } from 'react';
import { Alert, Button, Checkbox, Modal, Typography } from 'antd';
import { useMutation } from '@tanstack/react-query';
import { readFile } from '../../api/files';
import { LoadingState } from '../../design-system';
import { formatTimestamp } from '../environments/env-model';
import {
  conflictKind,
  describeConflict,
  describeFileError,
  lineDiffSummary,
  shortEtag,
  splitLines,
  type ConflictInfo,
} from './files-model';

const PREVIEW_LINES = 200;

/**
 * Shown when a save is refused with 409: nothing was written. The user can look at the version on
 * disk, reload it (dropping their edit) or overwrite it after an explicit confirmation. One
 * dialog, no nesting: the overwrite confirmation is a checkbox in place.
 */
export function ConflictDialog({
  projectId,
  conflict,
  baseEtag,
  mine,
  saving,
  saveError,
  onReload,
  onOverwrite,
  onClose,
}: {
  projectId: string;
  conflict: ConflictInfo;
  /** Etag the edit started from (`null` when creating a new file). */
  baseEtag: string | null;
  mine: string;
  saving: boolean;
  saveError: string | null;
  onReload: () => void;
  onOverwrite: (etag: string | null) => void;
  onClose: () => void;
}) {
  const [confirmed, setConfirmed] = useState(false);
  const kind = conflictKind(conflict, baseEtag);
  const text = describeConflict(kind);
  const disk = useMutation({ mutationFn: () => readFile(projectId, conflict.path) });
  const summary = disk.data ? lineDiffSummary(mine, disk.data.content) : null;
  const overwriteLabel =
    kind === 'deleted' ? 'Tạo lại file với nội dung của tôi' : 'Ghi đè bằng bản của tôi';

  return (
    <Modal
      open
      title="Xung đột phiên bản file"
      onCancel={onClose}
      mask={{ closable: false }}
      footer={
        <>
          <Button onClick={onClose}>Đóng, tiếp tục sửa</Button>
          <Button onClick={onReload} disabled={kind === 'deleted'}>
            Tải lại từ đĩa (bỏ thay đổi của tôi)
          </Button>
          <Button
            type="primary"
            danger
            disabled={!confirmed}
            loading={saving}
            onClick={() => onOverwrite(conflict.currentEtag)}
          >
            {kind === 'deleted' ? 'Xác nhận tạo lại' : 'Xác nhận ghi đè'}
          </Button>
        </>
      }
    >
      <Alert type="warning" showIcon title={text.title} description={text.description} />
      <dl className="dwp-files-conflict-meta">
        <div>
          <dt>File</dt>
          <dd>
            <code>{conflict.path}</code>
          </dd>
        </div>
        <div>
          <dt>Bản trên đĩa</dt>
          <dd>
            {conflict.currentEtag
              ? `sửa lúc ${formatTimestamp(conflict.currentMtimeMs)} · etag ${shortEtag(conflict.currentEtag)}`
              : 'không còn'}
          </dd>
        </div>
      </dl>

      {conflict.currentEtag ? (
        <div className="dwp-files-conflict-view">
          <Button loading={disk.isPending} onClick={() => disk.mutate()}>
            Xem bản trên đĩa
          </Button>
          {disk.isPending ? <LoadingState label="Đang đọc bản trên đĩa" /> : null}
          {disk.isError ? (
            <Alert
              type="error"
              showIcon
              role="alert"
              title={describeFileError(disk.error).title}
              description={describeFileError(disk.error).description}
            />
          ) : null}
          {disk.data && summary ? (
            <>
              <Typography.Text role="status">
                {summary.same
                  ? 'Nội dung trên đĩa giống bản của bạn.'
                  : `So với bản của bạn: ${summary.added} dòng khác ở đĩa, ${summary.removed} dòng của bạn bị thay${
                      summary.firstChangedLine
                        ? `, khác biệt đầu tiên ở dòng ${summary.firstChangedLine}`
                        : ''
                    }.`}
              </Typography.Text>
              <pre
                className="dwp-files-disk-preview"
                tabIndex={0}
                aria-label="Nội dung bản trên đĩa"
              >
                {splitLines(disk.data.content).slice(0, PREVIEW_LINES).join('\n')}
                {splitLines(disk.data.content).length > PREVIEW_LINES
                  ? `\n… (còn ${splitLines(disk.data.content).length - PREVIEW_LINES} dòng)`
                  : ''}
              </pre>
            </>
          ) : null}
        </div>
      ) : null}

      <div className="dwp-files-conflict-confirm">
        <Checkbox checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)}>
          {kind === 'deleted'
            ? 'Tôi hiểu file sẽ được tạo lại bằng nội dung của tôi.'
            : 'Tôi hiểu bản trên đĩa sẽ bị thay bằng nội dung của tôi. Bản đó được sao lưu và khôi phục được ở mục Bản sao phục hồi.'}
        </Checkbox>
        <Typography.Text type="secondary" className="dwp-files-hint">
          {overwriteLabel}: ghi vẫn kèm phiên bản hiện tại trên đĩa nên không đè lên thay đổi mới
          hơn nữa.
        </Typography.Text>
      </div>
      {saveError ? <Alert type="error" showIcon role="alert" title={saveError} /> : null}
    </Modal>
  );
}
