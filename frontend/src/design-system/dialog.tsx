import * as RadixDialog from "@radix-ui/react-dialog";
import { clsx } from "clsx";
import type { ReactNode } from "react";

export const Dialog = RadixDialog.Root;
export const DialogTrigger = RadixDialog.Trigger;

const SIZES = { md: "max-w-md", lg: "max-w-2xl max-h-[85vh] overflow-y-auto" } as const;

export function DialogContent({
  children,
  className,
  size = "md",
}: {
  children: ReactNode;
  className?: string;
  size?: keyof typeof SIZES;
}) {
  return (
    <RadixDialog.Portal>
      <RadixDialog.Overlay className="fixed inset-0 bg-black/60 data-[state=open]:animate-in data-[state=open]:fade-in" />
      <RadixDialog.Content
        className={clsx(
          "fixed left-1/2 top-1/2 w-full -translate-x-1/2 -translate-y-1/2 rounded-lg border border-canvas-border bg-canvas-raised p-4 shadow-overlay",
          SIZES[size],
          className,
        )}
      >
        {children}
      </RadixDialog.Content>
    </RadixDialog.Portal>
  );
}

export const DialogTitle = (props: RadixDialog.DialogTitleProps) => (
  <RadixDialog.Title className="text-base font-semibold text-text" {...props} />
);

export const DialogDescription = (props: RadixDialog.DialogDescriptionProps) => (
  <RadixDialog.Description className="mt-1 text-sm text-text-muted" {...props} />
);
