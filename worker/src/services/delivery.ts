import type { DeliveryChannel, ExamRow } from '../types.ts';

export function isDeliveryChannel(value: unknown): value is DeliveryChannel {
  return value === 'telegram' || value === 'website' || value === 'both';
}

/**
 * Authoritative delivery channel for an exam row. Rows created before
 * migration 0010 get delivery_channel = 'both' from the column default.
 * Rows without the column at all (older test seeds) fall back to the
 * legacy delivery_mode, and to 'both' when neither is usable.
 */
export function resolveDeliveryChannel(
  exam: Pick<ExamRow, 'delivery_mode'> & { delivery_channel?: unknown }
): DeliveryChannel {
  if (isDeliveryChannel(exam.delivery_channel)) return exam.delivery_channel;
  if (exam.delivery_mode === 'telegram' || exam.delivery_mode === 'website') {
    return exam.delivery_mode;
  }
  return 'both';
}

/** Legacy delivery_mode mirror stored beside delivery_channel. */
export function legacyDeliveryMode(channel: DeliveryChannel): 'telegram' | 'website' {
  return channel === 'website' ? 'website' : 'telegram';
}

/** Channel requested by a create/update payload, or null when absent/invalid. */
export function requestedDeliveryChannel(body: {
  delivery_channel?: unknown;
  delivery_mode?: unknown;
}): DeliveryChannel | null {
  if (isDeliveryChannel(body.delivery_channel)) return body.delivery_channel;
  if (isDeliveryChannel(body.delivery_mode)) return body.delivery_mode;
  return null;
}

export function channelAllowsTelegram(channel: DeliveryChannel): boolean {
  return channel === 'telegram' || channel === 'both';
}

export function channelAllowsWebsite(channel: DeliveryChannel): boolean {
  return channel === 'website' || channel === 'both';
}
