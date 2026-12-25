/**
 * Registry for outbound notification channels provided by active extensions.
 * Kept free of database/config imports so both `notify()` and the external
 * delivery worker can use it without creating an import cycle.
 */

export type PluginNotificationLevel = "info" | "success" | "warn" | "crit";

export type PluginNotificationChannel = {
  id: string;
  label: string;
  isEnabled: () => boolean;
  minLevel: () => PluginNotificationLevel;
  target: () => string | null;
  warning?: () => string | null;
  send: (payload: any, target: string) => Promise<void> | void;
};

const channels = new Map<string, PluginNotificationChannel>();

export function registerPluginNotificationChannel(channel: PluginNotificationChannel): void {
  channels.set(channel.id, channel);
}

export function unregisterPluginNotificationChannel(id: string): void {
  channels.delete(id);
}

export function pluginNotificationChannels(): PluginNotificationChannel[] {
  return [...channels.values()];
}

export function getPluginNotificationChannel(id: string): PluginNotificationChannel | undefined {
  return channels.get(id);
}
