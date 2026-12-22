/**
 * Entorno `node` sólo para este archivo (en vez del `jsdom` global de
 * `vitest.config.ts`): el `File`/`Blob` que inyecta jsdom no implementa
 * `bytes()`/`stream()` de forma compatible con cómo `@mswjs/interceptors`
 * arma el `Request` real para el handler de `uploadProductImage` — un bug
 * del entorno de test (ver vitest-dev/vitest#4327 y afines), no del código
 * bajo prueba. El resto de los tests de este archivo no toca el DOM, así
 * que corren igual bajo `node`.
 * @vitest-environment node
 */
import { http, HttpResponse } from 'msw';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { server } from '../../test/msw/server';
import {
  createProduct,
  deleteProduct,
  fetchCategories,
  fetchIngredients,
  fetchProduct,
  fetchProducts,
  fetchSizes,
  setProductAvailability,
  updateProduct,
  uploadProductImage,
} from './api';
import type { ProductDetail, ProductFormInput, ProductListItem } from './types';

// Bajo el entorno `jsdom` (el del resto del proyecto) una URL relativa como
// `/admin/products` se resuelve contra `window.location`; acá, sin DOM, el
// `fetch` nativo de Node la rechaza por no ser absoluta. `apiFetch` antepone
// `NEXT_PUBLIC_API_URL` recién al llamarlo, así que alcanza con darle un host
// explícito acá antes de que corra el primer test. `vi.stubEnv` (en vez de
// asignar `process.env` directo) + `vi.unstubAllEnvs()` en `afterAll` es la
// forma autolimpiante de Vitest para esto: Vitest no garantiza aislar
// `process.env` entre archivos que comparten worker/fork (a diferencia del
// registro de módulos, que sí se resetea con `isolate: true`), así que una
// asignación directa sin deshacer podría filtrarse a otro archivo de test
// del mismo worker.
vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost');
afterAll(() => {
  vi.unstubAllEnvs();
});

const TOKEN = 't0k3n';

function buildListItem(overrides: Partial<ProductListItem> = {}): ProductListItem {
  return {
    id: 'product-1',
    categoryId: 'category-1',
    categoryName: 'Pizzas',
    name: 'Muzzarella',
    imageThumbUrl: null,
    active: true,
    deletedAt: null,
    fromPriceCents: 450000,
    activeSizeCount: 2,
    ...overrides,
  };
}

function buildDetail(overrides: Partial<ProductDetail> = {}): ProductDetail {
  return {
    id: 'product-1',
    categoryId: 'category-1',
    name: 'Muzzarella',
    description: null,
    imageUrl: null,
    imageThumbUrl: null,
    allowsHalves: true,
    active: true,
    deletedAt: null,
    sizes: [
      { sizeId: 'size-1', sizeName: 'Chica', basePriceCents: 450000, active: true },
    ],
    ingredients: [],
    ...overrides,
  };
}

describe('fetchProducts', () => {
  it('pide la lista de productos con el token', async () => {
    let authHeader: string | null = null;
    const item = buildListItem();
    server.use(
      http.get('*/admin/products', ({ request }) => {
        authHeader = request.headers.get('authorization');
        return HttpResponse.json([item]);
      }),
    );

    await expect(fetchProducts(TOKEN)).resolves.toEqual([item]);
    expect(authHeader).toBe(`Bearer ${TOKEN}`);
  });
});

describe('fetchProduct', () => {
  it('pide el detalle de un producto por id', async () => {
    const detail = buildDetail();
    server.use(
      http.get('*/admin/products/:id', ({ params }) => {
        expect(params.id).toBe('product-1');
        return HttpResponse.json(detail);
      }),
    );

    await expect(fetchProduct(TOKEN, 'product-1')).resolves.toEqual(detail);
  });
});

describe('fetchCategories', () => {
  it('pide las categorías para el selector del editor', async () => {
    const categories = [{ id: 'category-1', name: 'Pizzas', sortOrder: 0, active: true }];
    server.use(http.get('*/admin/categories', () => HttpResponse.json(categories)));

    await expect(fetchCategories(TOKEN)).resolves.toEqual(categories);
  });
});

describe('fetchSizes', () => {
  it('pide los tamaños para el selector del editor', async () => {
    const sizes = [{ id: 'size-1', name: 'Chica', sortOrder: 0 }];
    server.use(http.get('*/admin/sizes', () => HttpResponse.json(sizes)));

    await expect(fetchSizes(TOKEN)).resolves.toEqual(sizes);
  });
});

describe('fetchIngredients', () => {
  it('pide los insumos para el selector de la receta', async () => {
    const ingredients = [{ id: 'ingredient-1', name: 'Muzzarella', unit: 'kg' }];
    server.use(http.get('*/admin/ingredients', () => HttpResponse.json(ingredients)));

    await expect(fetchIngredients(TOKEN)).resolves.toEqual(ingredients);
  });
});

describe('setProductAvailability', () => {
  it('manda el nuevo estado de disponibilidad', async () => {
    let capturedBody: unknown = null;
    server.use(
      http.patch('*/admin/products/:id/availability', async ({ request }) => {
        capturedBody = await request.json();
        return HttpResponse.json({ ok: true });
      }),
    );

    await expect(setProductAvailability(TOKEN, 'product-1', false)).resolves.toBeUndefined();
    expect(capturedBody).toEqual({ active: false });
  });
});

describe('createProduct', () => {
  it('crea un producto y devuelve su id', async () => {
    const input: ProductFormInput = {
      categoryId: 'category-1',
      name: 'Muzzarella',
      description: null,
      allowsHalves: true,
      active: true,
      sizes: [{ sizeId: 'size-1', basePriceCents: 450000, active: true }],
      ingredients: [],
    };
    let capturedBody: unknown = null;
    server.use(
      http.post('*/admin/products', async ({ request }) => {
        capturedBody = await request.json();
        return HttpResponse.json({ id: 'product-1', ...input, deletedAt: null });
      }),
    );

    await expect(createProduct(TOKEN, input)).resolves.toMatchObject({ id: 'product-1' });
    expect(capturedBody).toEqual(input);
  });
});

describe('updateProduct', () => {
  it('manda sólo los campos presentes', async () => {
    let capturedBody: unknown = null;
    server.use(
      http.patch('*/admin/products/:id', async ({ request }) => {
        capturedBody = await request.json();
        return HttpResponse.json({ id: 'product-1' });
      }),
    );

    await expect(updateProduct(TOKEN, 'product-1', { active: false })).resolves.toBeUndefined();
    expect(capturedBody).toEqual({ active: false });
  });

  it('propaga el mensaje del backend en un error', async () => {
    server.use(
      http.patch('*/admin/products/:id', () =>
        HttpResponse.json({ message: 'categoryId no existe' }, { status: 400 }),
      ),
    );

    await expect(updateProduct(TOKEN, 'product-1', { categoryId: 'nope' })).rejects.toMatchObject(
      { status: 400, message: 'categoryId no existe' },
    );
  });
});

describe('uploadProductImage', () => {
  it('manda FormData sin Content-Type propio', async () => {
    let contentType: string | null = null;
    let rawBody = '';
    server.use(
      http.post('*/admin/products/:id/image', async ({ request }) => {
        contentType = request.headers.get('content-type');
        rawBody = await request.text();
        return HttpResponse.json({ imageUrl: '/x.webp', imageThumbUrl: '/x-thumb.webp' });
      }),
    );

    const file = new File(['contenido'], 'foto.png', { type: 'image/png' });
    await expect(uploadProductImage(TOKEN, 'product-1', file)).resolves.toBeUndefined();

    // El browser (acá, undici/MSW) pone el boundary del multipart por su
    // cuenta — si `apiFetch` o este módulo fijaran `Content-Type` a mano
    // sobre un `FormData`, este header no tendría el `boundary=` que separa
    // las partes y el backend no podría parsear el archivo.
    expect(contentType).toContain('multipart/form-data');
    expect(contentType).toContain('boundary=');
    expect(rawBody).toContain('name="file"');
    expect(rawBody).toContain('filename="foto.png"');
    expect(rawBody).toContain('contenido');
  });
});

describe('deleteProduct', () => {
  it('borra el producto', async () => {
    server.use(http.delete('*/admin/products/:id', () => HttpResponse.json({ ok: true })));

    await expect(deleteProduct(TOKEN, 'product-1')).resolves.toBeUndefined();
  });
});
