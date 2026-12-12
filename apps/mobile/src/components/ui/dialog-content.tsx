import * as React from "react";
import { AccessibilityInfo, BackHandler, Modal, Platform, Pressable, View } from "react-native";
import { X } from "lucide-react-native";
import { useResolveClassNames } from "uniwind";
import { cn } from "@/lib/utils";
import { usePlatformI18n, useTranslations } from "@/lib/i18n";
import { useDialogContext } from "./dialog-context";

export interface DialogContentProps extends React.ComponentProps<typeof View> {
  accessibilityLabel?: string;
  closeLabel?: string;
  children?: React.ReactNode;
  className?: string;
  showCloseButton?: boolean;
}

export function DialogContent({
  accessibilityLabel,
  closeLabel,
  className,
  children,
  showCloseButton = true,
  ...props
}: DialogContentProps): React.JSX.Element | null {
  const context = useDialogContext();
  const { direction } = usePlatformI18n();
  const common = useTranslations("common");
  const resolvedCloseLabel = closeLabel ?? common("close");
  const resolvedAccessibilityLabel = accessibilityLabel ?? common("dialog");
  const [reduceMotion, setReduceMotion] = React.useState(false);
  const contentRef = React.useRef<View | null>(null);
  const closeIconColor = useResolveClassNames("text-muted-foreground").color;
  const { close, open } = context;

  React.useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (active) setReduceMotion(enabled);
    });
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduceMotion);
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  React.useEffect(() => {
    if (!open) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      close();
      return true;
    });
    return () => subscription.remove();
  }, [close, open]);

  // On web, `onAccessibilityEscape` only fires while the content (or a
  // descendant) holds focus, which opening the dialog does not guarantee.
  // Listen at the document instead so Escape always closes an open dialog.
  React.useEffect(() => {
    if (!open || Platform.OS !== "web" || typeof document === "undefined") return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [close, open]);

  const focusContent = React.useCallback(() => {
    const content = contentRef.current;
    // `sendAccessibilityEvent` is a native-only API: react-native-web does not
    // implement it, and the web dialog is already an aria-modal surface.
    if (content && Platform.OS !== "web") {
      AccessibilityInfo.sendAccessibilityEvent(content, "focus");
    }
  }, []);

  if (!open) return null;
  return (
    <Modal
      transparent
      visible
      animationType={reduceMotion ? "none" : "fade"}
      onRequestClose={close}
      onShow={focusContent}
    >
      <View style={{ direction }} className="flex-1 items-center justify-center p-4">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={resolvedCloseLabel}
          onPress={close}
          className="absolute inset-0 bg-scrim"
        />
        <View
          {...props}
          ref={contentRef}
          role="dialog"
          accessibilityLabel={resolvedAccessibilityLabel}
          accessibilityViewIsModal
          onAccessibilityEscape={close}
          className={cn(
            "w-full max-w-lg rounded-xl border border-border bg-popover p-6 shadow-modal",
            className,
          )}
        >
          {children}
          {showCloseButton ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={resolvedCloseLabel}
              hitSlop={12}
              onPress={close}
              className="absolute end-4 top-4 size-8 items-center justify-center rounded-md active:bg-muted"
            >
              <X aria-hidden size={16} color={closeIconColor} />
            </Pressable>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}
