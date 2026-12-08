import { test } from 'node:test';
import assert from 'node:assert/strict';
import { errorMessage } from '../../src/utils/http-errors.ts';

test('errorMessage: the message of an Error or error-like object, else the value in words', () => {
  assert.equal(errorMessage(new Error('boom')), 'boom');
  assert.equal(errorMessage({ message: 'from an object' }), 'from an object');
  assert.equal(errorMessage(new Error('')), 'Error');
  assert.equal(errorMessage('plain text'), 'plain text');
  assert.equal(errorMessage(null), 'null');
  assert.equal(errorMessage(undefined), 'undefined');
  assert.equal(errorMessage({ code: 1 }), '[object Object]');
});
