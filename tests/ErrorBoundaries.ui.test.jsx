import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@/lib/i18n/I18nProvider';
import { getDictionary, LOCALE_COOKIE } from '@/lib/i18n';

const { reportErrorMock } = vi.hoisted(() => ({
  reportErrorMock: vi.fn(),
}));

vi.mock('@/lib/observability/reportError', () => ({
  reportError: reportErrorMock,
}));

vi.mock('next/link', () => ({
  default: ({ children, ...props }) => <a {...props}>{children}</a>,
}));

import RootError from '@/app/error';
import MarketplaceError from '@/app/marketplace/error';
import InvoiceDetailError from '@/app/marketplace/[id]/error';
import SubmitError from '@/app/submit/error';
import GlobalError from '@/app/global-error';

const boundaries = [
  ['root', RootError],
  ['marketplace', MarketplaceError],
  ['marketplace-detail', InvoiceDetailError],
  ['submit', SubmitError],
];

function renderEn(ui) {
  return render(
    <I18nProvider locale="en" dict={getDictionary("en")}>
      {ui}
    </I18nProvider>,
  );
}

function renderEs(ui) {
  return render(
    <I18nProvider locale="es" dict={getDictionary("es")}>
      {ui}
    </I18nProvider>,
  );
}

describe('route error boundaries', () => {
  beforeEach(() => {
    reportErrorMock.mockReset();
  });

  it.each(boundaries)('reports %s context once for the same error and retries', async (_name, Boundary) => {
    const error = Object.assign(new Error('render failed'), { digest: 'digest-123' });
    const reset = vi.fn();
    const view = renderEn(<Boundary error={error} reset={reset} />);

    await waitFor(() => expect(reportErrorMock).toHaveBeenCalledTimes(1));
    expect(reportErrorMock).toHaveBeenCalledWith(error, { boundary: _name });

    view.rerender(
      <I18nProvider locale="en" dict={getDictionary("en")}>
        <Boundary error={error} reset={reset} />
      </I18nProvider>,
    );
    expect(reportErrorMock).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('renders root boundary in Spanish', async () => {
    const error = new Error('boom');
    const reset = vi.fn();
    renderEs(<RootError error={error} reset={reset} />);
    await waitFor(() => expect(reportErrorMock).toHaveBeenCalled());
    expect(screen.getByRole('heading', { name: 'Error de la aplicación' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Intentar de nuevo' })).toBeInTheDocument();
  });

  it('renders marketplace boundary in Spanish', async () => {
    const error = new Error('boom');
    renderEs(<MarketplaceError error={error} reset={vi.fn()} />);
    await waitFor(() => expect(reportErrorMock).toHaveBeenCalled());
    expect(screen.getByRole('heading', { name: 'No se pudo cargar el mercado' })).toBeInTheDocument();
  });

  it('renders invoice detail boundary in Spanish', async () => {
    const error = new Error('boom');
    renderEs(<InvoiceDetailError error={error} reset={vi.fn()} />);
    await waitFor(() => expect(reportErrorMock).toHaveBeenCalled());
    expect(screen.getByRole('heading', { name: 'No se pudo cargar la factura' })).toBeInTheDocument();
  });

  it('renders submit boundary in Spanish', async () => {
    const error = new Error('boom');
    renderEs(<SubmitError error={error} reset={vi.fn()} />);
    await waitFor(() => expect(reportErrorMock).toHaveBeenCalled());
    expect(screen.getByRole('heading', { name: 'No se pudo enviar la factura' })).toBeInTheDocument();
  });
});

describe('GlobalError', () => {
  beforeEach(() => {
    reportErrorMock.mockReset();
    document.cookie = `${LOCALE_COOKIE}=; path=/; max-age=0`;
  });

  it('renders English by default (no locale cookie)', async () => {
    const error = new Error('critical');
    render(<GlobalError error={error} reset={vi.fn()} />);
    await waitFor(() => expect(reportErrorMock).toHaveBeenCalledWith(error, { boundary: 'global' }));
    expect(screen.getByRole('heading', { name: 'Application Error' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go home' })).toBeInTheDocument();
  });

  it('renders Spanish when locale cookie is set to es', async () => {
    document.cookie = `${LOCALE_COOKIE}=es; path=/`;
    const error = new Error('critical');
    render(<GlobalError error={error} reset={vi.fn()} />);
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Error de la aplicación' })).toBeInTheDocument(),
    );
    expect(screen.getByRole('button', { name: 'Intentar de nuevo' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ir al inicio' })).toBeInTheDocument();
  });
});
