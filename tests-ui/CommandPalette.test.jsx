import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import axe from './axe.js';

const mockPush = vi.fn();
const mockPathname = vi.fn(() => '/');

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => mockPathname(),
}));

const listInvoicesMock = vi.fn();

vi.mock('../lib/api.js', () => ({
  listInvoices: (...args) => listInvoicesMock(...args),
}));

const listSavedSearchesMock = vi.fn();

vi.mock('../lib/savedSearches.js', () => ({
  listSavedSearches: (...args) => listSavedSearchesMock(...args),
}));

const followedIdsMock = vi.fn();

vi.mock('../lib/notifications/store.js', () => ({
  getFollowedIds: () => followedIdsMock(),
}));

import CommandPalette from '../components/CommandPalette.jsx';

const NAV = [
  { href: '/', labelKey: 'nav.home' },
  { href: '/invoices', labelKey: 'nav.invoices' },
  { href: '/watchlist', labelKey: 'nav.watchlist' },
];

const DICT = {
  'nav.home': 'Home',
  'nav.invoices': 'Invoices',
  'nav.watchlist': 'Watchlist',
  'commandPalette.title': 'Command palette',
  'commandPalette.placeholder': 'Search pages, invoices and saved searches',
  'commandPalette.results': '{count} results',
  'commandPalette.noResults': 'No results',
  'commandPalette.section.pages': 'Pages',
  'commandPalette.section.invoices': 'Invoices',
  'commandPalette.section.savedSearches': 'Saved searches',
  'commandPalette.section.watchlist': 'Watchlist',
  'commandPalette.open': 'Open command palette',
};

function t(key, vars = {}) {
  let value = DICT[key] ?? key;
  for (const [k, v] of Object.entries(vars)) {
    value = value.replace(`{${k}}`, String(v));
  }
  return value;
}

function renderPalette(props = {}) {
  return render(
    <CommandPalette
      nav={NAV}
      t={t}
      locale="en"
      {...props}
    />,
  );
}

function getTrigger() {
  return screen.getByRole('button', { name: /open command palette/i });
}

function getCombobox() {
  return screen.getByRole('combobox');
}

function getOptions() {
  return screen.getAllByRole('option');
}

function activeOptionId() {
  return getCombobox().getAttribute('aria-activedescendant');
}

function activeOption() {
  const id = activeOptionId();
  if (!id) return null;
  return document.getElementById(id);
}

beforeEach(() => {
  mockPush.mockReset();
  mockPathname.mockReturnValue('/');
  listInvoicesMock.mockReset();
  listInvoicesMock.mockResolvedValue([
    { id: 'inv-1', number: 'INV-001', title: 'Alpha invoice' },
    { id: 'inv-2', number: 'INV-002', title: 'Beta invoice' },
  ]);
  listSavedSearchesMock.mockReset();
  listSavedSearchesMock.mockReturnValue([
    { id: 's-1', name: 'Open invoices', query: 'status=open' },
  ]);
  followedIdsMock.mockReset();
  followedIdsMock.mockReturnValue(['inv-1']);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('CommandPalette', () => {
  it('opens on Ctrl+K', async () => {
    renderPalette();
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeTruthy();
    });
    expect(getCombobox()).toBeTruthy();
  });

  it('opens on Cmd+K (metaKey)', async () => {
    renderPalette();
    fireEvent.keyDown(document, { key: 'k', metaKey: true });

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeTruthy();
    });
  });

  it('ignores Ctrl/Cmd+K while focus is inside a text input', async () => {
    render(
      <div>
        <input aria-label="Search" type="text" />
        <CommandPalette nav={NAV} t={t} locale="en" />
      </div>,
    );

    const input = screen.getByLabelText('Search');
    input.focus();
    expect(document.activeElement).toBe(input);

    fireEvent.keyDown(input, { key: 'k', ctrlKey: true });
    fireEvent.keyDown(input, { key: 'k', metaKey: true });

    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('moves the active option with ArrowDown/ArrowUp/Home/End and updates aria-activedescendant', async () => {
    renderPalette();
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());

    const options = getOptions();
    expect(options.length).toBeGreaterThan(1);

    // Initial active option should be the first one.
    expect(activeOptionId()).toBe(options[0].id);

    fireEvent.keyDown(getCombobox(), { key: 'ArrowDown' });
    expect(activeOptionId()).toBe(options[1].id);

    fireEvent.keyDown(getCombobox(), { key: 'ArrowDown' });
    expect(activeOptionId()).toBe(options[2].id);

    fireEvent.keyDown(getCombobox(), { key: 'ArrowUp' });
    expect(activeOptionId()).toBe(options[1].id);

    fireEvent.keyDown(getCombobox(), { key: 'End' });
    expect(activeOptionId()).toBe(options[options.length - 1].id);

    fireEvent.keyDown(getCombobox(), { key: 'Home' });
    expect(activeOptionId()).toBe(options[0].id);
  });

  it('navigates to the selected command on Enter', async () => {
    renderPalette();
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());

    const input = getCombobox();
    fireEvent.change(input, { target: { value: 'invoices' } });

    await waitFor(() => {
      const options = getOptions();
      expect(options.length).toBeGreaterThan(0);
    });

    const options = getOptions();
    const target = options.find((o) => /invoices/i.test(o.textContent));
    expect(target).toBeTruthy();

    // Move selection to the invoices page option if it is not already active.
    while (activeOptionId() !== target.id) {
      fireEvent.keyDown(input, { key: 'ArrowDown' });
    }

    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith('/invoices');
    });
  });

  it('closes on Escape and returns focus to the trigger', async () => {
    renderPalette();
    const trigger = getTrigger();
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    fireEvent.click(trigger);
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());

    fireEvent.keyDown(getCombobox(), { key: 'Escape' });

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(document.activeElement).toBe(trigger);
  });

  it('traps focus inside the dialog', async () => {
    renderPalette();
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());

    const dialog = screen.getByRole('dialog');
    const input = getCombobox();

    // Focus should start inside the dialog.
    expect(dialog.contains(document.activeElement)).toBe(true);

    // Tab from the last focusable element wraps to the first.
    const focusables = dialog.querySelectorAll(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    );
    expect(focusables.length).toBeGreaterThan(0);
    const first = focusables[0];
    const last = focusables[focusables.length - 1];

    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(first);

    first.focus();
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);

    // Focus should remain inside the dialog.
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(input).toBeTruthy();
  });

  it('announces the result count in a live region', async () => {
    renderPalette();
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());

    const live = screen.getByRole('status');
    expect(live.getAttribute('aria-live')).toBe('polite');

    await waitFor(() => {
      const count = getOptions().length;
      expect(live.textContent).toContain(String(count));
    });

    fireEvent.change(getCombobox(), { target: { value: 'zzzz-no-match' } });

    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toMatch(/no results/i);
    });
  });

  it('fetches invoices lazily on first open and does not refetch on reopen', async () => {
    renderPalette();

    expect(listInvoicesMock).not.toHaveBeenCalled();

    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());

    await waitFor(() => {
      expect(listInvoicesMock).toHaveBeenCalledTimes(1);
    });

    fireEvent.keyDown(getCombobox(), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());

    // Give any potential refetch a chance to happen.
    await act(async () => {
      await Promise.resolve();
    });

    expect(listInvoicesMock).toHaveBeenCalledTimes(1);
  });

  it('has no axe violations when open', async () => {
    renderPalette();
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());

    const results = await axe(document.body);
    expect(results.violations).toEqual([]);
  });
});