// CONNECT-proxy: a Chromium nem oldja fel újra az ellenőrzött nevet.
// A TLS végponttól végpontig tart; a proxy nem bontja fel és nem hamisít tanúsítványt.
'use strict';

const http = require('node:http');
const net = require('node:net');
const { once } = require('node:events');
const { publicUrl, publicLookup } = require('./network');

async function startBrowserProxy(lookup) {
  const safeLookup = publicLookup(lookup);
  const sockets = new Set();
  const track = socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    return socket;
  };
  const fail = (socket, status = 403) => socket.end(`HTTP/1.1 ${status} Blocked\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  const forward = (req, res, client, head) => {
    let url;
    try {
      url = publicUrl(req.url);
      if (url.protocol !== 'http:') throw new Error('HTTPS requires CONNECT');
    } catch {
      if (res) { res.writeHead(403); res.end(); } else fail(client);
      return;
    }
    const headers = { ...req.headers, host: url.host };
    delete headers['proxy-authorization'];
    delete headers['proxy-connection'];
    const upstream = http.request(url, { method: req.method, headers, lookup: safeLookup, agent: false });
    upstream.on('socket', track);
    upstream.setTimeout(30000, () => upstream.destroy(new Error('Proxy timeout')));
    upstream.on('error', () => {
      if (res) { if (!res.headersSent) res.writeHead(502); res.end(); } else fail(client, 502);
    });
    upstream.on('response', response => {
      if (res) {
        res.writeHead(response.statusCode, response.headers);
        response.on('error', () => res.destroy());
        response.pipe(res);
      } else { response.destroy(); fail(client, 502); }
    });
    upstream.on('upgrade', (response, socket, upgradeHead) => {
      if (!client) return socket.destroy();
      client.write(`HTTP/1.1 ${response.statusCode} Switching Protocols\r\n${Object.entries(response.headers).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`);
      if (upgradeHead.length) client.write(upgradeHead);
      if (head.length) socket.write(head);
      client.pipe(socket).pipe(client);
      client.once('close', () => socket.destroy());
      socket.on('error', () => client.destroy());
    });
    if (res) {
      res.once('close', () => upstream.destroy());
      res.on('error', () => upstream.destroy());
    }
    if (client) client.once('close', () => upstream.destroy());
    req.on('error', () => upstream.destroy());
    req.pipe(upstream);
  };
  const server = http.createServer((req, res) => forward(req, res));
  server.on('connection', socket => { track(socket); socket.on('error', () => socket.destroy()); });
  server.on('upgrade', (req, socket, head) => forward(req, null, socket, head));
  server.on('connect', (req, client, head) => {
    let url;
    try { url = publicUrl(`https://${req.url}`); } catch { return fail(client); }
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const connect = (error, address, family) => {
      if (client.destroyed) return;
      if (error) return fail(client);
      const upstream = track(net.connect({ host: address, port: Number(url.port || 443), family }));
      upstream.setTimeout(30000, () => upstream.destroy());
      upstream.once('connect', () => {
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head.length) upstream.write(head);
        client.pipe(upstream).pipe(client);
      });
      upstream.on('error', () => client.destroy());
      upstream.once('close', () => client.destroy());
      client.once('close', () => upstream.destroy());
    };
    if (net.isIP(host)) connect(null, host, net.isIP(host));
    else safeLookup(host, { all: false }, connect);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server: `http://127.0.0.1:${server.address().port}`,
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise(resolve => server.close(resolve));
    },
  };
}

// Ne legyen implicit loopback-bypass, QUIC vagy proxy nélküli WebRTC-UDP.
const BROWSER_NETWORK_ARGS = ['--proxy-bypass-list=<-loopback>', '--disable-quic', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'];
module.exports = { startBrowserProxy, BROWSER_NETWORK_ARGS };
