import * as React from "react";
import { Pressable, View } from "react-native";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react-native";
import { useResolveClassNames } from "uniwind";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";
import { subscribeToasts, toast, type ToastItem } from "@/lib/toast";
import { cn } from "@/lib/utils";

export { toast };

/** Imperative handle mirroring the web `toast` import from Sonner. */
export function useToast(): typeof toast {
  return toast;
}

const MAX_VISIBLE = 3;

/**
 * Minimal native toast stack: the mobile counterpart of the web Sonner
 * `<Toaster/>`. Messages arrive already localized through `@/lib/toast`;
 * each toast auto-dismisses, can be dismissed manually, and keeps the
 * success/error semantics (`status` / `alert`) the web call sites imply.
 * A toast with an action (the web share-created toast's "manage links")
 * renders that action as a 44px target beside the copy.
 */
export function ToastProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const common = useTranslations("common");
  const [items, setItems] = React.useState<readonly ToastItem[]>([]);
  const timers = React.useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map());

  const dismiss = React.useCallback((id: number) => {
    const timer = timers.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timers.current.delete(id);
    }
    setItems((current) => current.filter((item) => item.id !== id));
  }, []);

  React.useEffect(
    () =>
      subscribeToasts((item) => {
        setItems((current) => [...current.slice(-(MAX_VISIBLE - 1)), item]);
        if (item.duration > 0) {
          const timer = setTimeout(() => dismiss(item.id), item.duration);
          timers.current.set(item.id, timer);
        }
      }),
    [dismiss],
  );

  React.useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending.values()) clearTimeout(timer);
      pending.clear();
    };
  }, []);

  return (
    <View className="flex-1">
      {children}
      <View
        pointerEvents="box-none"
        className="absolute inset-x-4 gap-2"
        style={{ bottom: insets.bottom + 12 }}
      >
        {items.map((item) => (
          <ToastCard
            key={item.id}
            item={item}
            closeLabel={common("close")}
            onDismiss={() => dismiss(item.id)}
          />
        ))}
      </View>
    </View>
  );
}

function ToastCard({
  item,
  closeLabel,
  onDismiss,
}: {
  item: ToastItem;
  closeLabel: string;
  onDismiss(): void;
}): React.JSX.Element {
  const successColor = useResolveClassNames("text-primary").color;
  const destructiveColor = useResolveClassNames("text-destructive").color;
  const mutedColor = useResolveClassNames("text-muted-foreground").color;
  const iconColor =
    item.kind === "success" ? successColor : item.kind === "error" ? destructiveColor : mutedColor;
  const Icon = item.kind === "success" ? CheckCircle2 : item.kind === "error" ? AlertCircle : Info;
  return (
    <View
      accessibilityRole={item.kind === "error" ? "alert" : undefined}
      accessibilityLiveRegion={item.kind === "error" ? "assertive" : "polite"}
      className={cn(
        "flex-row items-center gap-3 rounded-xl border bg-card px-4 py-3 shadow-modal",
        item.kind === "error" ? "border-destructive/40" : "border-border",
      )}
    >
      <Icon size={20} color={iconColor} />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-sm font-medium leading-5">{item.message}</Text>
        {item.description ? (
          <Text className="text-xs leading-5 text-muted-foreground">{item.description}</Text>
        ) : null}
      </View>
      {item.action ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={item.action.label}
          className="min-h-11 items-center justify-center rounded-md px-2 active:bg-accent"
          onPress={() => {
            (item.action?.onPress ?? item.action?.onClick)?.();
            onDismiss();
          }}
        >
          <Text className="text-sm font-medium text-primary">{item.action.label}</Text>
        </Pressable>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={closeLabel}
        className="size-11 items-center justify-center rounded-md active:bg-accent"
        onPress={onDismiss}
      >
        <X size={16} color={mutedColor} />
      </Pressable>
    </View>
  );
}
