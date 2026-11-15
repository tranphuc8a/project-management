import type { HTMLAttributes, TdHTMLAttributes, ThHTMLAttributes } from "react";
import { clsx } from "clsx";

// className is taken out before spreading the rest: spread last, it would replace
// the base classes instead of adding to them.

export const Table = ({ className, ...props }: HTMLAttributes<HTMLTableElement>) => (
  <table className={clsx("w-full border-collapse text-sm", className)} {...props} />
);

export const TableHead = ({ className, ...props }: ThHTMLAttributes<HTMLTableCellElement>) => (
  <th
    className={clsx(
      "border-b border-canvas-border px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-text-faint",
      className,
    )}
    {...props}
  />
);

export const TableCell = ({ className, ...props }: TdHTMLAttributes<HTMLTableCellElement>) => (
  <td className={clsx("border-b border-canvas-border px-3 py-2 text-text", className)} {...props} />
);

export const TableRow = ({ className, ...props }: HTMLAttributes<HTMLTableRowElement>) => (
  <tr className={clsx("hover:bg-canvas-raised", className)} {...props} />
);
