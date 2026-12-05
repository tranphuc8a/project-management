import { Typography } from 'antd';
import type { FieldContext } from './list-fields';

/** True while a table cell is drawn: the column header already names the field. */
export const inTable = (context: FieldContext): boolean => context.mode === 'detail';

/** The "no value" mark of an empty table cell. Cards and rows skip an empty field instead. */
export function FieldDash() {
  return <Typography.Text type="secondary">—</Typography.Text>;
}

/** "/home/me/…/deep/project": keeps both ends of a long text and drops the middle. */
export function shortenMiddle(text: string, max: number): string {
  if (text.length <= max) return text;
  const keep = Math.max(2, max - 1);
  const head = Math.ceil(keep * 0.4);
  const tail = keep - head;
  return `${text.slice(0, head)}…${text.slice(text.length - tail)}`;
}
