import type { Locale as AntdLocale } from 'antd/es/locale';
import enUS from 'antd/locale/en_US';
import viVN from 'antd/locale/vi_VN';
import type { Locale } from './types';

/**
 * antd's own strings (Modal "Close", Empty "No data", Form "(optional)", Table sort tooltips,
 * Pagination, validation messages) follow the UI language through `ConfigProvider locale`.
 */
export const antdLocales: Record<Locale, AntdLocale> = { vi: viVN, en: enUS };
