import { useEffect, useRef, type ReactNode } from 'react';
import { Button, Dropdown, Input, Radio, Tooltip, type InputRef, type MenuProps } from 'antd';
import {
  AimOutlined,
  ClearOutlined,
  CloseOutlined,
  CopyOutlined,
  DownOutlined,
  DownloadOutlined,
  EllipsisOutlined,
  EnterOutlined,
  FilterOutlined,
  PauseOutlined,
  SearchOutlined,
  UpOutlined,
  VerticalAlignBottomOutlined,
} from '@ant-design/icons';
import type { OutputStreamDto } from '@dwp/contracts';
import { useT } from '../../i18n';
import { FILTER_LEVELS, type FilterLevel } from './output-lines';
import {
  isFilterActive,
  MAX_PATTERN_LENGTH,
  type OutputQuery,
  type PatternError,
  type StreamCounts,
} from './output-filter';

/** Glyphs, not words: they read the same in every language (the buttons carry real labels). */
const CASE_GLYPH = 'Aa';
const REGEX_GLYPH = '.*';
const INVERT_GLYPH = '!';

export type CopyKind = 'visible' | 'all' | 'selection';
export type DownloadKind = 'visible' | 'all';

export type ToolbarProps = {
  compact: boolean;
  toolbarStart?: ReactNode;
  toolbarEnd?: ReactNode;
  /** Controls placed right after the mode switch (the Terminal/Text switch). */
  modeSwitch?: ReactNode;
  /** The "open the app" menu, placed before the overflow menu. */
  openMenu?: ReactNode;
  query: OutputQuery;
  onQuery: (patch: Partial<OutputQuery>) => void;
  counts: StreamCounts;
  filterOpen: boolean;
  onFilterOpen: (open: boolean) => void;
  searchOpen: boolean;
  onSearchToggle: () => void;
  wrap: boolean;
  onWrap: (wrap: boolean) => void;
  /** The terminal always wraps at the column count. */
  wrapDisabled?: boolean;
  /** A pseudo-terminal merges stdout and stderr into stdout, so the channel filter is hidden. */
  hideChannel?: boolean;
  following: boolean;
  onToggleFollowing: () => void;
  focusButton?: { label: string; onClick: () => void } | null;
  onClear: () => void;
  canCopySelection: boolean;
  onCopy: (kind: CopyKind) => void;
  logUrl?: string | undefined;
  onDownload: (kind: DownloadKind) => void;
};

/** One row of controls; the filter and the search open as rows under it. */
export function OutputToolbar(props: ToolbarProps) {
  const { t } = useT();
  const { compact, query, counts, filterOpen, searchOpen, wrap, following, focusButton } = props;
  const filtering = isFilterActive(query);

  const followLabel = following ? t('exec.output.pause') : t('exec.output.resume');
  const follow = (
    <Button
      size="small"
      aria-pressed={!following}
      {...(compact ? { 'aria-label': followLabel } : {})}
      icon={
        following ? (
          <PauseOutlined aria-hidden="true" />
        ) : (
          <VerticalAlignBottomOutlined aria-hidden="true" />
        )
      }
      onClick={props.onToggleFollowing}
    >
      {compact ? null : followLabel}
    </Button>
  );

  const toggle = (
    label: string,
    icon: ReactNode,
    pressed: boolean,
    onClick: () => void,
    extra: { disabled?: boolean; hint?: string } = {},
  ) => {
    const button = (
      <Button
        size="small"
        aria-pressed={pressed}
        aria-label={label}
        type={pressed ? 'primary' : 'default'}
        disabled={extra.disabled === true}
        icon={icon}
        onClick={onClick}
      />
    );
    return (
      <Tooltip title={extra.hint ?? label}>
        <span className="dwp-output-tool">{button}</span>
      </Tooltip>
    );
  };

  const filterButton = (
    <Tooltip title={t('exec.out.filter.toggle')}>
      <Button
        size="small"
        aria-expanded={filterOpen}
        aria-label={t('exec.out.filter.toggle')}
        type={filtering && !filterOpen ? 'primary' : 'default'}
        ghost={filtering && !filterOpen}
        icon={<FilterOutlined aria-hidden="true" />}
        onClick={() => props.onFilterOpen(!filterOpen)}
      />
    </Tooltip>
  );
  const searchButton = (
    <Tooltip title={`${t('exec.out.search.toggle')} (Ctrl+Shift+S)`}>
      <Button
        size="small"
        aria-expanded={searchOpen}
        aria-label={t('exec.out.search.toggle')}
        type={searchOpen ? 'primary' : 'default'}
        icon={<SearchOutlined aria-hidden="true" />}
        onClick={props.onSearchToggle}
      />
    </Tooltip>
  );

  const copyItems: MenuProps['items'] = [
    { key: 'visible', label: t('exec.out.copy.visible') },
    { key: 'all', label: t('exec.out.copy.all') },
    ...(props.canCopySelection ? [{ key: 'selection', label: t('exec.out.copy.selection') }] : []),
  ];
  const downloadItems: MenuProps['items'] = [
    ...(props.logUrl
      ? [
          {
            key: 'raw',
            label: (
              <a href={props.logUrl} download>
                {t('exec.out.download.raw')}
              </a>
            ),
          },
        ]
      : []),
    { key: 'visible', label: t('exec.out.download.visible') },
    { key: 'all', label: t('exec.out.download.all') },
  ];

  const copyMenu = (
    <Dropdown
      trigger={['click']}
      menu={{ items: copyItems, onClick: ({ key }) => props.onCopy(key as CopyKind) }}
    >
      <Button
        size="small"
        icon={<CopyOutlined aria-hidden="true" />}
        aria-label={t('exec.out.copy.label')}
      >
        {compact ? null : t('exec.out.copy.label')}
      </Button>
    </Dropdown>
  );
  const clearButton = (
    <Tooltip title={t('exec.out.clear.hint')}>
      <Button
        size="small"
        icon={<ClearOutlined aria-hidden="true" />}
        aria-label={t('exec.out.clear.label')}
        onClick={props.onClear}
      >
        {compact ? null : t('exec.out.clear.label')}
      </Button>
    </Tooltip>
  );
  const downloadMenu = (
    <Dropdown
      trigger={['click']}
      menu={{
        items: downloadItems,
        onClick: ({ key }) => {
          if (key === 'visible' || key === 'all') props.onDownload(key);
        },
      }}
    >
      <Button
        size="small"
        icon={<DownloadOutlined aria-hidden="true" />}
        aria-label={t('exec.out.download.label')}
      >
        {compact ? null : t('exec.out.download.label')}
      </Button>
    </Dropdown>
  );

  // Compact hosts (the bottom panel) keep one thin row: the less frequent actions live in "⋯".
  const overflow: MenuProps = {
    items: [
      {
        key: 'wrap',
        label: props.wrapDisabled ? t('exec.out.wrapTerminal') : t('exec.out.wrap'),
        disabled: props.wrapDisabled === true,
        icon: wrap && !props.wrapDisabled ? <EnterOutlined aria-hidden="true" /> : undefined,
      },
      { key: 'copy-visible', label: t('exec.out.copy.visible') },
      { key: 'copy-all', label: t('exec.out.copy.all') },
      ...(props.canCopySelection
        ? [{ key: 'copy-selection', label: t('exec.out.copy.selection') }]
        : []),
      { key: 'clear', label: t('exec.out.clear.label') },
      ...(props.logUrl
        ? [
            {
              key: 'raw',
              label: (
                <a href={props.logUrl} download>
                  {t('exec.out.download.raw')}
                </a>
              ),
            },
          ]
        : []),
      { key: 'download-visible', label: t('exec.out.download.visible') },
      { key: 'download-all', label: t('exec.out.download.all') },
    ],
    onClick: ({ key }) => {
      if (key === 'wrap') props.onWrap(!wrap);
      else if (key === 'clear') props.onClear();
      else if (key === 'copy-visible') props.onCopy('visible');
      else if (key === 'copy-all') props.onCopy('all');
      else if (key === 'copy-selection') props.onCopy('selection');
      else if (key === 'download-visible') props.onDownload('visible');
      else if (key === 'download-all') props.onDownload('all');
    },
  };

  return (
    <>
      <div
        className="dwp-output-toolbar"
        data-compact={compact || undefined}
        role="toolbar"
        aria-label={t('exec.out.toolbar')}
      >
        {props.toolbarStart}
        {props.modeSwitch}
        {props.hideChannel ? null : (
          <div role="group" aria-label={t('exec.output.channelGroup')}>
            <Radio.Group
              size="small"
              optionType="button"
              buttonStyle="solid"
              value={query.stream}
              onChange={(event) =>
                props.onQuery({ stream: event.target.value as 'all' | OutputStreamDto })
              }
              options={[
                {
                  value: 'all',
                  label: compact
                    ? t('exec.output.all')
                    : t('exec.output.allCount', { n: counts.stdout + counts.stderr }),
                },
                { value: 'stdout', label: compact ? 'stdout' : `stdout (${counts.stdout})` },
                { value: 'stderr', label: compact ? 'stderr' : `stderr (${counts.stderr})` },
              ]}
            />
          </div>
        )}
        {filterButton}
        {searchButton}
        <span className="dwp-projects-toolbar-spacer" />
        {focusButton ? (
          <Button
            size="small"
            icon={<AimOutlined aria-hidden="true" />}
            onClick={focusButton.onClick}
          >
            {focusButton.label}
          </Button>
        ) : null}
        {compact
          ? null
          : toggle(
              t('exec.out.wrap'),
              <EnterOutlined aria-hidden="true" />,
              wrap && !props.wrapDisabled,
              () => props.onWrap(!wrap),
              {
                disabled: props.wrapDisabled === true,
                hint: props.wrapDisabled ? t('exec.out.wrapTerminal') : t('exec.out.wrap'),
              },
            )}
        {compact ? <Tooltip title={followLabel}>{follow}</Tooltip> : follow}
        {compact ? null : copyMenu}
        {compact ? null : clearButton}
        {compact ? null : downloadMenu}
        {props.openMenu}
        {compact ? (
          <Dropdown trigger={['click']} menu={overflow}>
            <Button
              size="small"
              icon={<EllipsisOutlined aria-hidden="true" />}
              aria-label={t('exec.out.more')}
            />
          </Dropdown>
        ) : null}
        {props.toolbarEnd}
      </div>
    </>
  );
}

// --- filter row ---------------------------------------------------------------------------------

export type FilterBarProps = Pick<ToolbarProps, 'query' | 'onQuery'> & {
  error: PatternError | null;
  shown: number;
  total: number;
};

export function FilterBar(props: FilterBarProps) {
  const { t } = useT();
  const { query, onQuery, error, shown, total } = props;
  const filtering = isFilterActive(query);
  const toggleLevel = (level: FilterLevel) => {
    const next = new Set(query.levels);
    if (next.has(level)) next.delete(level);
    else next.add(level);
    onQuery({ levels: next });
  };
  const pressed = (on: boolean) => ({ type: on ? ('primary' as const) : ('default' as const) });
  return (
    <div className="dwp-output-subbar" role="group" aria-label={t('exec.out.filter.region')}>
      <div role="group" aria-label={t('exec.out.filter.levels')} className="dwp-output-levels">
        {FILTER_LEVELS.map((level) => (
          <Button
            key={level}
            size="small"
            aria-pressed={query.levels.has(level)}
            {...pressed(query.levels.has(level))}
            onClick={() => toggleLevel(level)}
          >
            {t(`exec.out.level.${level}`)}
          </Button>
        ))}
      </div>
      <Input
        size="small"
        allowClear
        className="dwp-output-filter-input"
        value={query.text}
        maxLength={MAX_PATTERN_LENGTH + 20}
        aria-label={t('exec.out.filter.text')}
        aria-invalid={error ? true : undefined}
        placeholder={t('exec.out.filter.placeholder')}
        prefix={<FilterOutlined aria-hidden="true" />}
        onChange={(event) => onQuery({ text: event.target.value })}
      />
      <Tooltip title={t('exec.out.filter.regex')}>
        <Button
          size="small"
          aria-pressed={query.regex}
          aria-label={t('exec.out.filter.regex')}
          {...pressed(query.regex)}
          onClick={() => onQuery({ regex: !query.regex })}
        >
          {REGEX_GLYPH}
        </Button>
      </Tooltip>
      <Tooltip title={t('exec.out.filter.case')}>
        <Button
          size="small"
          aria-pressed={query.caseSensitive}
          aria-label={t('exec.out.filter.case')}
          {...pressed(query.caseSensitive)}
          onClick={() => onQuery({ caseSensitive: !query.caseSensitive })}
        >
          {CASE_GLYPH}
        </Button>
      </Tooltip>
      <Tooltip title={t('exec.out.filter.invert')}>
        <Button
          size="small"
          aria-pressed={query.invert}
          aria-label={t('exec.out.filter.invert')}
          {...pressed(query.invert)}
          onClick={() => onQuery({ invert: !query.invert })}
        >
          {INVERT_GLYPH}
        </Button>
      </Tooltip>
      <span className="dwp-output-count" role="status">
        {t('exec.out.filter.count', { shown, total })}
      </span>
      {filtering ? (
        <Button
          size="small"
          type="link"
          onClick={() =>
            onQuery({
              stream: 'all',
              levels: new Set(),
              text: '',
              regex: false,
              caseSensitive: false,
              invert: false,
            })
          }
        >
          {t('exec.out.filter.clear')}
        </Button>
      ) : null}
      {error ? (
        <span className="dwp-output-filter-error" role="alert">
          {error === 'invalid'
            ? t('exec.out.filter.err.invalid')
            : error === 'tooLong'
              ? t('exec.out.filter.err.tooLong', { max: MAX_PATTERN_LENGTH })
              : t('exec.out.filter.err.unsafe')}
        </span>
      ) : null}
    </div>
  );
}

// --- search row ---------------------------------------------------------------------------------

export type SearchBarProps = {
  text: string;
  regex: boolean;
  caseSensitive: boolean;
  onChange: (patch: { text?: string; regex?: boolean; caseSensitive?: boolean }) => void;
  /** 1-based index of the current match, 0 when none. */
  index: number;
  count: number;
  capped: boolean;
  error: PatternError | null;
  /** Searching only what is rendered (older rows are not searched). */
  partial: boolean;
  onStep: (direction: 1 | -1) => void;
  onClose: () => void;
};

export function SearchBar(props: SearchBarProps) {
  const { t } = useT();
  const input = useRef<InputRef>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  const result =
    props.text === ''
      ? ''
      : props.error
        ? t(
            props.error === 'invalid'
              ? 'exec.out.filter.err.invalid'
              : props.error === 'tooLong'
                ? 'exec.out.filter.err.tooLong'
                : 'exec.out.filter.err.unsafe',
            { max: MAX_PATTERN_LENGTH },
          )
        : props.count === 0
          ? t('exec.out.search.none')
          : t(props.capped ? 'exec.out.search.resultCapped' : 'exec.out.search.result', {
              index: props.index,
              count: props.count,
            });
  const pressed = (on: boolean) => ({ type: on ? ('primary' as const) : ('default' as const) });
  return (
    <div className="dwp-output-subbar" role="search" aria-label={t('exec.out.search.region')}>
      <Input
        ref={input}
        size="small"
        className="dwp-output-filter-input"
        value={props.text}
        aria-label={t('exec.out.search.keyword')}
        placeholder={t('exec.out.search.placeholder')}
        prefix={<SearchOutlined aria-hidden="true" />}
        onChange={(event) => props.onChange({ text: event.target.value })}
        onPressEnter={(event) => props.onStep(event.shiftKey ? -1 : 1)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            props.onClose();
          }
        }}
      />
      <Button
        size="small"
        icon={<UpOutlined aria-hidden="true" />}
        aria-label={t('exec.out.search.prev')}
        onClick={() => props.onStep(-1)}
      />
      <Button
        size="small"
        icon={<DownOutlined aria-hidden="true" />}
        aria-label={t('exec.out.search.next')}
        onClick={() => props.onStep(1)}
      />
      <Tooltip title={t('exec.out.search.case')}>
        <Button
          size="small"
          aria-pressed={props.caseSensitive}
          aria-label={t('exec.out.search.case')}
          {...pressed(props.caseSensitive)}
          onClick={() => props.onChange({ caseSensitive: !props.caseSensitive })}
        >
          {CASE_GLYPH}
        </Button>
      </Tooltip>
      <Tooltip title={t('exec.out.search.regex')}>
        <Button
          size="small"
          aria-pressed={props.regex}
          aria-label={t('exec.out.search.regex')}
          {...pressed(props.regex)}
          onClick={() => props.onChange({ regex: !props.regex })}
        >
          {REGEX_GLYPH}
        </Button>
      </Tooltip>
      <span className="dwp-output-count" role="status">
        {result}
        {props.partial && props.text !== '' && !props.error
          ? ` · ${t('exec.out.search.partial')}`
          : ''}
      </span>
      <Button
        size="small"
        icon={<CloseOutlined aria-hidden="true" />}
        aria-label={t('exec.out.search.close')}
        onClick={props.onClose}
      />
    </div>
  );
}
