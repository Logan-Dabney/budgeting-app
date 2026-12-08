import { test } from 'node:test';
import assert from 'node:assert/strict';
import { errorMessage, errorStatus, HttpError } from '../../src/utils/http-errors.ts';

test('errorMessage: the message of an Error or error-like object, else the value in words', () => {
  assert.equal(errorMessage(new Error('boom')), 'boom');
  assert.equal(errorMessage({ message: 'from an object' }), 'from an object');
  assert.equal(errorMessage(new Error('')), 'Error');
  assert.equal(errorMessage('plain text'), 'plain text');
  assert.equal(errorMessage(null), 'null');
  assert.equal(errorMessage(undefined), 'undefined');
  assert.equal(errorMessage({ code: 1 }), '[object Object]');
});

test('errorStatus: a numeric status the error carries, else undefined', () => {
  assert.equal(errorStatus(new HttpError(429, 'slow down')), 429);
  assert.equal(errorStatus({ status: 0 }), 0);
  assert.equal(errorStatus({ status: '404' }), undefined);
  assert.equal(errorStatus(new Error('boom')), undefined);
  assert.equal(errorStatus(null), undefined);
  assert.equal(errorStatus('404'), undefined);
});
