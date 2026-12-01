import assert from 'node:assert/strict';
import test from 'node:test';
import { freshEcommerceOrderAlerts, ecommerceOrderNotificationUrl } from './ecommerceOrderAlerts.ts';

const order = (order_id: number, read_at: string | null = null) => ({ order_id, read_at });

test('opening the backoffice does not sound for the existing notification history', () => {
  assert.deepEqual(freshEcommerceOrderAlerts([order(1)], null, new Set()), []);
});

test('new guest or client orders alert once across socket hints and polling', () => {
  const incoming = [order(3), order(2), order(1)];
  assert.deepEqual(freshEcommerceOrderAlerts(incoming, new Set([1, 2]), new Set([3])), [order(3)]);
  assert.deepEqual(freshEcommerceOrderAlerts(incoming, new Set([1, 2, 3]), new Set([3])), []);
  assert.deepEqual(freshEcommerceOrderAlerts(incoming, new Set([1, 2]), new Set()), [order(3)]);
});

test('a socket event arriving during initial loading is not lost, and read orders stay silent', () => {
  assert.deepEqual(freshEcommerceOrderAlerts([order(3), order(2)], null, new Set([3])), [order(3)]);
  assert.deepEqual(freshEcommerceOrderAlerts([order(3, '2026-11-25')], new Set(), new Set([3])), []);
});

test('opening a notification links to the ecommerce tab and safely encodes the order search', () => {
  const url = new URL(ecommerceOrderNotificationUrl('ECO-123 & test'), 'https://backoffice.example');
  assert.equal(url.pathname, '/bons');
  assert.equal(url.searchParams.get('tab'), 'Ecommerce');
  assert.equal(url.searchParams.get('q'), 'ECO-123 & test');
});
