import * as React from "react";
import { buildAttachmentParts, stageAttachments } from "./model";
import { pickAttachmentAssets, readAttachmentBase64 } from "./mutations";
import type {
  AgentAttachment,
  AgentAttachmentAsset,
  AgentAttachmentError,
  AgentAttachmentPart,
} from "./model";

/**
 * Files staged in the assistant composer.
 *
 * Eve stages attachments in the sandbox when a message carries a `file` part,
 * so the bytes travel inline with the prompt. Staging keeps the picker, the
 * attachment list and the send path on one list: the composer only renders
 * what is here, and `takeParts` hands the bytes to the conversation hook at
 * send time. This mirrors the web hook's staging rules; the authoritative
 * validation stays server-side in the Eve facade. The pure staging model
 * lives in `model.ts`; byte loading and the system picker live in
 * `mutations.ts`.
 */

export type { AgentAttachment, AgentAttachmentAsset, AgentAttachmentError, AgentAttachmentPart };

export interface AgentAttachmentStore {
  readonly attachments: readonly AgentAttachment[];
  /** Files that can be sent; an item with an error stays visible but is skipped. */
  readonly readyCount: number;
  addAssets(assets: readonly AgentAttachmentAsset[]): void;
  /** Opens the system picker for the same types the web composer accepts. */
  pickFiles(): Promise<void>;
  remove(id: string): void;
  clear(): void;
  takeParts(): Promise<AgentAttachmentPart[]>;
}

export function useAgentAttachments(): AgentAttachmentStore {
  const [attachments, setAttachments] = React.useState<AgentAttachment[]>([]);
  // The latest list for callbacks that must read synchronously: staging twice
  // in one tick, or taking the parts before React has re-rendered.
  const attachmentsRef = React.useRef<AgentAttachment[]>([]);
  attachmentsRef.current = attachments;

  const publish = React.useCallback((next: AgentAttachment[]) => {
    attachmentsRef.current = next;
    setAttachments(next);
  }, []);

  const addAssets = React.useCallback(
    (assets: readonly AgentAttachmentAsset[]) => {
      publish(stageAttachments(attachmentsRef.current, assets));
    },
    [publish],
  );

  const pickFiles = React.useCallback(async (): Promise<void> => {
    const assets = await pickAttachmentAssets();
    if (!assets) return;
    publish(stageAttachments(attachmentsRef.current, assets));
  }, [publish]);

  const remove = React.useCallback(
    (id: string) => {
      publish(attachmentsRef.current.filter((entry) => entry.id !== id));
    },
    [publish],
  );

  const clear = React.useCallback(() => {
    publish([]);
  }, [publish]);

  const takeParts = React.useCallback(async (): Promise<AgentAttachmentPart[]> => {
    const ready = attachmentsRef.current.filter((item) => !item.error);
    if (ready.length === 0) return [];
    const parts = await buildAttachmentParts(ready, readAttachmentBase64);
    // Only the rejected items remain, so the reader keeps the reason on screen.
    // Staged previews are picker uris, not object URLs, so there is nothing
    // to revoke here.
    publish(attachmentsRef.current.filter((item) => item.error));
    return parts;
  }, [publish]);

  return {
    attachments,
    readyCount: attachments.filter((item) => !item.error).length,
    addAssets,
    pickFiles,
    remove,
    clear,
    takeParts,
  };
}

export type AgentAttachments = ReturnType<typeof useAgentAttachments>;
