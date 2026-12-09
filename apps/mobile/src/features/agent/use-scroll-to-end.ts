import { useEffect, useRef } from "react";
import type { FlatList } from "react-native";
import type { ChatMessage } from "./model";

/**
 * Auto-scrolls the conversation as text arrives.
 *
 * The container owns this effect so the conversation view stays a pure
 * presentation component. One scroll is scheduled per animation frame, never
 * animated while a turn streams, and animated once when the turn settles.
 */
export function useScrollToEnd(messages: readonly ChatMessage[], pending: boolean) {
  const ref = useRef<FlatList<ChatMessage> | null>(null);
  const frame = useRef<number | null>(null);
  const streaming = useRef(pending);
  streaming.current = pending;
  const last = messages[messages.length - 1];
  const signature = `${messages.length}:${last?.text.length ?? 0}:${pending ? 1 : 0}`;

  useEffect(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      ref.current?.scrollToEnd({ animated: !streaming.current });
    });
  }, [signature]);

  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    },
    [],
  );

  return ref;
}
