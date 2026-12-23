/**
 * Entorno `node`, mismo motivo que `lib/products/api.test.ts`: este archivo
 * no toca el DOM, así que corre igual bajo `node` sin el `jsdom` global de
 * `vitest.config.ts` — y así una URL relativa resuelta contra
 * `NEXT_PUBLIC_API_URL` (en vez de `window.location`) alcanza para que
 * `fetch` la acepte.
 * @vitest-environment node
 */
import { http, HttpResponse } from 'msw';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { server } from '../../test/msw/server';
import {
  archiveIngredient,
  createIngredient,
  fetchMovements,
  fetchStockIngredients,
  registerMovement,
  restoreIngredient,
  updateIngredient,
} from './api';
import type { IngredientFormInput, StockIngredient, StockMovement } from './types';

vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost');
afterAll(() => {
  vi.unstubAllEnvs();
});

const TOKEN = 't0k3n';

function buildIngredient(overrides: Partial<StockIngredient> = {}): StockIngredient {
  return {
    ingredientId: 'ingredient-1',
    name: 'Muzzarella',
    unit: 'kg',
    stockQuantity: '10.000',
    minStock: '2.000',
    belowMinimum: false,
    costPerUnitCents: 150000,
    lastPurchaseCostCents: 140000,
    archived: false,
    unitLocked: true,
    ...overrides,
  };
}

function buildMovement(overrides: Partial<StockMovement> = {}): StockMovement {
  return {
    id: 'movement-1',
    ingredientId: 'ingredient-1',
    ingredientName: 'Muzzarella',
    type: 'purchase',
    quantity: '5.000',
    reason: null,
    orderNumber: null,
    createdByName: 'Admin',
    unitCostCents: 140000,
    createdAt: '2026-12-22T12:00:00.000Z',
    ...overrides,
  };
}

describe('fetchStockIngredients', () => {
  it('manda el token y el query includeArchived', async () => {
    let authHeader: string | null = null;
    let url = '';
    const item = buildIngredient();
    server.use(
      http.get('*/admin/inventory/ingredients', ({ request }) => {
        authHeader = request.headers.get('authorization');
        url = request.url;
        return HttpResponse.json([item]);
      }),
    );

    await expect(fetchStockIngredients(TOKEN, true)).resolves.toEqual([item]);
    expect(authHeader).toBe(`Bearer ${TOKEN}`);
    expect(new URL(url).searchParams.get('includeArchived')).toBe('true');
  });

  it('manda includeArchived=false explícito cuando no se incluyen archivados', async () => {
    let url = '';
    server.use(
      http.get('*/admin/inventory/ingredients', ({ request }) => {
        url = request.url;
        return HttpResponse.json([]);
      }),
    );

    await fetchStockIngredients(TOKEN, false);
    expect(new URL(url).searchParams.get('includeArchived')).toBe('false');
  });
});

describe('fetchMovements', () => {
  it('pega a /admin/inventory/movements/detailed, nunca al compartido', async () => {
    const movement = buildMovement();
    let hitSharedEndpoint = false;
    server.use(
      http.get('*/admin/inventory/movements', () => {
        hitSharedEndpoint = true;
        return HttpResponse.json([]);
      }),
      http.get('*/admin/inventory/movements/detailed', ({ request }) => {
        const url = new URL(request.url);
        expect(url.searchParams.get('ingredientId')).toBe('ingredient-1');
        expect(url.searchParams.get('limit')).toBe('20');
        return HttpResponse.json([movement]);
      }),
    );

    await expect(
      fetchMovements(TOKEN, { ingredientId: 'ingredient-1', limit: 20 }),
    ).resolves.toEqual([movement]);
    expect(hitSharedEndpoint).toBe(false);
  });
});

describe('registerMovement', () => {
  it('manda type, quantity y reason en el cuerpo', async () => {
    let capturedBody: unknown = null;
    server.use(
      http.post('*/admin/inventory/movements', async ({ request }) => {
        capturedBody = await request.json();
        return HttpResponse.json({ ok: true, stockQuantity: '15.000' });
      }),
    );

    await expect(
      registerMovement(TOKEN, {
        ingredientId: 'ingredient-1',
        type: 'purchase',
        quantity: 5,
        reason: 'Reposición',
      }),
    ).resolves.toBeUndefined();

    expect(capturedBody).toEqual({
      ingredientId: 'ingredient-1',
      type: 'purchase',
      quantity: 5,
      reason: 'Reposición',
    });
  });

  it('omite unitCostCents cuando no se pasa', async () => {
    let capturedBody: unknown = null;
    server.use(
      http.post('*/admin/inventory/movements', async ({ request }) => {
        capturedBody = await request.json();
        return HttpResponse.json({ ok: true, stockQuantity: '15.000' });
      }),
    );

    await registerMovement(TOKEN, {
      ingredientId: 'ingredient-1',
      type: 'waste',
      quantity: 1,
      reason: 'Se rompió',
    });

    expect(capturedBody).not.toBeNull();
    expect('unitCostCents' in (capturedBody as Record<string, unknown>)).toBe(false);
  });

  it('manda unitCostCents: 0 cuando el precio es cero', async () => {
    let capturedBody: unknown = null;
    server.use(
      http.post('*/admin/inventory/movements', async ({ request }) => {
        capturedBody = await request.json();
        return HttpResponse.json({ ok: true, stockQuantity: '15.000' });
      }),
    );

    await registerMovement(TOKEN, {
      ingredientId: 'ingredient-1',
      type: 'purchase',
      quantity: 3,
      unitCostCents: 0,
    });

    // La prueba genuina de que `0` no se pierde: la clave tiene que estar
    // PRESENTE en el cuerpo con valor `0`, no ausente y no `undefined`.
    expect(capturedBody).not.toBeNull();
    expect('unitCostCents' in (capturedBody as Record<string, unknown>)).toBe(true);
    expect((capturedBody as Record<string, unknown>).unitCostCents).toBe(0);
  });
});

describe('createIngredient', () => {
  it('crea un insumo y devuelve su id', async () => {
    const input: IngredientFormInput = {
      name: 'Harina 000',
      unit: 'kg',
      minStock: '5.000',
      costPerUnitCents: 80000,
    };
    let capturedBody: unknown = null;
    server.use(
      http.post('*/admin/ingredients', async ({ request }) => {
        capturedBody = await request.json();
        return HttpResponse.json({ id: 'ingredient-1' });
      }),
    );

    await expect(createIngredient(TOKEN, input)).resolves.toEqual({ id: 'ingredient-1' });
    expect(capturedBody).toEqual(input);
  });
});

describe('updateIngredient', () => {
  it('manda sólo los campos presentes', async () => {
    let capturedBody: unknown = null;
    server.use(
      http.patch('*/admin/ingredients/:id', async ({ request }) => {
        capturedBody = await request.json();
        return HttpResponse.json({ ok: true });
      }),
    );

    await expect(
      updateIngredient(TOKEN, 'ingredient-1', { costPerUnitCents: 90000 }),
    ).resolves.toBeUndefined();
    expect(capturedBody).toEqual({ costPerUnitCents: 90000 });
  });
});

describe('archiveIngredient', () => {
  it('archiva el insumo', async () => {
    server.use(
      http.post('*/admin/ingredients/:id/archive', () => HttpResponse.json({ ok: true })),
    );

    await expect(archiveIngredient(TOKEN, 'ingredient-1')).resolves.toBeUndefined();
  });

  it('propaga el mensaje del 409 del backend', async () => {
    const message = 'No se puede archivar: el insumo está en una receta activa';
    server.use(
      http.post('*/admin/ingredients/:id/archive', () =>
        HttpResponse.json({ message }, { status: 409 }),
      ),
    );

    await expect(archiveIngredient(TOKEN, 'ingredient-1')).rejects.toMatchObject({
      status: 409,
      message,
    });
  });
});

describe('restoreIngredient', () => {
  it('restaura el insumo', async () => {
    server.use(
      http.post('*/admin/ingredients/:id/restore', () => HttpResponse.json({ ok: true })),
    );

    await expect(restoreIngredient(TOKEN, 'ingredient-1')).resolves.toBeUndefined();
  });
});
