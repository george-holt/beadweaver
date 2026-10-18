'use strict';
// Run: node --test scripts/demo/notification-check.test.js
const test = require('node:test');
const assert = require('node:assert');
const { assertNoNotifications } = require('./notification-check.js');

test('assertNoNotifications passes silently when nothing is visible', () => {
  assert.doesNotThrow(() => assertNoNotifications([]));
});

test('assertNoNotifications throws, naming the first notification', () => {
  assert.throws(
    () => assertNoNotifications(['Beadweaver commands may not run as shipped: /bw-dispatch is missing', 'a second one']),
    /refusing to start recording\/capture.*Beadweaver commands may not run as shipped/,
  );
});
