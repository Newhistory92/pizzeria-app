import { act, render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { File as NodeFile } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { server } from '../../../test/msw/server';
import { SessionGate } from '../../../components/session/session-gate';
import { clearSession, saveSession } from '../../../lib/auth/session';
import type { Session, Role } from '../../../lib/auth/session';
import type { CategoryOption, ProductDetail, ProductListItem, SizeOption } from '../../../lib/products/types';
import ProductosPage from './page';

const redirectSpy = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: redirectSpy }),
}));

const TOKEN = 't0k3n';

function aSession(role: Role): Session {
  return {
    accessToken: TOKEN,
    expiresAt: Date.now() + 60 * 60_000,
    user: { id: 'u1', email: 'ana@pizzeria.com', name: 'Ana', role },
  };
}

function buildProduct(overrides: Partial<ProductListItem> = {}): ProductListItem {
  return {
    id: 'p1',
    categoryId: 'cat-pizzas',
    categoryName: 'Pizzas',
    name: 'Muzzarella',
    imageThumbUrl: null,
    active: true,
    deletedAt: null,
    fromPriceCents: 450000,
    activeSizeCount: 1,
    ...overrides,
  };
}

const CATEGORIES: CategoryOption[] = [{ id: 'cat-pizzas', name: 'Pizzas', sortOrder: 0, active: true }];
const SIZES: SizeOption[] = [{ id: 'size-chica', name: 'Chica', sortOrder: 0 }];

const PRODUCT_DETAIL: ProductDetail = {
  id: 'p1',
  categoryId: 'cat-pizzas',
  name: 'Muzzarella',
  description: null,
  imageUrl: null,
  imageThumbUrl: null,
  allowsHalves: true,
  active: true,
  deletedAt: null,
  sizes: [{ sizeId: 'size-chica', sizeName: 'Chica', basePriceCents: 450000, active: true }],
  ingredients: [],
};

function mockProducts(products: ProductListItem[]) {
  server.use(http.get('*/admin/products', () => HttpResponse.json(products)));
}

function mockCategoriesAndSizes() {
  server.use(
    http.get('*/admin/categories', () => HttpResponse.json(CATEGORIES)),
    http.get('*/admin/sizes', () => HttpResponse.json(SIZES)),
    http.get('*/admin/ingredients', () => HttpResponse.json([])),
  );
}

/** Mismo motivo que en `product-editor.test.tsx`: `node:buffer`'s `File` es compatible con el `Request` real que arma MSW, el `File` global de jsdom no. */
function makeTestFile(name = 'foto.png'): File {
  return new NodeFile(['foto'], name, { type: 'image/png' }) as unknown as File;
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <SessionGate>
        <ProductosPage />
      </SessionGate>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  clearSession();
  redirectSpy.mockClear();
});

afterEach(() => {
  clearSession();
});

describe('/productos', () => {
  it('muestra la grilla con los productos del backend', async () => {
    saveSession(aSession('staff'));
    mockProducts([buildProduct()]);

    renderPage();

    expect(await screen.findByText('Muzzarella')).toBeInTheDocument();
  });

  it('admin ve "Nuevo producto" y puede abrir el editor', async () => {
    saveSession(aSession('admin'));
    mockProducts([buildProduct()]);
    mockCategoriesAndSizes();

    renderPage();

    const newButton = await screen.findByRole('button', { name: 'Nuevo producto' });
    act(() => {
      newButton.click();
    });

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Nuevo producto')).toBeInTheDocument();
    // Las categorías/tamaños llegaron (admin: las queries están habilitadas).
    expect(within(dialog).getByRole('option', { name: 'Pizzas' })).toBeInTheDocument();
  });

  it('staff no ve "Nuevo producto" ni puede abrir el editor', async () => {
    saveSession(aSession('staff'));
    mockProducts([buildProduct()]);

    renderPage();

    await screen.findByText('Muzzarella');

    expect(screen.queryByRole('button', { name: 'Nuevo producto' })).not.toBeInTheDocument();

    const cardButton = screen.getByRole('button', { name: 'Editar Muzzarella' });
    expect(cardButton).toBeDisabled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('staff no dispara ninguna llamada a /admin/categories ni /admin/sizes', async () => {
    saveSession(aSession('staff'));
    mockProducts([buildProduct()]);
    const categoriesSpy = vi.fn();
    const sizesSpy = vi.fn();
    server.use(
      http.get('*/admin/categories', () => {
        categoriesSpy();
        return HttpResponse.json(CATEGORIES);
      }),
      http.get('*/admin/sizes', () => {
        sizesSpy();
        return HttpResponse.json(SIZES);
      }),
    );

    renderPage();

    await screen.findByText('Muzzarella');
    // Le da tiempo a cualquier llamado que pudiera haber quedado en vuelo.
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(categoriesSpy).not.toHaveBeenCalled();
    expect(sizesSpy).not.toHaveBeenCalled();
  });

  it('staff no dispara el fetch de insumos', async () => {
    saveSession(aSession('staff'));
    mockProducts([buildProduct()]);
    const ingredientsSpy = vi.fn();
    server.use(
      http.get('*/admin/ingredients', () => {
        ingredientsSpy();
        return HttpResponse.json([]);
      }),
    );

    renderPage();

    await screen.findByText('Muzzarella');
    // Le da tiempo a cualquier llamado que pudiera haber quedado en vuelo.
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(ingredientsSpy).not.toHaveBeenCalled();
  });

  it('staff puede tocar el interruptor de disponibilidad', async () => {
    saveSession(aSession('staff'));
    mockProducts([buildProduct({ active: true })]);
    server.use(
      http.patch('*/admin/products/p1/availability', () => HttpResponse.json({ ok: true })),
    );

    renderPage();

    const toggle = await screen.findByRole('switch', { name: 'Disponibilidad de Muzzarella' });
    expect(toggle).toHaveAttribute('aria-checked', 'true');

    act(() => {
      toggle.click();
    });

    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'false'));
  });

  it('muestra el error cuando la carga de la lista falla', async () => {
    saveSession(aSession('admin'));
    server.use(
      http.get('*/admin/products', () => HttpResponse.json({ message: 'no se pudo' }, { status: 500 })),
    );

    renderPage();

    expect(await screen.findByText(/no se pudieron cargar los productos/i)).toBeInTheDocument();
  });

  it('un fallo de imagen tras guardar muestra el aviso como alerta visible, tras cerrarse el editor', async () => {
    saveSession(aSession('admin'));
    mockProducts([buildProduct()]);
    mockCategoriesAndSizes();
    server.use(
      http.get('*/admin/products/p1', () => HttpResponse.json(PRODUCT_DETAIL)),
      http.patch('*/admin/products/p1', () => HttpResponse.json({ ok: true })),
      http.post('*/admin/products/p1/image', () =>
        HttpResponse.json({ message: 'no se pudo subir' }, { status: 500 }),
      ),
    );

    renderPage();

    const cardButton = await screen.findByRole('button', { name: 'Editar Muzzarella' });
    act(() => {
      cardButton.click();
    });

    await screen.findByDisplayValue('Muzzarella');
    fireEvent.change(screen.getByLabelText('Foto'), { target: { files: [makeTestFile()] } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/foto/i);
  });

  /**
   * Revisión Task 10 (Important): el banner de un fallo de foto ANTERIOR no
   * puede sobrevivir a la próxima vez que se abre el editor — ni tras un
   * cierre normal (Cerrar/Cancelar) ni tras un guardado totalmente exitoso
   * en esa apertura siguiente. Sin el fix, quedaba pegado en pantalla el
   * resto de la sesión.
   */
  it('al volver a abrir el editor después de un fallo de foto, el aviso viejo ya no se muestra', async () => {
    saveSession(aSession('admin'));
    mockProducts([buildProduct()]);
    mockCategoriesAndSizes();
    server.use(
      http.get('*/admin/products/p1', () => HttpResponse.json(PRODUCT_DETAIL)),
      http.patch('*/admin/products/p1', () => HttpResponse.json({ ok: true })),
      http.post('*/admin/products/p1/image', () =>
        HttpResponse.json({ message: 'no se pudo subir' }, { status: 500 }),
      ),
    );

    renderPage();

    // Primera apertura: guarda con foto, la subida falla, el banner aparece.
    const cardButton = await screen.findByRole('button', { name: 'Editar Muzzarella' });
    act(() => {
      cardButton.click();
    });
    await screen.findByDisplayValue('Muzzarella');
    fireEvent.change(screen.getByLabelText('Foto'), { target: { files: [makeTestFile()] } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await screen.findByRole('alert')).toHaveTextContent(/foto/i);

    // Segunda apertura ("Nuevo producto", sin tocar la foto esta vez) y
    // cierre normal con "Cancelar": el banner viejo ya no puede estar.
    const newButton = screen.getByRole('button', { name: 'Nuevo producto' });
    act(() => {
      newButton.click();
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
