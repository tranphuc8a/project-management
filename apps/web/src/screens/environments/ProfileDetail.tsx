import { useState } from 'react';
import { DeleteOutlined, DownloadOutlined, EditOutlined } from '@ant-design/icons';
import { Button, Tag, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import type { EnvProfileDto } from '@dwp/contracts';
import { envKeys, getEnvProfile } from '../../api/environments';
import { ErrorState, LoadingState } from '../../design-system';
import { cycleText } from './env-model';
import { DeleteProfileModal } from './DeleteProfileModal';
import { ExportDialog } from './ExportDialog';
import { HistoryList } from './HistoryList';
import { ProfileFormModal } from './ProfileFormModal';
import { VariablesEditor } from './VariablesEditor';
import './environments.css';

/** Detail of the selected profile: info, inheritance chain, variables, history, export. */
export function ProfileDetail({
  profileId,
  profiles,
  childCount,
  onDeleted,
}: {
  profileId: string;
  profiles: readonly EnvProfileDto[];
  childCount: number;
  onDeleted: () => void;
}) {
  const [dialog, setDialog] = useState<'edit' | 'delete' | 'export' | null>(null);
  const detail = useQuery({
    queryKey: envKeys.profile(profileId),
    queryFn: () => getEnvProfile(profileId),
  });
  const nameOf = (id: string) => profiles.find((profile) => profile.id === id)?.name ?? id;

  if (detail.isPending) return <LoadingState label="Đang tải profile" />;
  if (detail.isError) {
    return (
      <ErrorState
        title="Không tải được profile"
        description={detail.error.message}
        onRetry={() => void detail.refetch()}
      />
    );
  }
  const profile = detail.data;
  const listed = profiles.find((item) => item.id === profile.id) ?? profile;

  return (
    <div className="dwp-env-detail">
      <section className="dwp-env-section" aria-labelledby="env-profile-heading">
        <div className="dwp-project-form-row">
          <Typography.Title
            level={2}
            id="env-profile-heading"
            className="dwp-project-section-title"
          >
            {profile.name}
          </Typography.Title>
          <Tag>{profile.kind}</Tag>
          <span className="dwp-projects-toolbar-spacer" />
          <Button icon={<EditOutlined aria-hidden="true" />} onClick={() => setDialog('edit')}>
            Sửa
          </Button>
          <Button
            icon={<DownloadOutlined aria-hidden="true" />}
            onClick={() => setDialog('export')}
          >
            Xuất
          </Button>
          <Button
            danger
            icon={<DeleteOutlined aria-hidden="true" />}
            onClick={() => setDialog('delete')}
          >
            Xóa
          </Button>
        </div>
        {profile.description ? (
          <Typography.Paragraph type="secondary">{profile.description}</Typography.Paragraph>
        ) : null}
        <dl className="dwp-pp-facts">
          <dt>Kế thừa</dt>
          <dd>
            {profile.chain.length > 1
              ? `${cycleText(profile.chain, nameOf)} (từ gốc xuống profile này)`
              : 'Không kế thừa từ profile nào.'}
          </dd>
          <dt>File .env</dt>
          <dd>
            {profile.envFiles.length > 0
              ? profile.envFiles.map((file) => <code key={file}>{file} </code>)
              : 'Không có.'}
          </dd>
          <dt>Profile con</dt>
          <dd>{childCount > 0 ? `${childCount} profile kế thừa từ profile này` : 'Không có.'}</dd>
        </dl>
      </section>

      <VariablesEditor key={profile.id} profile={profile} />
      <HistoryList profileId={profile.id} />

      {dialog === 'edit' ? (
        <ProfileFormModal profiles={profiles} profile={listed} onClose={() => setDialog(null)} />
      ) : null}
      {dialog === 'delete' ? (
        <DeleteProfileModal
          profile={profile}
          childCount={childCount}
          onClose={() => setDialog(null)}
          onDeleted={onDeleted}
        />
      ) : null}
      {dialog === 'export' ? (
        <ExportDialog profile={profile} onClose={() => setDialog(null)} />
      ) : null}
    </div>
  );
}
