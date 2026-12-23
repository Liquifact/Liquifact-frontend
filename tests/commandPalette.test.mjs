import test from 'node:test';
import assert from 'node:assert/strict';

import { rankCommands, buildCommands } from '../lib/commandPalette.js';

const nav = [
  { href: '/', labelKey: 'nav.home' },
  { href: '/invoices', labelKey: 'nav.invoices' },
  { href: '/saved-searches', labelKey: 'nav.savedSearches' },
  { href: '/watchlist', labelKey: 'nav.watchlist' },
];

const invoices = [
  { id: 'inv-1', title: 'Invoice 1001', number: '1001', href: '/invoices/inv-1' },
  { id: 'inv-2', title: 'Invoice 1002', number: '1002', href: '/invoices/inv-2' },
];

const savedSearches = [
  { id: 'ss-1', name: 'Open invoices', href: '/saved-searches/ss-1' },
  { id: 'ss-2', name: 'Overdue', href: '/saved-searches/ss-2' },
];

const followedIds = ['inv-1', 'inv-2'];

const t = (key) => {
  const dict = {
    'nav.home': 'Home',
    'nav.invoices': 'Invoices',
    'nav.savedSearches': 'Saved searches',
    'nav.watchlist': 'Watchlist',
    'commandPalette.kinds.page': 'Page',
    'commandPalette.kinds.invoice': 'Invoice',
    'commandPalette.kinds.savedSearch': 'Saved search',
    'commandPalette.kinds.followed': 'Followed',
  };
  return dict[key] ?? key;
};

test('rankCommands returns no results for an empty query', () => {
  const sources = buildCommands({ nav, invoices, savedSearches, followedIds, t });
  assert.deepEqual(rankCommands('', sources), []);
  assert.deepEqual(rankCommands('   ', sources), []);
});

test('rankCommands orders prefix matches before word-start matches before substring matches', () => {
  const sources = [
    { id: 'substring', label: 'My invoice list' },
    { id: 'word-start', label: 'Open Invoice' },
    { id: 'prefix', label: 'Invoice 1001' },
  ];

  const results = rankCommands('invoice', sources);
  assert.deepEqual(
    results.map((r) => r.id),
    ['prefix', 'word-start', 'substring'],
  );
});

test('rankCommands preserves input order for ties', () => {
  const sources = [
    { id: 'a', label: 'Invoice alpha' },
    { id: 'b', label: 'Invoice beta' },
    { id: 'c', label: 'Invoice gamma' },
  ];

  const results = rankCommands('invoice', sources);
  assert.deepEqual(
    results.map((r) => r.id),
    ['a', 'b', 'c'],
  );
});

test('rankCommands matches case-insensitively', () => {
  const sources = [
    { id: 'lower', label: 'invoice 1001' },
    { id: 'upper', label: 'INVOICE 1002' },
    { id: 'mixed', label: 'InVoIcE 1003' },
  ];

  const results = rankCommands('InVoIcE', sources);
  assert.deepEqual(
    results.map((r) => r.id),
    ['lower', 'upper', 'mixed'],
  );
});

test('rankCommands ignores entries that do not match', () => {
  const sources = [
    { id: 'match', label: 'Invoice 1001' },
    { id: 'nomatch', label: 'Watchlist' },
  ];

  const results = rankCommands('invoice', sources);
  assert.deepEqual(
    results.map((r) => r.id),
    ['match'],
  );
});

test('buildCommands maps nav routes, invoices, saved searches and followed ids', () => {
  const commands = buildCommands({ nav, invoices, savedSearches, followedIds, t });

  const byId = new Map(commands.map((c) => [c.id, c]));

  // Nav routes
  for (const item of nav) {
    const command = byId.get(`page:${item.href}`);
    assert.ok(command, `expected command for nav route ${item.href}`);
    assert.equal(command.kind, 'page');
    assert.equal(command.label, t(item.labelKey));
    assert.equal(command.href, item.href);
  }

  // Invoices
  for (const invoice of invoices) {
    const command = byId.get(`invoice:${invoice.id}`);
    assert.ok(command, `expected command for invoice ${invoice.id}`);
    assert.equal(command.kind, 'invoice');
    assert.equal(command.label, invoice.title);
    assert.equal(command.href, invoice.href);
  }

  // Saved searches
  for (const search of savedSearches) {
    const command = byId.get(`savedSearch:${search.id}`);
    assert.ok(command, `expected command for saved search ${search.id}`);
    assert.equal(command.kind, 'savedSearch');
    assert.equal(command.label, search.name);
    assert.equal(command.href, search.href);
  }

  // Followed ids
  for (const id of followedIds) {
    const command = byId.get(`followed:${id}`);
    assert.ok(command, `expected command for followed id ${id}`);
    assert.equal(command.kind, 'followed');
    assert.equal(command.href, `/invoices/${id}`);
  }
});

test('buildCommands uses the provided t function for localized labels', () => {
  const localized = (key) => `ES:${key}`;
  const commands = buildCommands({
    nav: [{ href: '/invoices', labelKey: 'nav.invoices' }],
    invoices: [],
    savedSearches: [],
    followedIds: [],
    t: localized,
  });

  const page = commands.find((c) => c.id === 'page:/invoices');
  assert.ok(page);
  assert.equal(page.label, 'ES:nav.invoices');
});

test('buildCommands handles missing optional sources', () => {
  const commands = buildCommands({
    nav: [{ href: '/', labelKey: 'nav.home' }],
    invoices: undefined,
    savedSearches: undefined,
    followedIds: undefined,
    t,
  });

  assert.equal(commands.length, 1);
  assert.equal(commands[0].id, 'page:/');
  assert.equal(commands[0].label, 'Home');
});