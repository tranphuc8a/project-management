import { useState } from 'react';
import { Button, Checkbox, Input, Popconfirm, Select, Tag, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { gitKeys, listGitRemotes } from '../../api/git';
import { createGitTag, deleteGitTag, listGitTags, pushGitTag } from '../../api/repos';
import { EmptyState, ErrorState, LoadingState } from '../../design-system';
import { useT } from '../../i18n';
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
  const { t } = useT();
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
        aria-label={t('rr.tg.create.title')}
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <Typography.Title level={3} className="dwp-git-group-title">
          {t('rr.tg.create.title')}
        </Typography.Title>
        <div className="dwp-repo-form-pair">
          <Field
            id="tag-name"
            label={t('rr.tg.create.name')}
            required
            error={shown.name ?? (touched && exists ? t('rr.tg.exists') : undefined)}
          >
            {(aria) => (
              <Input
                {...aria}
                value={form.name}
                maxLength={255}
                spellCheck={false}
                placeholder={'v1.2.0'}
                onChange={(event) => set('name', event.target.value)}
              />
            )}
          </Field>
          <Field
            id="tag-ref"
            label={t('rr.tg.create.ref')}
            error={shown.ref}
            help={t('rr.tg.create.refHelp')}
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
          {t('rr.tg.create.annotated')}
        </Checkbox>
        {form.annotated ? (
          <Field id="tag-message" label={t('rr.tg.create.message')} required error={shown.message}>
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
            {t('rr.tg.create.title')}
          </Button>
        </div>
      </form>

      <div className="dwp-project-form-row">
        <Typography.Title level={3} className="dwp-git-group-title" id="git-tags">
          {t('rr.tg.list.heading', { n: tags.data?.length ?? 0 })}
        </Typography.Title>
        <span className="dwp-projects-toolbar-spacer" />
        <label htmlFor="tag-push-remote" className="dwp-git-label">
          {t('rr.tg.list.pushRemote')}
        </label>
        <Select
          id="tag-push-remote"
          className="dwp-git-select"
          placeholder={t('rr.tg.list.pickRemote')}
          value={pushRemote}
          options={(remotes.data ?? []).map((remote) => ({
            value: remote.name,
            label: remote.name,
          }))}
          onChange={(value: string) => setPushRemote(value)}
        />
      </div>
      {tags.isPending ? (
        <LoadingState label={t('rr.tg.list.loading')} />
      ) : tags.isError ? (
        <ErrorState
          title={t('rr.tg.list.error')}
          description={describeGitError(tags.error).description}
          onRetry={() => void tags.refetch()}
        />
      ) : tags.data.length === 0 ? (
        <EmptyState
          compact
          title={t('rr.tg.list.empty.title')}
          description={t('rr.tg.list.empty.desc')}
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
                  aria-label={t('rr.tg.pushLabel', { name: tag.name })}
                  title={pushRemote === null ? t('rr.tg.pushNeedRemote') : undefined}
                  onClick={() =>
                    pushRemote &&
                    void actions.run('tag-push', () => pushGitTag(repoId, pushRemote, tag.name))
                  }
                >
                  {t('rr.tg.push')}
                </Button>
                <Popconfirm
                  title={t('rr.tg.del.title', { name: tag.name })}
                  description={t('rr.tg.del.desc')}
                  okText={t('rr.tg.del.ok')}
                  cancelText={t('rr.tg.del.keep')}
                  onConfirm={() =>
                    void actions.run('tag-delete', () => deleteGitTag(repoId, tag.name))
                  }
                >
                  <Button
                    size="small"
                    danger
                    disabled={actions.busy}
                    aria-label={t('rr.tg.del.label', { name: tag.name })}
                  >
                    {t('rr.tg.del.button')}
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
