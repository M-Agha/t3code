// Fork (Tundra on the phone): FORK.md, "Tundra on the phone", "A Paste button" and "A picture button
// on Android".
import { useGT } from "gt-react";
import { ClipboardPasteIcon, ImageIcon } from "lucide-react";
import type { ReactNode, RefObject } from "react";

import { countUse } from "~/forkUse";
import { useMediaQuery } from "~/hooks/useMediaQuery";

import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { pendingDraftWork } from "./pendingDraftWork";

/**
 * The clipboard's pictures and text, held as a paste event holds them: one text, so of several items
 * with text the last one stays. Chromium never gives more than one item.
 */
async function readClipboard(): Promise<DataTransfer> {
  const transfer = new DataTransfer();
  // Nothing is awaited before this read: a browser allows it only straight from the tap.
  for (const item of await navigator.clipboard.read()) {
    const image = item.types.find((type) => type.startsWith("image/"));
    if (image !== undefined) {
      const name = `image.${image.slice("image/".length)}`;
      transfer.items.add(new File([await item.getType(image)], name, { type: image }));
    }
    for (const type of ["text/plain", "text/html"]) {
      if (item.types.includes(type)) {
        const text = await (await item.getType(type)).text();
        // An empty text would still count as an item, and an empty clipboard may hold one.
        if (text !== "") transfer.setData(type, text);
      }
    }
  }
  return transfer;
}

/** A finger's button beside the paperclip and on the closed composer; nothing with a mouse. */
function ComposerTouchButton({
  label,
  onClick,
  children,
}: {
  readonly label: string;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  const coarsePointer = useMediaQuery({ pointer: "coarse" });
  if (!coarsePointer) return null;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          // The closed composer's row does not size its buttons for a finger; the footer does.
          className="min-h-[44px] min-w-[44px]"
          // Keeps the editor's focus, and with it the keyboard and the caret.
          onPointerDown={(event) => event.preventDefault()}
          onClick={onClick}
          aria-label={label}
        />
      }
      label={label}
    >
      {children}
    </SharedTooltipTrigger>
  );
}

/**
 * Opens Android's picture picker through the composer's image-only input. It stands in for Paste
 * there: on a Samsung, the page's read right after a screenshot brought the last copied text, and
 * nothing tells the two apart.
 */
export function ComposerPictureButton({ onOpenPicker }: { readonly onOpenPicker: () => void }) {
  const gt = useGT();
  const openPicker = () => {
    countUse("phone-picture");
    onOpenPicker();
  };
  return (
    <ComposerTouchButton label={gt`Add a picture`} onClick={openPicker}>
      <ImageIcon />
    </ComposerTouchButton>
  );
}

interface PasteTarget {
  readonly formRef: RefObject<HTMLFormElement | null>;
  readonly draftKeyRef: RefObject<string>;
}

/**
 * Pastes the clipboard into the message on a touch screen, whose keyboard may refuse a picture. It
 * hands the editor an ordinary paste event, so limits, folding and the offer to store a key are the
 * paste's own. Null where the browser lets no page read the clipboard.
 */
export function usePasteIntoComposer({ formRef, draftKeyRef }: PasteTarget): (() => void) | null {
  const gt = useGT();
  if (!navigator.clipboard?.read) return null;

  return () => {
    countUse("phone-paste");
    const draftKey = draftKeyRef.current;
    const reading = readClipboard();
    const bring = async () => {
      const clipboardData = await reading.catch(() => null);
      if (clipboardData === null) {
        toastManager.add({
          type: "error",
          title: gt`The browser did not let Tundra read the clipboard. Use the paperclip instead.`,
          data: { hideCopyButton: true },
        });
        return;
      }
      if (clipboardData.items.length === 0) {
        toastManager.add({
          type: "info",
          title: gt`Nothing to paste. Use the paperclip to attach a picture.`,
        });
        return;
      }
      // Found when needed: the browser's question blurs the editor, which closes the phone's composer
      // and unmounts this button, but not the editor.
      const editor = formRef.current?.querySelector<HTMLElement>('[data-testid="composer-editor"]');
      // The question can outlast the chat it was asked in.
      let taken = false;
      if (editor && draftKeyRef.current === draftKey) {
        // The keyboard may still be composing a word, and text put beside an open one garbles it.
        // Leaving the editor ends the word; coming straight back keeps the composer open.
        if (editor.matches(":focus")) {
          editor.blur();
          editor.focus({ preventScroll: true });
        }
        // Whoever takes a paste cancels the event: an editor closed to text does not, nor one that
        // finds nothing in it (Firefox leaves out what a page puts in the event).
        taken = !editor.dispatchEvent(
          new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
        );
      }
      if (!taken) {
        toastManager.add({
          type: "error",
          title: gt`Nothing was pasted. Use the paperclip to attach a picture.`,
          data: { hideCopyButton: true },
        });
      }
    };
    // Stops a send meanwhile. One that already waits for another picture goes on, whatever comes of
    // this.
    pendingDraftWork.begin(draftKey);
    void bring().finally(() => pendingDraftWork.end(draftKey));
  };
}

export function ComposerPasteButton(target: PasteTarget) {
  const gt = useGT();
  const paste = usePasteIntoComposer(target);
  if (!paste) return null;
  return (
    <ComposerTouchButton label={gt`Paste`} onClick={paste}>
      <ClipboardPasteIcon />
    </ComposerTouchButton>
  );
}
