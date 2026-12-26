import { http, HttpResponse } from 'msw';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { server } from '../../test/msw/server';
import {
  createCombo,
  createCoupon,
  createPromotion,
  createReward,
  fetchCombos,
  fetchCoupons,
  fetchCrusts,
  fetchMarketingSummary,
  fetchPromotions,
  fetchRewards,
  updateCombo,
  updateCoupon,
  updatePromotion,
  updateReward,
} from './api';

// Mismo criterio que `lib/products/api.test.ts`: `apiFetch` antepone
// `NEXT_PUBLIC_API_URL` al path, así que hace falta un host absoluto.
vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost');
afterAll(() => {
  vi.unstubAllEnvs();
});

const TOKEN = 't0k3n';

/** Registra la URL (path + query) de cada request que llega al handler. */
function captureUrl(method: 'get' | 'post' | 'patch', path: string, body: object = []) {
  const seen: string[] = [];
  server.use(
    http[method](`http://localhost${path}`, ({ request }) => {
      seen.push(new URL(request.url).pathname + new URL(request.url).search);
      return HttpResponse.json(body);
    }),
  );
  return seen;
}

describe('fetchMarketingSummary', () => {
  it('pide el resumen con period y sin date cuando no se pasa', async () => {
    const seen = captureUrl('get', '/admin/marketing/summary', {});
    await fetchMarketingSummary(TOKEN, 'daily');
    expect(seen).toEqual(['/admin/marketing/summary?period=daily']);
  });

  it('agrega date cuando se pasa', async () => {
    const seen = captureUrl('get', '/admin/marketing/summary', {});
    await fetchMarketingSummary(TOKEN, 'weekly', '2026-12-20');
    expect(seen).toEqual(['/admin/marketing/summary?period=weekly&date=2026-12-20']);
  });
});

describe('fetchCrusts', () => {
  it('pega a /admin/crusts', async () => {
    const seen = captureUrl('get', '/admin/crusts');
    await fetchCrusts(TOKEN);
    expect(seen).toEqual(['/admin/crusts']);
  });
});

describe('ABM de promociones, cupones y premios', () => {
  it('pega al prefijo promotions-admin para promos', async () => {
    const seen = captureUrl('get', '/promotions-admin/promotions');
    await fetchPromotions(TOKEN);
    expect(seen).toEqual(['/promotions-admin/promotions']);
  });

  it('pega al prefijo promotions-admin para el ABM de cupones', async () => {
    const seen = captureUrl('get', '/promotions-admin/coupons');
    await fetchCoupons(TOKEN);
    expect(seen).toEqual(['/promotions-admin/coupons']);
  });

  it('pega al prefijo promotions-admin para premios', async () => {
    const seen = captureUrl('get', '/promotions-admin/rewards');
    await fetchRewards(TOKEN);
    expect(seen).toEqual(['/promotions-admin/rewards']);
  });

  it('crea y actualiza promos con POST y PATCH', async () => {
    const posted = captureUrl('post', '/promotions-admin/promotions', { id: 'p1' });
    const patched = captureUrl('patch', '/promotions-admin/promotions/p1', { id: 'p1' });
    await createPromotion(TOKEN, {
      name: 'Martes 2x1',
      discountType: 'percent',
      discountPercent: 50,
      discountAmountCents: null,
      daysOfWeek: [2],
      startTime: '18:00',
      endTime: '23:00',
      active: true,
    });
    await updatePromotion(TOKEN, 'p1', { active: false });
    expect(posted).toEqual(['/promotions-admin/promotions']);
    expect(patched).toEqual(['/promotions-admin/promotions/p1']);
  });

  it('crea y actualiza cupones y premios', async () => {
    const couponPost = captureUrl('post', '/promotions-admin/coupons', { id: 'c1' });
    const couponPatch = captureUrl('patch', '/promotions-admin/coupons/c1', { id: 'c1' });
    const rewardPost = captureUrl('post', '/promotions-admin/rewards', { id: 'r1' });
    const rewardPatch = captureUrl('patch', '/promotions-admin/rewards/r1', { id: 'r1' });
    await createCoupon(TOKEN, {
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
    await updateCoupon(TOKEN, 'c1', { active: false });
    await createReward(TOKEN, {
      name: 'Pizza gratis',
      stampsRequired: 10,
      description: '',
      productId: null,
      sizeId: null,
      crustId: null,
      active: true,
    });
    await updateReward(TOKEN, 'r1', { active: false });
    expect(couponPost).toEqual(['/promotions-admin/coupons']);
    expect(couponPatch).toEqual(['/promotions-admin/coupons/c1']);
    expect(rewardPost).toEqual(['/promotions-admin/rewards']);
    expect(rewardPatch).toEqual(['/promotions-admin/rewards/r1']);
  });
});

describe('combos', () => {
  it('pega a /admin/combos para los combos', async () => {
    const seen = captureUrl('get', '/admin/combos');
    await fetchCombos(TOKEN);
    expect(seen).toEqual(['/admin/combos']);
  });

  it('crea y actualiza combos contra /admin/combos', async () => {
    const posted = captureUrl('post', '/admin/combos', { id: 'x1' });
    const patched = captureUrl('patch', '/admin/combos/x1', { id: 'x1' });
    await createCombo(TOKEN, {
      name: 'Dúo',
      priceCents: 180000,
      items: [{ productId: 'pr1', sizeId: 's1', crustId: 'c1', quantity: 2 }],
    });
    await updateCombo(TOKEN, 'x1', { active: false });
    expect(posted).toEqual(['/admin/combos']);
    expect(patched).toEqual(['/admin/combos/x1']);
  });
});
