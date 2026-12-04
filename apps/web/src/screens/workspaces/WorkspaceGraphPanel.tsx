import { ArrowDownOutlined } from '@ant-design/icons';
import { Typography } from 'antd';
import type { WorkspaceGraphDto, WorkspaceMemberDto } from '@dwp/contracts';
import { EmptyState } from '../../design-system';
import { useT } from '../../i18n';
import { dependenciesOf, groupByLayer, layerTitle, stopOrderText } from './workspace-model';

/**
 * Dependency graph as start layers (dependencies first). Every dependency is spelled out in words
 * with an arrow icon, so the structure never depends on lines or color.
 */
export function WorkspaceGraphPanel({
  members,
  graph,
  labelOf,
}: {
  members: readonly WorkspaceMemberDto[];
  graph: WorkspaceGraphDto;
  labelOf: (memberId: string) => string;
}) {
  const { t } = useT();
  const groups = groupByLayer(members, graph.layers, (member) => member.id);
  return (
    <section className="dwp-exec-panel" aria-labelledby="graph-heading">
      <Typography.Title level={2} id="graph-heading" className="dwp-exec-heading">
        {t('ws.graph.heading')}
      </Typography.Title>
      <Typography.Text type="secondary">{t('ws.graph.intro')}</Typography.Text>
      {members.length === 0 ? (
        <EmptyState compact title={t('ws.graph.empty')} description={t('ws.graph.emptyHint')} />
      ) : (
        <>
          <ol className="dwp-ws-layers" aria-label={t('ws.graph.layersAria')}>
            {groups.map((group) => (
              <li key={group.index} className="dwp-ws-layer">
                <Typography.Title level={3} className="dwp-ws-layer-title">
                  {layerTitle(group.index, groups.length)}
                </Typography.Title>
                <ul
                  className="dwp-ws-layer-members"
                  aria-label={t('ws.graph.layerMembersAria', { n: group.index + 1 })}
                >
                  {group.items.map((member) => {
                    const deps = dependenciesOf(member.id, graph.dependencies);
                    return (
                      <li key={member.id} className="dwp-ws-layer-member">
                        <strong>{labelOf(member.id)}</strong>
                        <span className="dwp-ws-deps">
                          {deps.length > 0 ? (
                            <>
                              <ArrowDownOutlined aria-hidden="true" /> {t('ws.graph.dependsOn')}{' '}
                              {deps.map(labelOf).join(', ')}
                            </>
                          ) : (
                            t('ws.graph.noDeps')
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ol>
          <Typography.Text type="secondary">
            {t('ws.graph.stopOrder', { order: stopOrderText(graph.stopOrder, labelOf) })}
          </Typography.Text>
        </>
      )}
    </section>
  );
}
