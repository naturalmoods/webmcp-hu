// Nyilvános célok, DNS-pinninggel: ugyanaz a szabály a HTTP-kliensben és a böngésző proxyjában.
'use strict';

const { BlockList, isIP } = require('node:net');
const { makeLookup } = require('./dns');

const private4 = new BlockList();
for (const [ip, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
]) private4.addSubnet(ip, prefix, 'ipv4');
const global6 = new BlockList();
global6.addSubnet('2000::', 3, 'ipv6');
const special6 = new BlockList();
for (const [ip, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) {
  special6.addSubnet(ip, prefix, 'ipv6');
}

function isPublicAddress(address) {
  if (isIP(address) === 4) return !private4.check(address, 'ipv4');
  return isIP(address) === 6 && !address.includes('%') &&
    global6.check(address, 'ipv6') && !special6.check(address, 'ipv6');
}

function blocked() {
  return Object.assign(new Error('Non-public network target blocked'), { code: 'SSRF_BLOCKED' });
}

function publicUrl(raw) {
  const url = new URL(raw);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw blocked();
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!host || (isIP(host) && !isPublicAddress(host))) throw blocked();
  return url;
}

function publicLookup(lookup = makeLookup()) {
  return (host, options, callback) => {
    lookup(host, options, (error, address, family) => {
      if (error) return callback(error);
      const records = Array.isArray(address) ? address : [{ address, family }];
      if (!records.length || records.some(r => !isPublicAddress(r.address))) return callback(blocked());
      callback(null, address, family);
    });
  };
}

module.exports = { isPublicAddress, publicUrl, publicLookup };
