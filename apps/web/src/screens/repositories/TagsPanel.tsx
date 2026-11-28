import { useState } from 'react';
import { Button, Checkbox, Input, Popconfirm, Select, Tag, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { gitKeys, listGitRemotes } from '../../api/git';
import { createGitTag, deleteGitTag, listGitTags, pushGitTag } from '../../api/repos';
import { EmptyState, ErrorState, LoadingState } from '../../design-system';
import { describeGitError } from './git-model';
import { Field } from './RepoField';
import {
  buildTagRequest,
  formatTagTime,
  repoTarget,
  tagKindLabel,
  validateTagForm,
  type TagForm,
} from './repo-model';
import type { GitActions } from './useGitAction';
import './repositories.css';

const emptyForm: TagForm = { name: '', ref: '', message: '', annotated: false };

/** Tags: create (lightweight or annotated), delete locally, push one tag to a chosen remote. */
export function TagsPanel({ repoId, actions }: { repoId: string; actions: GitActions }) {
  const target = repoTarget(repoId);
  const tags = useQuery({ queryKey: gitKeys.tags(target), queryFn: () => listGitTags(repoId) });
  const remotes = useQuery({
    queryKey: gitKeys.remotes(target),
    queryFn: () => listGitRemotes(target),
  });
  const [form, setForm] = useState<TagForm>(emptyForm);
  const [touched, setTouched] = useState(false);
  const [pushRemote, setPushRemote] = useState<string | null>(null);

  const errors = validateTagForm(form);
  const shown = touched ? errors : {};
  const exists = (tags.data ?? []).some((tag) => tag.name === form.name.trim());
  const set = <K extends keyof TagForm>(key: K, value: TagForm[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const create = async () => {
    setTouched(true);
    if (Object.keys(errors).length > 0 || exists) return;
    const done = await actions.run('tag-create', () => createGitTag(repoId, buildTagRequest(form)));
    if (done) {
      setForm(emptyForm);
      setTouched(false);
    }
  };

  return (
    <div className="dwp-git-tab">
      <form
        className="dwp-git-create"
        aria-label="Tạo tag"
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <Typography.Title level={3} className="dwp-git-group-title">
          Tạo tag
        </Typography.Title>
        <div className="dwp-repo-form-pair">
          <Field
            id="tag-name"
            label="Tên tag"
            required
            error={shown.name ?? (touched && exists ? 'Đã có tag tên này.' : undefined)}
          >
            {(aria) => (
              <Input
                {...aria}
                value={form.name}
                maxLength={255}
                spellCheck={false}
                placeholder="v1.2.0"
                onChange={(event) => set('name', event.target.value)}
              />
            )}
          </Field>
          <Field
            id="tag-ref"
            label="Tại (tùy chọn)"
            error={shown.ref}
            help="Commit, nhánh hoặc tag; để trống là HEAD."
          >
            {(aria) => (
              <Input
                {...aria}
                value={form.ref}
                maxLength={255}
                spellCheck={false}
                onChange={(event) => set('ref', event.target.value)}
              />
            )}
          </Field>
        </div>
        <Checkbox
          checked={form.annotated}
          onChange={(event) => set('annotated', event.target.checked)}
        >
          Tag annotated (có thông điệp, người tạo và ngày)
        </Checkbox>
        {form.annotated ? (
          <Field id="tag-message" label="Thông điệp" required error={shown.message}>
            {(aria) => (
              <Input.TextArea
                {...aria}
                rows={2}
                maxLength={10000}
                value={form.message}
                onChange={(event) => set('message', event.target.value)}
              />
            )}
          </Field>
        ) : null}
        <div className="dwp-project-form-row">
          <Button
            type="primary"
            htmlType="submit"
            disabled={actions.busy}
            loading={actions.pending === 'tag-create'}
          >
            Tạo tag
          </Button>
        </div>
      </form>

      <div className="dwp-project-form-row">
        <Typography.Title level={3} className="dwp-git-group-title" id="git-tags">
          Tag ({tags.data?.length ?? 0})
        </Typography.Title>
        <span className="dwp-projects-toolbar-spacer" />
        <label htmlFor="tag-push-remote" className="dwp-git-label">
          Remote để push tag
        </label>
        <Select
          id="tag-push-remote"
          className="dwp-git-select"
          placeholder="Chọn remote"
          value={pushRemote}
          options={(remotes.data ?? []).map((remote) => ({
            value: remote.name,
            label: remote.name,
          }))}
          onChange={(value: string) => setPushRemote(value)}
        />
      </div>
      {tags.isPending ? (
        <LoadingState label="Đang tải tag" />
      ) : tags.isError ? (
        <ErrorState
          title="Không tải được danh sách tag"
          description={describeGitError(tags.error).description}
          onRetry={() => void tags.refetch()}
        />
      ) : tags.data.length === 0 ? (
        <EmptyState
          compact
          title="Chưa có tag nào"
          description="Tạo tag để đánh dấu một phiên bản."
        />
      ) : (
        <ul className="dwp-git-branches" aria-labelledby="git-tags">
          {tags.data.map((tag) => (
            <li key={tag.name} className="dwp-git-branch">
              <span className="dwp-git-branch-name">
                <code>{tag.name}</code>
                <Tag>{tagKindLabel(tag)}</Tag>
              </span>
              <span className="dwp-pp-meta">
                {tag.targetSha.slice(0, 7)}
                {tag.subject ? ` · ${tag.subject}` : ''} · {formatTagTime(tag.taggedAt)}
              </span>
              <span className="dwp-pp-actions">
                <Button
                  size="small"
                  disabled={actions.busy || pushRemote === null}
                  aria-label={`Push tag ${tag.name}`}
                  title={pushRemote === null ? 'Chọn remote để push tag' : undefined}
                  onClick={() =>
                    pushRemote &&
                    void actions.run('tag-push', () => pushGitTag(repoId, pushRemote, tag.name))
                  }
                >
                  Push
                </Button>
                <Popconfirm
                  title={`Xóa tag ${tag.name}?`}
                  description="Chỉ xóa tag trong repository này. Tag đã push lên remote không bị xóa."
                  okText="Xóa tag"
                  cancelText="Giữ lại"
                  onConfirm={() =>
                    void actions.run('tag-delete', () => deleteGitTag(repoId, tag.name))
                  }
                >
                  <Button
                    size="small"
                    danger
                    disabled={actions.busy}
                    aria-label={`Xóa tag ${tag.name}`}
                  >
                    Xóa
                  </Button>
                </Popconfirm>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
