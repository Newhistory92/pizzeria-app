import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { server } from '../../test/msw/server';
import { onApiAuthError } from '../api/client';
import {
  COMBOS_KEY,
  COUPONS_KEY,
  MARKETING_SUMMARY_KEY,
  PROMOTIONS_KEY,
  REWARDS_KEY,
  useComboMutations,
  useCouponMutations,
  useMarketingSummary,
  usePromotionMutations,
  useRewardMutations,
} from './use-marketing';
import type { MarketingSummary } from './types';

// Mismo motivo que `api.test.ts`: `apiFetch` necesita una base absoluta.
vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost');
afterAll(() => {
  vi.unstubAllEnvs();
});

const TOKEN = 't0k3n';

function buildSummary(overrides: Partial<MarketingSummary> = {}): MarketingSummary {
  return {
    period: { kind: 'daily', from: '2026-12-22', to: '2026-12-22' },
    currentBusinessDate: '2026-12-22',
    rows: [],
    combos: null,
    totalResignedCents: 0,
    ...overrides,
  };
}

function renderWithClient<T>(callback: () => T) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  const { result } = renderHook(callback, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
  return { result, queryClient };
}

describe('useMarketingSummary', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('pide el resumen cuando hay token', async () => {
    const summary = buildSummary();
    server.use(http.get('*/admin/marketing/summary', () => HttpResponse.json(summary)));

    const { result } = renderWithClient(() => useMarketingSummary(TOKEN, 'daily', ''));

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.data).toEqual(summary);
  });

  it('no dispara el resumen sin token', async () => {
    let getCalls = 0;
    server.use(
      http.get('*/admin/marketing/summary', () => {
        getCalls += 1;
        return HttpResponse.json(buildSummary());
      }),
    );

    const { result } = renderWithClient(() => useMarketingSummary('', 'daily', ''));

    // Sin token la query queda deshabilitada: nunca pasa a loading ni pega
    // al backend.
    await waitFor(() => expect(result.current.isFetching).toBe(false));
    expect(result.current.isLoading).toBe(false);
    expect(getCalls).toBe(0);
  });
});

describe('usePromotionMutations', () => {
  it('invalida el resumen además de su propia lista al crear una promo', async () => {
    server.use(
      http.post('*/promotions-admin/promotions', () => HttpResponse.json({ id: 'p1' })),
    );

    const { result, queryClient } = renderWithClient(() => usePromotionMutations(TOKEN));
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    act(() => {
      result.current.create({
        name: 'Martes 2x1',
        discountType: 'percent',
        discountPercent: 50,
        discountAmountCents: null,
        daysOfWeek: [2],
        startTime: '18:00',
        endTime: '23:00',
        active: true,
      });
    });

    await waitFor(() => expect(result.current.isPending).toBe(false));

    const invalidatedKeys = invalidateSpy.mock.calls.map((call) => call[0]?.queryKey);
    expect(invalidatedKeys).toContainEqual(PROMOTIONS_KEY);
    expect(invalidatedKeys).toContainEqual(MARKETING_SUMMARY_KEY);
    expect(result.current.error).toBeNull();
  });

  it('invalida el resumen además de su propia lista al actualizar una promo', async () => {
    server.use(
      http.patch('*/promotions-admin/promotions/p1', () => HttpResponse.json({ id: 'p1' })),
    );

    const { result, queryClient } = renderWithClient(() => usePromotionMutations(TOKEN));
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    act(() => {
      result.current.update('p1', { active: false });
    });

    await waitFor(() => expect(result.current.isPending).toBe(false));

    const invalidatedKeys = invalidateSpy.mock.calls.map((call) => call[0]?.queryKey);
    expect(invalidatedKeys).toContainEqual(PROMOTIONS_KEY);
    expect(invalidatedKeys).toContainEqual(MARKETING_SUMMARY_KEY);
  });

  it('invalida ambas claves también cuando la mutación falla (onSettled, no onSuccess)', async () => {
    server.use(
      http.post('*/promotions-admin/promotions', () =>
        HttpResponse.json({ message: 'error' }, { status: 500 }),
      ),
    );

    const { result, queryClient } = renderWithClient(() => usePromotionMutations(TOKEN));
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    act(() => {
      result.current.create({
        name: 'Martes 2x1',
        discountType: 'percent',
        discountPercent: 50,
        discountAmountCents: null,
        daysOfWeek: [2],
        startTime: '18:00',
        endTime: '23:00',
        active: true,
      });
    });

    await waitFor(() => expect(result.current.isPending).toBe(false));

    expect(result.current.error).not.toBeNull();
    const invalidatedKeys = invalidateSpy.mock.calls.map((call) => call[0]?.queryKey);
    expect(invalidatedKeys).toContainEqual(PROMOTIONS_KEY);
    expect(invalidatedKeys).toContainEqual(MARKETING_SUMMARY_KEY);
  });
});

describe('useCouponMutations', () => {
  it('propaga el 409 del código de cupón duplicado sin pasarlo por el canal de auth', async () => {
    const authListener = vi.fn();
    const unsubscribe = onApiAuthError(authListener);

    server.use(
      http.post('*/promotions-admin/coupons', () =>
        HttpResponse.json({ message: 'Ya existe un cupón con ese código' }, { status: 409 }),
      ),
    );

    const { result } = renderWithClient(() => useCouponMutations(TOKEN));

    act(() => {
      result.current.create({
        code: 'VERANO',
        discountType: 'fixed',
        discountPercent: null,
        discountAmountCents: 500,
        maxDiscountAmountCents: null,
        minOrderAmountCents: 0,
        usageLimitPerUser: null,
        usageLimitTotal: null,
        validFrom: null,
        validTo: null,
        active: true,
      });
    });

    await waitFor(() => expect(result.current.isPending).toBe(false));

    expect(result.current.error?.message).toBe('Ya existe un cupón con ese código');
    // El 409 no es un error de autenticación: nunca debe pasar por el canal
    // que usa `SessionGate` para desloguear ante un 401.
    expect(authListener).not.toHaveBeenCalled();

    unsubscribe();
  });

  it('invalida cupones y el resumen al actualizar un cupón', async () => {
    server.use(
      http.patch('*/promotions-admin/coupons/c1', () => HttpResponse.json({ id: 'c1' })),
    );

    const { result, queryClient } = renderWithClient(() => useCouponMutations(TOKEN));
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    act(() => {
      result.current.update('c1', { active: false });
    });

    await waitFor(() => expect(result.current.isPending).toBe(false));

    const invalidatedKeys = invalidateSpy.mock.calls.map((call) => call[0]?.queryKey);
    expect(invalidatedKeys).toContainEqual(COUPONS_KEY);
    expect(invalidatedKeys).toContainEqual(MARKETING_SUMMARY_KEY);
  });
});

describe('useRewardMutations', () => {
  it('invalida premios y el resumen al crear un premio', async () => {
    server.use(http.post('*/promotions-admin/rewards', () => HttpResponse.json({ id: 'r1' })));

    const { result, queryClient } = renderWithClient(() => useRewardMutations(TOKEN));
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    act(() => {
      result.current.create({
        name: 'Pizza gratis',
        stampsRequired: 10,
        description: '',
        productId: null,
        sizeId: null,
        crustId: null,
        active: true,
      });
    });

    await waitFor(() => expect(result.current.isPending).toBe(false));

    const invalidatedKeys = invalidateSpy.mock.calls.map((call) => call[0]?.queryKey);
    expect(invalidatedKeys).toContainEqual(REWARDS_KEY);
    expect(invalidatedKeys).toContainEqual(MARKETING_SUMMARY_KEY);
  });
});

describe('useComboMutations', () => {
  it('invalida combos y el resumen al crear un combo', async () => {
    server.use(http.post('*/admin/combos', () => HttpResponse.json({ id: 'x1' })));

    const { result, queryClient } = renderWithClient(() => useComboMutations(TOKEN));
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    act(() => {
      result.current.create({
        name: 'Dúo',
        priceCents: 180000,
        items: [{ productId: 'pr1', sizeId: 's1', crustId: 'c1', quantity: 2 }],
      });
    });

    await waitFor(() => expect(result.current.isPending).toBe(false));

    const invalidatedKeys = invalidateSpy.mock.calls.map((call) => call[0]?.queryKey);
    expect(invalidatedKeys).toContainEqual(COMBOS_KEY);
    expect(invalidatedKeys).toContainEqual(MARKETING_SUMMARY_KEY);
  });
});
