// Pure helpers for the Ctrl/Cmd+K command palette.
// No React or browser APIs here so the module stays unit-testable.

const WORD_BOUNDARY = /[\s\-_/.,:;()[\]{}|+&@#]/;

function normalize(value) {
  return String(value == null ? '' : value)
    .trim()
    .toLowerCase();
}

function isWordStart(text, index) {
  if (index <= 0) return true;
  const prev = text[index - 1];
  if (WORD_BOUNDARY.test(prev)) return true;
  // camelCase boundary: previous char lowercase, current char uppercase
  const cur = text[index];
  if (prev && cur && prev === prev.toLowerCase() && cur === cur.toUpperCase() && prev !== cur.toUpperCase()) {
    return true;
  }
  return false;
}

function scoreMatch(haystack, needle) {
  if (!haystack || !needle) return 0;
  const idx = haystack.indexOf(needle);
  if (idx === -1) return 0;
  if (idx === 0) return 3; // prefix
  if (isWordStart(haystack, idx)) return 2; // word start
  return 1; // substring
}

function commandScore(command, query) {
  const label = normalize(command && command.label);
  const searchText = normalize(command && command.searchText);
  const labelScore = scoreMatch(label, query);
  const searchScore = scoreMatch(searchText, query);
  // Label matches are weighted slightly higher than searchText matches.
  if (labelScore === 0 && searchScore === 0) return 0;
  return Math.max(labelScore * 2, searchScore);
}

/**
 * Rank commands against a query.
 * Prefix matches beat word-start matches, which beat substring matches.
 * Ties preserve the original input order.
 *
 * @param {string} query
 * @param {Array<{id?: string, label?: string, searchText?: string}>} sources
 * @returns {Array} matching commands in ranked order
 */
export function rankCommands(query, sources) {
  const q = normalize(query);
  if (!q) return [];
  const list = Array.isArray(sources) ? sources : [];
  const scored = [];
  for (let i = 0; i < list.length; i += 1) {
    const command = list[i];
    if (!command) continue;
    const score = commandScore(command, q);
    if (score > 0) scored.push({ command, score, index: i });
  }
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.index - b.index;
  });
  return scored.map((entry) => entry.command);
}

function formatAmount(amount) {
  if (amount == null || amount === '') return '';
  const num = Number(amount);
  if (!Number.isFinite(num)) return String(amount);
  try {
    return new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(num);
  } catch {
    return String(num);
  }
}

function invoiceDebtor(invoice) {
  if (!invoice) return '';
  return (
    invoice.debtor ||
    invoice.debtorName ||
    invoice.name ||
    invoice.customer ||
    invoice.counterparty ||
    ''
  );
}

function invoiceAmount(invoice) {
  if (!invoice) return '';
  const raw = invoice.amount != null ? invoice.amount : invoice.faceValue;
  return formatAmount(raw);
}

function buildQueryString(filters) {
  if (!filters) return '';
  if (typeof filters === 'string') {
    const trimmed = filters.trim();
    if (!trimmed) return '';
    return trimmed.startsWith('?') ? trimmed.slice(1) : trimmed;
  }
  if (typeof filters !== 'object') return '';
  const params = new URLSearchParams();
  Object.keys(filters).forEach((key) => {
    const value = filters[key];
    if (value == null || value === '') return;
    if (Array.isArray(value)) {
      value.forEach((item) => {
        if (item != null && item !== '') params.append(key, String(item));
      });
    } else {
      params.append(key, String(value));
    }
  });
  return params.toString();
}

/**
 * Build the flat list of palette commands from app data sources.
 *
 * @param {object} params
 * @param {Array<{href: string, labelKey?: string, label?: string}>} [params.nav]
 * @param {Array<object>} [params.invoices]
 * @param {Array<object>} [params.savedSearches]
 * @param {Array<string|number>} [params.followedIds]
 * @param {(key: string) => string} [params.t]
 * @returns {Array<{id: string, kind: string, label: string, sublabel: string, href: string, searchText: string}>}
 */
export function buildCommands({ nav, invoices, savedSearches, followedIds, t } = {}) {
  const translate = typeof t === 'function' ? t : (key) => key;
  const commands = [];

  // Navigation routes
  (Array.isArray(nav) ? nav : []).forEach((entry, index) => {
    if (!entry || !entry.href) return;
    const label = entry.labelKey ? translate(entry.labelKey) : entry.label || entry.href;
    const sublabel = entry.sublabelKey ? translate(entry.sublabelKey) : entry.sublabel || '';
    commands.push({
      id: `nav:${entry.href}:${index}`,
      kind: 'nav',
      label,
      sublabel,
      href: entry.href,
      searchText: [label, sublabel, entry.href].filter(Boolean).join(' '),
    });
  });

  // Invoices
  (Array.isArray(invoices) ? invoices : []).forEach((invoice, index) => {
    if (!invoice) return;
    const id = invoice.id != null ? invoice.id : invoice.invoiceId;
    if (id == null) return;
    const debtor = invoiceDebtor(invoice);
    const amount = invoiceAmount(invoice);
    const status = invoice.status || '';
    const label = debtor ? `${debtor} · #${id}` : `#${id}`;
    const sublabel = [amount ? `$${amount}` : '', status].filter(Boolean).join(' · ');
    commands.push({
      id: `invoice:${id}:${index}`,
      kind: 'invoice',
      label,
      sublabel,
      href: `/invoices/${encodeURIComponent(String(id))}`,
      searchText: [label, sublabel, String(id), debtor, amount, status].filter(Boolean).join(' '),
    });
  });

  // Saved searches
  (Array.isArray(savedSearches) ? savedSearches : []).forEach((search, index) => {
    if (!search) return;
    const name = search.name || search.label || search.title || '';
    const qs = buildQueryString(search.query != null ? search.query : search.filters);
    const href = qs ? `/marketplace?${qs}` : '/marketplace';
    const label = name || translate('commandPalette.savedSearchFallback') || 'Saved search';
    commands.push({
      id: `savedSearch:${search.id != null ? search.id : index}`,
      kind: 'savedSearch',
      label,
      sublabel: qs ? `?${qs}` : '',
      href,
      searchText: [label, qs, search.id != null ? String(search.id) : ''].filter(Boolean).join(' '),
    });
  });

  // Followed invoices
  (Array.isArray(followedIds) ? followedIds : []).forEach((id, index) => {
    if (id == null || id === '') return;
    const label = `${translate('commandPalette.followedInvoice') || 'Followed invoice'} #${id}`;
    commands.push({
      id: `followed:${id}:${index}`,
      kind: 'followed',
      label,
      sublabel: translate('commandPalette.followedSublabel') || '',
      href: `/invoices/${encodeURIComponent(String(id))}`,
      searchText: [label, String(id), 'followed', 'watchlist'].join(' '),
    });
  });

  return commands;
}

export default { rankCommands, buildCommands };