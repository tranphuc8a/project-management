import { useEffect, useRef, useState } from 'react';
import { HolderOutlined, PlusOutlined } from '@ant-design/icons';
import { Button, Select, type GetRef } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { listActions, listProjects, projectKeys } from '../../../../api/projects';
import { useT } from '../../../../i18n';
import { memberLabel } from '../../workspace-model';
import { writePaletteItem, type PaletteItem } from './edit-canvas';
import type { GraphEditor } from './use-graph-editor';

type SelectRef = GetRef<typeof Select>;

/** The projects of the system for the palette and the node panel (one shared query). */
export function useProjectOptions() {
  return useQuery({
    queryKey: projectKeys.list({ includeArchived: false, limit: 200 }),
    queryFn: () => listProjects({ includeArchived: false, limit: 200 }),
  });
}

/**
 * Adds a member to the draft: choose a project (and an action), press Add. Keyboard only: Tab to
 * the fields, Enter on the button (the N key of the canvas focuses the project field).
 */
export function EditPalette({
  editor,
  disabled,
}: {
  editor: Pick<GraphEditor, 'addMember' | 'paletteFocus'>;
  disabled: boolean;
}) {
  const { t } = useT();
  const [projectId, setProjectId] = useState<string | null>(null);
  const [actionId, setActionId] = useState<string | null>(null);
  const projectRef = useRef<SelectRef>(null);
  const projects = useProjectOptions();
  const actions = useQuery({
    queryKey: projectKeys.actions(projectId ?? ''),
    queryFn: () => listActions(projectId ?? ''),
    enabled: Boolean(projectId),
  });

  useEffect(() => {
    const focus = () => projectRef.current?.focus();
    editor.paletteFocus.current = focus;
    return () => {
      editor.paletteFocus.current = null;
    };
  }, [editor.paletteFocus]);

  /** The chosen project (and action) as a palette item, or null while no project is chosen. */
  const chosen = (): PaletteItem | null => {
    if (!projectId) return null;
    const project = (projects.data?.data ?? []).find((item) => item.id === projectId);
    const action = (actions.data ?? []).find((item) => item.id === actionId);
    return {
      projectId,
      actionId: actionId ?? null,
      defaultName: memberLabel({
        projectId,
        projectName: project?.name,
        actionId: actionId ?? null,
        actionName: action?.name,
      }),
    };
  };
  const add = () => {
    const item = chosen();
    if (!item) return;
    editor.addMember(item);
    setActionId(null);
  };
  // Drag is the pointer shortcut for "Add"; the button and the N key stay the way without a mouse.
  const draggable = !disabled && projectId !== null;

  return (
    <section
      className="dwp-dag-palette"
      aria-label={t('wsdag.edit.palette.title')}
      data-testid="dag-palette"
    >
      <label className="dwp-dag-field">
        <span>{t('wsdag.edit.palette.project')}</span>
        <Select
          ref={projectRef}
          className="dwp-ws-select"
          value={projectId}
          disabled={disabled}
          loading={projects.isPending}
          placeholder={t('wsdag.edit.palette.projectPlaceholder')}
          showSearch={{ optionFilterProp: 'label' }}
          options={(projects.data?.data ?? []).map((project) => ({
            value: project.id,
            label: project.name,
          }))}
          onChange={(value: string) => {
            setProjectId(value);
            setActionId(null);
          }}
          data-testid="dag-palette-project"
        />
      </label>
      <label className="dwp-dag-field">
        <span>{t('wsdag.edit.palette.action')}</span>
        <Select
          className="dwp-ws-select"
          value={actionId}
          allowClear
          disabled={disabled || !projectId}
          loading={actions.isFetching}
          placeholder={t('wsdag.edit.palette.actionPlaceholder')}
          options={(actions.data ?? []).map((action) => ({ value: action.id, label: action.name }))}
          onChange={(value: string | null | undefined) => setActionId(value ?? null)}
          data-testid="dag-palette-action"
        />
      </label>
      <Button
        icon={<PlusOutlined aria-hidden="true" />}
        disabled={disabled || !projectId}
        onClick={add}
        data-testid="dag-palette-add"
      >
        {t('wsdag.edit.palette.add')}
      </Button>
      <span
        className="dwp-dag-palette-chip"
        draggable={draggable}
        aria-hidden="true"
        data-disabled={draggable ? undefined : 'true'}
        data-testid="dag-palette-chip"
        onDragStart={(event) => {
          const item = chosen();
          if (!item) return event.preventDefault();
          writePaletteItem(event.dataTransfer, item);
        }}
      >
        <HolderOutlined aria-hidden="true" />
        {t('wsdag.edit.palette.drag')}
      </span>
      <p className="dwp-dag-detail-hint">{t('wsdag.edit.palette.hint')}</p>
    </section>
  );
}
