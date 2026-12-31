'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const { scoreHungarian } = require('../src/hungarian');

const hu = (t, o) => scoreHungarian(t, o).hungarian;

test('magyar szöveget felismer', () => {
  assert.ok(hu('Kapcsolat · Rólunk · Szolgáltatásaink · Árak'));
  assert.ok(hu('Ügyfeleink számára időpontot is tudunk egyeztetni.'));
  assert.ok(hu('Adószám: 12345678-1-42, székhely: Budapest'));
  assert.ok(hu('Elfogadom a sütiket és az adatkezelési tájékoztatót'));
});

test('a .hu TLD és a lang=hu önmagában is elég', () => {
  assert.ok(hu('Widgets for everyone', { host: 'valami.hu' }));
  assert.ok(hu('Widgets for everyone', { lang: 'hu-HU' }));
});

test('NEM magyar: a szomszédos nyelvek ékezetei nem visznek át', () => {
  // Ezek a webmcp.com katalógusából vett VALÓS hamis pozitívok egy naiv
  // diakritika-szűrővel (2026-09-07).
  assert.equal(hu('Originálna Drevenica JEZERSKO 43', { host: 'drevenica.sk' }), false);
  assert.equal(hu('Waísa makes clean, naturally caffeinated guayusa tea', { host: 'waisa.ca' }), false);
  assert.equal(hu('Co w Górach', { host: 'cowgorach.pl' }), false);
  assert.equal(hu('Karol Elói Language Learning — English courses for Brazilians', { host: 'karoleloi.com' }), false);
  assert.equal(hu('APDOMI — Polish property developer in Rzeszów', { host: 'apdomi.pl' }), false);
  assert.equal(hu('Generiske AI-verktøy passer alle', { host: 'puzl.no' }), false);
});

test('NEM magyar: sima angol szöveg', () => {
  assert.equal(hu('Convert PDFs into quizzes and forms in 60 seconds', { host: 'formswrite.com' }), false);
  assert.equal(hu('', { host: 'example.com' }), false);
});

test('a szóhatár működik: az "az" nem illeszkedik az "amazon"-ra', () => {
  assert.equal(hu('Amazon Web Services and Azure hosting', { host: 'aws.com' }), false);
});
