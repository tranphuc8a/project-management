import { useCallback, useEffect, useRef } from 'react';
import { App as AntdApp, Button, Dropdown, type MenuProps } from 'antd';
import { GlobalOutlined } from '@ant-design/icons';
import { useT } from '../../i18n';
import { copyText } from '../../design-system/clipboard';
import { parseSafeUrl, type Endpoint, type EndpointKind } from './output-links';

/**
 * The single place that opens a URL taken from program output: it re-validates the text with
 * `parseSafeUrl`, asks first when the host is not this machine, and never opens by itself.
 */
export function useOpenLink(): (raw: string) => void {
  const { t } = useT();
  const { modal, message } = AntdApp.useApp();
  return useCallback(
    (raw: string) => {
      const url = parseSafeUrl(raw);
      if (!url) {
        void message.warning(t('exec.out.open.refused'));
        return;
      }
      const open = () => {
        window.open(url.href, '_blank', 'noopener,noreferrer');
      };
      if (url.loopback) {
        open();
        return;
      }
      modal.confirm({
        title: t('exec.out.open.externalTitle'),
        content: t('exec.out.open.externalBody', { host: url.host }),
        okText: t('exec.out.open.externalOk'),
        cancelText: t('exec.out.open.externalCancel'),
        onOk: open,
      });
    },
    [modal, message, t],
  );
}

const KIND_ORDER: EndpointKind[] = ['app', 'docs', 'port', 'hint'];

type Props = {
  endpoints: readonly Endpoint[];
  onAnnounce: (text: string) => void;
};

/**
 * "Open ▾": web app, Swagger/API docs, other listening ports and framework suggestions of this
 * execution. A running server is listed with its address; once the execution is over the addresses
 * stay as text with a copy action only, because nothing answers there any more.
 */
export function OpenAppMenu({ endpoints, onAnnounce }: Props) {
  const { t } = useT();
  const { message } = AntdApp.useApp();
  const openLink = useOpenLink();

  // Tell screen-reader users once when a server becomes reachable.
  const announced = useRef(new Set<string>());
  useEffect(() => {
    for (const endpoint of endpoints) {
      if (endpoint.status !== 'listening' || endpoint.kind === 'hint') continue;
      if (announced.current.has(endpoint.key)) continue;
      announced.current.add(endpoint.key);
      onAnnounce(t('exec.out.open.announce', { url: endpoint.url.href }));
    }
  }, [endpoints, onAnnounce, t]);

  if (endpoints.length === 0) return null;

  const copy = async (endpoint: Endpoint) => {
    const ok = await copyText(endpoint.url.href);
    if (ok) void message.success(t('exec.out.open.copied', { url: endpoint.url.href }));
    else void message.warning(t('exec.out.open.copyFailed'));
  };

  const label = (endpoint: Endpoint) => {
    const notes = [t(`exec.out.open.status.${endpoint.status}`)];
    if (endpoint.protocolUnknown) notes.push(t('exec.out.open.unknownProto'));
    if (endpoint.configured) notes.push(t('exec.out.open.configured'));
    if (endpoint.external) notes.push(t('exec.out.open.external'));
    return `${t(`exec.out.open.kind.${endpoint.kind}`)}: ${endpoint.url.href} (${notes.join(', ')})`;
  };

  const sorted = [...endpoints].sort(
    (a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind),
  );
  const items: MenuProps['items'] = sorted.map((endpoint) => ({
    key: endpoint.key,
    type: 'group' as const,
    label: label(endpoint),
    children: [
      ...(endpoint.status === 'ended'
        ? []
        : [
            {
              key: `open|${endpoint.key}`,
              label: t('exec.out.open.open'),
              onClick: () => openLink(endpoint.url.href),
            },
          ]),
      {
        key: `copy|${endpoint.key}`,
        label: t('exec.out.open.copy'),
        onClick: () => void copy(endpoint),
      },
    ],
  }));

  return (
    <Dropdown trigger={['click']} menu={{ items }}>
      <Button
        size="small"
        icon={<GlobalOutlined aria-hidden="true" />}
        aria-label={t('exec.out.open.aria')}
      >
        {t('exec.out.open.label')}
      </Button>
    </Dropdown>
  );
}
