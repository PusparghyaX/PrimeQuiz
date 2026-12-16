import assert from 'node:assert/strict';
import test from 'node:test';
import {
  deliveryChannelLabel,
  deliveryChannelShortLabel,
  resolveDeliveryChannel,
} from './delivery.ts';

test('resolveDeliveryChannel prefers delivery_channel, then delivery_mode, then both', () => {
  assert.equal(
    resolveDeliveryChannel({ delivery_mode: 'telegram', delivery_channel: 'both' }),
    'both'
  );
  assert.equal(resolveDeliveryChannel({ delivery_mode: 'website' }), 'website');
  assert.equal(resolveDeliveryChannel({ delivery_mode: 'both' }), 'both');
});

test('delivery channel labels', () => {
  assert.equal(deliveryChannelLabel('telegram'), 'Telegram Mini App');
  assert.equal(deliveryChannelLabel('website'), 'Website Link');
  assert.equal(deliveryChannelLabel('both'), 'Telegram + Website');
  assert.equal(deliveryChannelShortLabel('both'), 'Both');
});
