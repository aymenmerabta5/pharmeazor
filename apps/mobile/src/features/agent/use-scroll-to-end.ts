import { useCallback, useEffect, useRef } from "react";
import type { FlatList, NativeScrollEvent, NativeSyntheticEvent } from "react-native";
import type { ChatMessage } from "./model";

/**
 * How close to the end still counts as "following the conversation".
 * Absorbs the list's bottom padding and fractional offsets.
 */
const END_THRESHOLD = 48;

/**
 * True when the list is close enough to the end to keep following it.
 * Separated from the hook so the rule is testable without a renderer.
 */
export function isPinnedToEnd(
  contentHeight: number,
  offsetY: number,
  viewportHeight: number,
): boolean {
  return contentHeight - offsetY - viewportHeight <= END_THRESHOLD;
}

export type ScrollToEndHandler = (event: NativeSyntheticEvent<NativeScrollEvent>) => void;

/**
 * Auto-scrolls the conversation as text arrives, unless the reader has
 * scrolled up to read history.
 *
 * The container owns this effect so the conversation view stays a pure
 * presentation component. One scroll is scheduled per animation frame, never
 * animated while a turn streams, and animated once when the turn settles.
 * `onScroll` records whether the reader is still at the end, so a streaming
 * update never pulls a reader who moved away back to the bottom.
 */
export function useScrollToEnd(messages: readonly ChatMessage[], pending: boolean) {
  const ref = useRef<FlatList<ChatMessage> | null>(null);
  const frame = useRef<number | null>(null);
  const streaming = useRef(pending);
  const pinned = useRef(true);
  streaming.current = pending;
  const last = messages[messages.length - 1];
  const signature = `${messages.length}:${last?.text.length ?? 0}:${pending ? 1 : 0}`;

  const onScroll = useCallback<ScrollToEndHandler>((event) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    pinned.current = isPinnedToEnd(contentSize.height, contentOffset.y, layoutMeasurement.height);
  }, []);

  useEffect(() => {
    if (!pinned.current) return;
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

  return { ref, onScroll };
}
