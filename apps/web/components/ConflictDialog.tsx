"use client";
import * as Dialog from "@radix-ui/react-dialog";

/** Blocking choice: the dialog cannot be dismissed without picking an option. */
export function ConflictDialog({ open, title, description, options }: { open: boolean; title: string; description: React.ReactNode; options: { label: string; onSelect: () => void; primary?: boolean }[] }) {
  return (
    <Dialog.Root open={open}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content onEscapeKeyDown={(e) => e.preventDefault()} onPointerDownOutside={(e) => e.preventDefault()} onInteractOutside={(e) => e.preventDefault()}
          className="fixed inset-0 z-50 m-auto h-fit w-[min(92vw,30rem)] rounded-ddh border border-line bg-surface p-5 shadow-xl" data-testid="conflict-dialog">
          <Dialog.Title className="font-display text-lg font-semibold">{title}</Dialog.Title>
          <Dialog.Description asChild><div className="mt-2 text-sm text-muted">{description}</div></Dialog.Description>
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            {options.map((o) => (
              <button key={o.label} type="button" onClick={o.onSelect} className={o.primary ? "rounded-ddh bg-accent px-4 py-2 font-medium text-accent-fg" : "rounded-ddh border border-line px-4 py-2"}>{o.label}</button>
            ))}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
