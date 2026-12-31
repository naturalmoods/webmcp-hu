'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { EventEmitter } = require('node:events');
const { Readable } = require('node:stream');
const { parseRobots, isAllowed, fetchRobots } = require('../src/robots');

test('az új és a régi token tiltása is minket tilt, a * csak tartalék', () => {
  for (const agent of ['WebMCPHU-Bot', 'WebMCPHU-Prober']) {
    const r = parseRobots(`User-agent: *\nAllow: /\n\nUser-agent: ${agent}\nDisallow: /\n`);
    assert.strictEqual(isAllowed(r, '/'), false, agent);
  }
  const other = parseRobots('User-agent: Googlebot\nDisallow: /\n');
  assert.strictEqual(isAllowed(other, '/'), true);
});

test('a robots.txt 429 ugyanúgy tiltás, mint az 5xx', async (t) => {
  let status = 429;
  t.mock.method(http, 'request', () => {
    const req = new EventEmitter();
    req.destroy = () => {};
    req.end = () => queueMicrotask(() => {
      const res = Readable.from([]);
      res.statusCode = status;
      res.headers = {};
      req.emit('response', res);
    });
    return req;
  });
  for (const [code, reason] of [[429, 'robots-429'], [503, 'robots-503']]) {
    status = code;
    assert.deepEqual(await fetchRobots('http://safe.example', { userAgent: 'WebMCPHU-Bot', timeoutMs: 1000 }), { verdict: 'blocked', reason });
  }
});
