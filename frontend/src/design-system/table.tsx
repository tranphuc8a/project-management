import type { HTMLAttributes, TdHTMLAttributes, ThHTMLAttributes } from "react";
import { clsx } from "clsx";

export const Table = (props: HTMLAttributes<HTMLTableElement>) => (
  <table className={clsx("w-full border-collapse text-sm", props.className)} {...props} />
);

export const TableHead = (props: ThHTMLAttributes<HTMLTableCellElement>) => (
  <th
    className={clsx(
      "border-b border-canvas-border px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-text-faint",
      props.className,
    )}
    {...props}
  />
);

export const TableCell = (props: TdHTMLAttributes<HTMLTableCellElement>) => (
  <td className={clsx("border-b border-canvas-border px-3 py-2 text-text", props.className)} {...props} />
);

export const TableRow = (props: HTMLAttributes<HTMLTableRowElement>) => (
  <tr className={clsx("hover:bg-canvas-raised", props.className)} {...props} />
);
