import { useRef, useState, type ChangeEvent } from 'react';
import { App as AntdApp, Button, Dropdown } from 'antd';
import { DownOutlined, SwapOutlined } from '@ant-design/icons';
import { exportWorkspace } from '../../../../api/workspaces';
import { describeError, useT } from '../../../../i18n';
import { ImportDialog } from './ImportDialog';
import { downloadJson, exportFileName, readJsonFile, type ImportFile } from './portable-model';

/**
 * "Xuất / nhập" in the run bar: export saves the graph configuration (no history, no environment
 * values) as a JSON file; import reads a file and opens the review step, which creates a NEW
 * workspace only after the user confirms.
 */
export function PortableMenu({
  workspaceId,
  workspaceName,
}: {
  workspaceId: string;
  workspaceName: string;
}) {
  const { t } = useT();
  const { message } = AntdApp.useApp();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<{ key: number; file: ImportFile } | null>(null);
  const counter = useRef(0);

  const doExport = async () => {
    try {
      const file = await exportWorkspace(workspaceId);
      const fileName = exportFileName(workspaceName);
      downloadJson(fileName, file);
      void message.success(
        t('wsdag.portable.exportDone', { n: file.members.length, file: fileName }),
      );
    } catch (error) {
      void message.error(
        `${t('wsdag.portable.exportFailed')}: ${describeError(error).description}`,
      );
    }
  };

  const onFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = event.target.files?.[0];
    event.target.value = '';
    if (!chosen) return;
    const data = await readJsonFile(chosen);
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
      void message.error(t('wsdag.portable.import.badFile'));
      return;
    }
    counter.current += 1;
    setPicked({ key: counter.current, file: data as ImportFile });
  };

  return (
    <>
      <Dropdown
        trigger={['click']}
        menu={{
          items: [
            { key: 'export', label: t('wsdag.portable.export') },
            { key: 'import', label: t('wsdag.portable.import') },
          ],
          onClick: ({ key }) => {
            if (key === 'export') void doExport();
            else inputRef.current?.click();
          },
        }}
      >
        <Button
          ref={triggerRef}
          size="small"
          icon={<SwapOutlined aria-hidden="true" />}
          aria-label={t('wsdag.portable.menuAria')}
          aria-haspopup="menu"
        >
          {t('wsdag.portable.menu')} <DownOutlined aria-hidden="true" />
        </Button>
      </Dropdown>
      <input
        ref={inputRef}
        type="file"
        accept=".json,application/json"
        hidden
        aria-label={t('wsdag.portable.fileInput')}
        data-testid="dag-import-file"
        onChange={(event) => void onFile(event)}
      />
      {picked ? (
        <ImportDialog
          file={picked.file}
          fileKey={picked.key}
          onClose={() => {
            setPicked(null);
            // After the modal has given the focus back to wherever it likes.
            setTimeout(() => triggerRef.current?.focus(), 0);
          }}
        />
      ) : null}
    </>
  );
}
