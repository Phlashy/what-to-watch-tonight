const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { request } = require('./helpers');
const express = require('../server/node_modules/express');

// Guards against the random failures explained above `request` in helpers.js.
describe('test server', () => {
  it('listens on 127.0.0.1 only, so no other program can answer for it', async () => {
    const app = express();
    app.get('/where', (req, res) => res.json(req.socket.server.address()));
    const res = await request(app).get('/where');
    assert.equal(res.body.address, '127.0.0.1');
  });

  it('keeps separate apps separate and hides the prefix from them', async () => {
    const appNamed = (name) => {
      const app = express();
      app.get('/who', (req, res) => res.json({ name, url: req.originalUrl }));
      return app;
    };
    const [a, b] = await Promise.all([
      request(appNamed('a')).get('/who?x=1'),
      request(appNamed('b')).get('/who?x=1'),
    ]);
    assert.deepEqual(a.body, { name: 'a', url: '/who?x=1' });
    assert.deepEqual(b.body, { name: 'b', url: '/who?x=1' });
  });

  it('is the only way tests make requests (nobody requires supertest directly)', () => {
    const direct = /require\(['"]supertest['"]\)/;
    const offenders = fs
      .readdirSync(__dirname)
      .filter((f) => f.endsWith('.test.js'))
      .filter((f) => direct.test(fs.readFileSync(path.join(__dirname, f), 'utf8')));
    assert.deepEqual(offenders, []);
  });
});
