import type * as React from "react";
import { View } from "react-native";
import { Link, type Href } from "expo-router";
import { Check } from "lucide-react-native";
import { useResolveClassNames } from "uniwind";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { PricingCard } from "../model";

/**
 * One plan card, priced from the catalog the checkout charges from.
 *
 * The popular tier carries the primary border, mirroring the web card; the
 * primary button is reserved for the popular tier's own action, so the page
 * keeps one strong action per card. A card with no plan row for the chosen
 * period keeps its copy and disables its action instead of inventing a price.
 */
export function PlanCard({ plan }: { plan: PricingCard }): React.JSX.Element {
  const pricing = useTranslations("pricing");
  const checkColor = useResolveClassNames("text-primary").color;
  const primary = plan.popular && !plan.current;
  return (
    <View
      className={cn(
        "gap-4 rounded-3xl border bg-card p-5",
        plan.popular ? "border-primary" : "border-border/80",
      )}
    >
      <View className="gap-2">
        <View className="flex-row flex-wrap items-center gap-2">
          <Text className="text-lg font-semibold tracking-tight text-foreground">{plan.name}</Text>
          {plan.current ? (
            <Badge>
              <Text>{pricing("currentPlan")}</Text>
            </Badge>
          ) : plan.popular ? (
            <Badge variant="secondary">
              <Text>{pricing("mostPopular")}</Text>
            </Badge>
          ) : null}
        </View>
        <Text className="text-sm leading-6 text-muted-foreground">{plan.description}</Text>
        {plan.price ? (
          <Text className="text-foreground">
            <Text className="text-2xl font-semibold tracking-tight tabular-nums">{plan.price}</Text>
            {plan.period ? (
              <Text className="text-sm text-muted-foreground"> {plan.period}</Text>
            ) : null}
          </Text>
        ) : null}
      </View>

      {plan.href ? (
        <Link href={plan.href as Href} asChild>
          <Button variant={primary ? "default" : "outline"} className="w-full">
            <Text>{plan.cta}</Text>
          </Button>
        </Link>
      ) : (
        <Button variant="outline" disabled className="w-full">
          <Text>{plan.cta}</Text>
        </Button>
      )}

      <View className="gap-2">
        {plan.features.map((feature) => (
          <View key={feature.key} className="flex-row items-start gap-2">
            <Check size={16} strokeWidth={2} color={checkColor} />
            <Text className="min-w-0 flex-1 text-sm leading-6 text-muted-foreground">
              {feature.label}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}
