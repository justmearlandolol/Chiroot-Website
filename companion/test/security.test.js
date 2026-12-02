'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  corsHeadersFor,
  generateToken,
  isLoopbackHost,
  isOriginAllowed,
  safeTokenEqual,
} = require('../dist/security');

const ALLOWED = [
  'https://chiroot.my.id',
  'https://www.chiroot.my.id',
  'https://chiroots.vercel.app',
];

test('isOriginAllowed accepts listed production origins', () => {
  assert.equal(isOriginAllowed('https://chiroot.my.id', ALLOWED), true);
  assert.equal(isOriginAllowed('https://www.chiroot.my.id', ALLOWED), true);
  assert.equal(isOriginAllowed('https://chiroots.vercel.app', ALLOWED), true);
});

test('isOriginAllowed accepts loopback dev origins on any port', () => {
  assert.equal(isOriginAllowed('http://localhost:8080', ALLOWED), true);
  assert.equal(isOriginAllowed('http://127.0.0.1:3000', ALLOWED), true);
  assert.equal(isOriginAllowed('http://localhost', ALLOWED), true);
});

test('isOriginAllowed rejects unknown, malformed and non-http origins', () => {
  assert.equal(isOriginAllowed('https://evil.example.com', ALLOWED), false);
  assert.equal(isOriginAllowed('https://chiroot.my.id.evil.com', ALLOWED), false);
  assert.equal(isOriginAllowed('', ALLOWED), false);
  assert.equal(isOriginAllowed(null, ALLOWED), false);
  assert.equal(isOriginAllowed('not a url', ALLOWED), false);
  assert.equal(isOriginAllowed('ftp://chiroot.my.id', ALLOWED), false);
  assert.equal(isOriginAllowed('null', ALLOWED), false);
});

test('isLoopbackHost validates Host headers', () => {
  assert.equal(isLoopbackHost('127.0.0.1:51841'), true);
  assert.equal(isLoopbackHost('localhost:51841'), true);
  assert.equal(isLoopbackHost('[::1]:51841'), true);
  assert.equal(isLoopbackHost('evil.example.com'), false);
  assert.equal(isLoopbackHost('evil.example.com:51841'), false);
  assert.equal(isLoopbackHost('localhost.evil.com:51841'), false);
  assert.equal(isLoopbackHost(''), false);
});

test('generateToken produces unique, non-trivial tokens', () => {
  const a = generateToken();
  const b = generateToken();
  assert.equal(a.length, 64);
  assert.notEqual(a, b);
});

test('safeTokenEqual compares tokens in constant time', () => {
  assert.equal(safeTokenEqual('secret-token', 'secret-token'), true);
  assert.equal(safeTokenEqual('secret-token', 'secret-token2'), false);
  assert.equal(safeTokenEqual('', 'secret-token'), false);
  assert.equal(safeTokenEqual(undefined, 'secret-token'), false);
  assert.equal(safeTokenEqual(null, 'secret-token'), false);
});

test('corsHeadersFor reflects the validated origin and allows the token header', () => {
  const headers = corsHeadersFor('https://chiroot.my.id');
  assert.equal(headers['Access-Control-Allow-Origin'], 'https://chiroot.my.id');
  assert.match(headers['Access-Control-Allow-Headers'], /X-Chiroot-RPC-Token/);
  assert.match(headers['Access-Control-Allow-Methods'], /POST/);
});
