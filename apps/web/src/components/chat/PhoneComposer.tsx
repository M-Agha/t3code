// Fork (Tundra on the phone): FORK.md, "Tundra on the phone", "The message box is one row". How it is
// laid out is in forkTouch.css, by the `data-phone-composer` that ChatComposer puts on its surface.
import { useGT } from "gt-react";
import {
  CameraIcon,
  ClipboardPasteIcon,
  FileIcon,
  FolderIcon,
  ImageIcon,
  KeyRoundIcon,
  PlusIcon,
} from "lucide-react";
import { type ComponentProps, type ReactNode, type RefObject, useRef } from "react";

import { browserClientOs } from "~/connection/clientMetadata";
import { countUse } from "~/forkUse";
import { useMediaQuery } from "~/hooks/useMediaQuery";

import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { ComposerAttachButton } from "./ComposerAttachmentStrip";
import { composerFloatingLayerProps } from "./composerEventScope";
import { usePasteIntoComposer } from "./ComposerPasteButton";

/**
 * The phone's message box: one `row` at rest, `open` while it is typed in. Undefined where upstream's
 * own layout stays: on a wider screen, while a secret, a question or an approval waits, and at rest
 * while dictation or its model's download has something to show.
 */
export const phoneBoxOf = (input: {
  readonly isPhone: boolean;
  readonly isCollapsed: boolean;
  readonly waitsForAnswer: boolean;
  readonly dictates: boolean;
}): "row" | "open" | undefined => {
  if (!input.isPhone || input.waitsForAnswer) return undefined;
  if (!input.isCollapsed) return "open";
  return input.dictates ? undefined : "row";
};

/** Opens the system's picker through the image-only input. Each way in says what it asks for: the input
 * outlives them all, and a camera asked for once would answer the next one too. */
export const openPictures = (input: HTMLInputElement | null, from: "camera" | "photos") => {
  if (from === "camera") input?.setAttribute("capture", "environment");
  else input?.removeAttribute("capture");
  input?.click();
};

/** One line of the + menu, a finger's 44 px tall. */
function AttachItem(props: { readonly onClick: () => void; readonly children: ReactNode }) {
  return <MenuItem className="pointer-coarse:min-h-[44px]" {...props} />;
}

interface PhoneAttach {
  /** The composer's image-only input. */
  readonly pictureInputRef: RefObject<HTMLInputElement | null>;
  readonly formRef: RefObject<HTMLFormElement | null>;
  readonly draftKeyRef: RefObject<string>;
}

function PhoneAttachMenu({
  onOpenPicker,
  onPickFolder,
  onAddSecret,
  pictureInputRef,
  formRef,
  draftKeyRef,
}: ComponentProps<typeof ComposerAttachButton> & PhoneAttach) {
  const gt = useGT();
  const hasFinger = useMediaQuery({ pointer: "coarse" });
  const paste = usePasteIntoComposer({ formRef, draftKeyRef });
  const isAndroid = browserClientOs(navigator) === "Android";
  const label = gt`Attach`;
  // The editor, where the finger that opened the menu left it with the keyboard up.
  const typedIn = useRef<HTMLElement | null>(null);
  // The secret's dialog has taken the focus by the time the menu is gone.
  const opensDialog = useRef(false);
  const choosePicture = (from: "camera" | "photos") => {
    countUse("phone-picture");
    openPictures(pictureInputRef.current, from);
  };
  return (
    <Menu
      onOpenChange={(open) => {
        if (open) opensDialog.current = false;
      }}
    >
      <SharedTooltipTrigger
        render={
          <MenuTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-pill"
                aria-label={label}
                // The focus that comes back to it from the menu does not open the box.
                data-chat-composer-collapsed-controls="true"
                onPointerDown={() => {
                  typedIn.current =
                    formRef.current?.querySelector<HTMLElement>(
                      '[data-testid="composer-editor"]:focus',
                    ) ?? null;
                }}
              />
            }
          />
        }
        label={label}
      >
        <PlusIcon />
      </SharedTooltipTrigger>
      <MenuPopup
        side="top"
        align="start"
        finalFocus={() => !opensDialog.current && (typedIn.current ?? true)}
        {...composerFloatingLayerProps}
      >
        {/* With a mouse `capture` does nothing, and the item would open the same picker as Photos. */}
        {hasFinger ? (
          <AttachItem onClick={() => choosePicture("camera")}>
            <CameraIcon />
            {gt`Take photo`}
          </AttachItem>
        ) : null}
        <AttachItem onClick={() => choosePicture("photos")}>
          <ImageIcon />
          {gt`Photos`}
        </AttachItem>
        <AttachItem onClick={onOpenPicker}>
          <FileIcon />
          {gt`Files`}
        </AttachItem>
        {onPickFolder ? (
          <AttachItem onClick={onPickFolder}>
            <FolderIcon />
            {gt`Folder`}
          </AttachItem>
        ) : null}
        {/* Not on Android: FORK.md, "A picture button on Android". */}
        {hasFinger && !isAndroid && paste ? (
          <AttachItem onClick={paste}>
            <ClipboardPasteIcon />
            {gt`Paste`}
          </AttachItem>
        ) : null}
        {onAddSecret ? (
          <AttachItem
            onClick={() => {
              opensDialog.current = true;
              onAddSecret();
            }}
          >
            <KeyRoundIcon />
            {gt`Add secret`}
          </AttachItem>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}

/** Upstream's paperclip, or in the phone's box (`phone`) a + with a menu of all there is to add. */
export function PhoneAttachButton({
  phone,
  ...props
}: ComponentProps<typeof ComposerAttachButton> & { readonly phone: PhoneAttach | null }) {
  return phone ? <PhoneAttachMenu {...props} {...phone} /> : <ComposerAttachButton {...props} />;
}

/** In the row, between the message and Send: the model, which upstream has on a row below, and the mic. */
export function PhoneRowControls({
  microphone,
  children,
}: {
  readonly microphone: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <>
      <div data-chat-composer-resting-controls="true" className="flex shrink-0 items-center">
        {children}
      </div>
      {/* The focus on it does not open the box, which would take it away. */}
      <span data-chat-composer-collapsed-controls="true" className="flex shrink-0">
        {microphone}
      </span>
    </>
  );
}
