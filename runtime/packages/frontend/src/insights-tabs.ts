export const INSIGHTS_TABS = ['delivery', 'cost', 'failures', 'risk', 'size', 'box'] as const;

export type InsightsTab = (typeof INSIGHTS_TABS)[number];

export const TAB_LABELS: Record<InsightsTab, string> = {
  delivery: 'Delivery',
  cost: 'Cost',
  failures: 'Failures',
  risk: 'Risk',
  size: 'Size',
  box: 'Box',
};
