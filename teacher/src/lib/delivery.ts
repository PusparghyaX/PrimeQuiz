import type { DeliveryChannel, Exam } from '../types';

export function isDeliveryChannel(value: unknown): value is DeliveryChannel {
  return value === 'telegram' || value === 'website' || value === 'both';
}

/**
 * Authoritative channel for an exam. delivery_channel wins; older cached
 * exams fall back to delivery_mode, then to both (the existing-exam
 * default).
 */
export function resolveDeliveryChannel(
  exam: Pick<Exam, 'delivery_mode'> & { delivery_channel?: unknown }
): DeliveryChannel {
  if (isDeliveryChannel(exam.delivery_channel)) return exam.delivery_channel;
  if (isDeliveryChannel(exam.delivery_mode)) return exam.delivery_mode;
  return 'both';
}

export function deliveryChannelLabel(channel: DeliveryChannel): string {
  if (channel === 'telegram') return 'Telegram Mini App';
  if (channel === 'website') return 'Website Link';
  return 'Telegram + Website';
}

export function deliveryChannelShortLabel(channel: DeliveryChannel): string {
  if (channel === 'telegram') return 'Telegram';
  if (channel === 'website') return 'Website';
  return 'Both';
}
