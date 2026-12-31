// Saját nyom kiszűrése a mintaillesztés elől.
//
// MÉRT HIBA (2026-09-07): a 2000-2500. Tier B domainen mindhárom "kandidát" hamis
// pozitív volt, mert az oldal a saját User-Agentünket visszaírta a HTML-be:
//
//   solecall.hu           <html data-useragent="WebMCPHU-Prober/0.1 (+https://webmcp.hu/prober)">
//   www.gerlo.hu          parkoló-oldal URL-je: ...&ua=WebMCPHU-Prober%2F0.1+%28%2Bhttps%3A%2F%2Fwebmcp.hu...
//   matramuzeum.nhmus.hu  Drupal eu_cookie_compliance: {"useragent":"WebMCPHU-Prober\/0.1 (+https:\/\/webmcp.hu\/prober)"}
//
// A UA-ban benne van a `webmcp.hu`, ami illeszkedik a `/webmcp/i` mintára — vagyis
// magunkat detektáltuk. A UA-visszaírás gyakori (analitika, cookie-consent,
// debug-attribútum, parkoló-oldal), tehát ez a hibaosztály a kandidátlista
// többségét kitette volna.
//
// A saját domainünk (`webmcp.hu`) említése SEM implementáció: ha egy oldal ránk
// hivatkozik, az link, nem WebMCP-tool. Ezért azt is kiszűrjük.
'use strict';

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// A UA három formában fordul elő: nyersen, százalék-kódolva (URL-ekben) és
// JSON-ban escape-elt perjelekkel (`https:\/\/`).
function variants(userAgent) {
  const out = new Set([userAgent]);
  out.add(encodeURIComponent(userAgent));
  out.add(encodeURIComponent(userAgent).replace(/%20/g, '+'));
  out.add(userAgent.replace(/\//g, '\\/'));
  return [...out].filter(Boolean);
}

function makeSelfScrubber(userAgent, ownDomain = 'webmcp.hu') {
  const parts = variants(userAgent).map(esc);
  parts.push(esc(ownDomain), esc(encodeURIComponent(ownDomain)));
  // A prober-név is a saját nyomunk, akárhogy is csonkolják.
  parts.push('WebMCPHU[A-Za-z0-9%\\\\/.+-]*');
  const re = new RegExp(parts.join('|'), 'gi');
  return (text) => (text ? text.replace(re, ' ') : text);
}

module.exports = { makeSelfScrubber, variants };
