'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { listInvoices } from '../lib/api';
import { listSavedSearches } from '../lib/savedSearches';
import { buildCommands, rankCommands } from '../lib/commandPalette';
import { useT } from '../lib/i18n/useT';

export const OPEN_COMMAND_PALETTE_EVENT = 'liquifact:open-command-palette';

const NAV_ITEMS = [
  { href: '/', labelKey: 'nav.home' },
  { href: '/invoices', labelKey: 'nav.invoices' },
  { href: '/invoices/new', labelKey: 'nav.newInvoice' },
  { href: '/saved-searches', labelKey: 'nav.savedSearches' },
  { href: '/watchlist', labelKey: 'nav.watchlist' },
  { href: '/notifications', labelKey: 'nav.notifications' },
  { href: '/settings', labelKey: 'nav.settings' },
];

const FOLLOWED_IDS_KEY = 'liquifact:followedIds';

function isEditableTarget(target) {
  if (!target || typeof target !== 'object') return false;
  const tag = typeof target.tagName === 'string' ? target.tagName.toLowerCase() : '';
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  if (target.isContentEditable) return true;
  if (typeof target.getAttribute === 'function') {
    const ce = target.getAttribute('contenteditable');
    if (ce === '' || ce === 'true' || ce === 'plaintext-only') return true;
  }
  return false;
}

function readFollowedIds() {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(FOLLOWED_IDS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v) => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

function readSavedSearches() {
  if (typeof window === 'undefined') return [];
  try {
    const list = listSavedSearches();
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export default function CommandPalette() {
  const router = useRouter();
  const t = useT();
  const baseId = useId();
  const inputId = `${baseId}-input`;
  const listboxId = `${baseId}-listbox`;
  const liveId = `${baseId}-live`;

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [invoices, setInvoices] = useState([]);
  const [savedSearches, setSavedSearches] = useState([]);
  const [followedIds, setFollowedIds] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [loaded, setLoaded] = useState(false);

  const dialogRef = useRef(null);
  const inputRef = useRef(null);
  const previouslyFocusedRef = useRef(null);
  const loadingRef = useRef(false);

  const close = useCallback(() => {
    setOpen(false);
  }, []);

  const openPalette = useCallback(() => {
    if (typeof document !== 'undefined') {
      previouslyFocusedRef.current = document.activeElement;
    }
    setQuery('');
    setActiveIndex(0);
    setOpen(true);
  }, []);

  // Global shortcut + external open event.
  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.defaultPrevented) return;
      const isK = typeof event.key === 'string' && event.key.toLowerCase() === 'k';
      if (!isK) return;
      if (!(event.ctrlKey || event.metaKey)) return;
      if (event.altKey) return;
      if (isEditableTarget(event.target)) return;
      event.preventDefault();
      openPalette();
    };
    const onOpenEvent = () => openPalette();
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener(OPEN_COMMAND_PALETTE_EVENT, onOpenEvent);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener(OPEN_COMMAND_PALETTE_EVENT, onOpenEvent);
    };
  }, [openPalette]);

  // Lazy load data on first open, then cache.
  useEffect(() => {
    if (!open || loaded || loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    setError(null);

    let cancelled = false;
    (async () => {
      try {
        const result = await listInvoices();
        if (cancelled) return;
        const list = Array.isArray(result)
          ? result
          : Array.isArray(result?.invoices)
            ? result.invoices
            : Array.isArray(result?.data)
              ? result.data
              : [];
        setInvoices(list);
      } catch (err) {
        if (cancelled) return;
        setError(err);
      } finally {
        if (!cancelled) {
          setSavedSearches(readSavedSearches());
          setFollowedIds(readFollowedIds());
          setLoading(false);
          setLoaded(true);
          loadingRef.current = false;
        }
      }
    })();

    return () => {
      cancelled = true;
      loadingRef.current = false;
    };
  }, [open, loaded]);

  // Focus management: focus input on open, restore focus on close.
  useEffect(() => {
    if (!open) return;
    const input = inputRef.current;
    if (input) {
      input.focus();
      input.select?.();
    }
    return () => {
      const prev = previouslyFocusedRef.current;
      if (prev && typeof prev.focus === 'function' && document.contains(prev)) {
        prev.focus();
      }
      previouslyFocusedRef.current = null;
    };
  }, [open]);

  // Focus trap while open.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event) => {
      if (event.key !== 'Tab') return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusables = dialog.querySelectorAll(
        'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      if (focusables.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || !dialog.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !dialog.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [open]);

  const nav = useMemo(
    () =>
      NAV_ITEMS.map((item) => ({
        href: item.href,
        label: t(item.labelKey),
      })),
    [t]
  );

  const commands = useMemo(
    () =>
      buildCommands({
        nav,
        invoices,
        savedSearches,
        followedIds,
        t,
      }),
    [nav, invoices, savedSearches, followedIds, t]
  );

  const results = useMemo(() => {
    const ranked = rankCommands(query, commands);
    return Array.isArray(ranked) ? ranked : [];
  }, [query, commands]);

  // Keep active index in range when results change.
  useEffect(() => {
    setActiveIndex((idx) => {
      if (results.length === 0) return 0;
      if (idx >= results.length) return results.length - 1;
      if (idx < 0) return 0;
      return idx;
    });
  }, [results]);

  const optionId = useCallback(
    (index) => `${baseId}-option-${index}`,
    [baseId]
  );

  const activate = useCallback(
    (command) => {
      if (!command) return;
      const href = command.href || command.url || command.path;
      close();
      if (href) {
        router.push(href);
      } else if (typeof command.onSelect === 'function') {
        command.onSelect();
      }
    },
    [close, router]
  );

  const onInputKeyDown = useCallback(
    (event) => {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        if (results.length === 0) return;
        setActiveIndex((idx) => (idx + 1) % results.length);
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        if (results.length === 0) return;
        setActiveIndex((idx) => (idx - 1 + results.length) % results.length);
      } else if (event.key === 'Home') {
        event.preventDefault();
        setActiveIndex(0);
      } else if (event.key === 'End') {
        event.preventDefault();
        setActiveIndex(results.length > 0 ? results.length - 1 : 0);
      } else if (event.key === 'Enter') {
        event.preventDefault();
        activate(results[activeIndex]);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        close();
      }
    },
    [results, activeIndex, activate, close]
  );

  const onDialogKeyDown = useCallback(
    (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
      }
    },
    [close]
  );

  const onBackdropMouseDown = useCallback(
    (event) => {
      if (event.target === event.currentTarget) {
        close();
      }
    },
    [close]
  );

  const activeDescendant =
    open && results.length > 0 && activeIndex >= 0 && activeIndex < results.length
      ? optionId(activeIndex)
      : undefined;

  const resultCountText = useMemo(() => {
    if (loading) return t('commandPalette.loading');
    if (error) return t('commandPalette.error');
    const count = results.length;
    if (count === 0) return t('commandPalette.noResults');
    if (count === 1) return t('commandPalette.resultCountOne');
    return t('commandPalette.resultCount').replace('{count}', String(count));
  }, [loading, error, results.length, t]);

  if (!open) return null;

  return (
    <div
      className="command-palette-backdrop"
      onMouseDown={onBackdropMouseDown}
      role="presentation"
    >
      <div
        ref={dialogRef}
        className="command-palette"
        role="dialog"
        aria-modal="true"
        aria-label={t('commandPalette.title')}
        onKeyDown={onDialogKeyDown}
      >
        <div className="command-palette-header">
          <input
            ref={inputRef}
            id={inputId}
            className="command-palette-input"
            type="text"
            role="combobox"
            aria-expanded={results.length > 0}
            aria-controls={listboxId}
            aria-autocomplete="list"
            aria-activedescendant={activeDescendant}
            aria-label={t('commandPalette.inputLabel')}
            placeholder={t('commandPalette.placeholder')}
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={onInputKeyDown}
          />
          <button
            type="button"
            className="command-palette-close"
            onClick={close}
            aria-label={t('commandPalette.close')}
          >
            ×
          </button>
        </div>

        <div id={liveId} className="sr-only" role="status" aria-live="polite">
          {resultCountText}
        </div>

        {loading ? (
          <div className="command-palette-status" role="presentation">
            {t('commandPalette.loading')}
          </div>
        ) : error ? (
          <div className="command-palette-status" role="alert">
            {t('commandPalette.error')}
          </div>
        ) : results.length === 0 ? (
          <div className="command-palette-empty" role="presentation">
            {t('commandPalette.noResults')}
          </div>
        ) : (
          <ul
            id={listboxId}
            className="command-palette-list"
            role="listbox"
            aria-label={t('commandPalette.resultsLabel')}
          >
            {results.map((command, index) => {
              const selected = index === activeIndex;
              const label = command.label || command.title || command.name || '';
              const section = command.section || command.group;
              return (
                <li
                  key={command.id || `${label}-${index}`}
                  id={optionId(index)}
                  role="option"
                  aria-selected={selected}
                  className={
                    selected
                      ? 'command-palette-option command-palette-option--active'
                      : 'command-palette-option'
                  }
                  onMouseEnter={() => setActiveIndex(index)}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    activate(command);
                  }}
                >
                  <span className="command-palette-option-label">{label}</span>
                  {section ? (
                    <span className="command-palette-option-section">
                      {section}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
</｜｜DSML｜｜ parameter>
</｜｜DSML｜｜ invoke>
</｜｜DSML｜｜ calls>