import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { File as NodeFile } from 'node:buffer';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { server } from '../../test/msw/server';
import { ProductEditor } from './product-editor';
import type { ProductEditorProps } from './product-editor';
import type {
  CategoryOption,
  IngredientOption,
  ProductDetail,
  ProductFormInput,
  SizeOption,
} from '../../lib/products/types';

const TOKEN = 't0k3n';
const PRODUCT_ID = 'product-1';

const CATEGORIES: CategoryOption[] = [
  { id: 'cat-pizzas', name: 'Pizzas', sortOrder: 0, active: true },
  { id: 'cat-bebidas', name: 'Bebidas', sortOrder: 1, active: true },
];

const SIZES: SizeOption[] = [
  { id: 'size-chica', name: 'Chica', sortOrder: 0 },
  { id: 'size-grande', name: 'Grande', sortOrder: 1 },
  { id: 'size-familiar', name: 'Familiar', sortOrder: 2 },
];

const INGREDIENTS: IngredientOption[] = [
  { id: 'ing-queso', name: 'Queso', unit: 'kg' },
  { id: 'ing-jamon', name: 'Jamón', unit: 'kg' },
];

function buildDetail(overrides: Partial<ProductDetail> = {}): ProductDetail {
  return {
    id: PRODUCT_ID,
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
    ...overrides,
  };
}

function mockProduct(detail: ProductDetail) {
  server.use(http.get(`*/admin/products/${detail.id}`, () => HttpResponse.json(detail)));
}

/**
 * Revisión (Important 2): reemplaza al `window.alert` que tenía esta ronda.
 * `ProductEditor` ya no decide CÓMO se muestra un fallo de imagen — sólo lo
 * pasa como segundo argumento de `onClose`. Este host es justo lo que la
 * pantalla real (Task 10) va a hacer con eso: guardar el mensaje en su
 * propio estado apenas el modal se cierra, y pintarlo con el mismo patrón
 * `role="alert"` + tokens que ya usan `saveError`/`generalError`/
 * `deleteError` dentro del propio editor.
 */
function EditorHost({
  onCloseSpy,
  ...editorProps
}: {
  onCloseSpy: (photoUploadError?: string) => void;
} & Omit<ProductEditorProps, 'onClose'>) {
  const [open, setOpen] = useState(true);
  const [photoError, setPhotoError] = useState<string | null>(null);

  function handleClose(photoUploadError?: string) {
    onCloseSpy(photoUploadError);
    setOpen(false);
    if (photoUploadError) {
      setPhotoError(photoUploadError);
    }
  }

  return (
    <>
      {open && <ProductEditor {...editorProps} onClose={handleClose} />}
      {photoError && (
        <p role="alert" className="text-[color:var(--color-danger)]">
          {photoError}
        </p>
      )}
    </>
  );
}

function renderEditor(
  opts: {
    productId?: string | null;
    categories?: CategoryOption[];
    sizes?: SizeOption[];
    ingredients?: IngredientOption[];
  } = {},
) {
  const onClose = vi.fn();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <EditorHost
        onCloseSpy={onClose}
        token={TOKEN}
        productId={opts.productId === undefined ? PRODUCT_ID : opts.productId}
        categories={opts.categories ?? CATEGORIES}
        sizes={opts.sizes ?? SIZES}
        ingredients={opts.ingredients ?? []}
      />
    </QueryClientProvider>,
  );
  return { onClose, queryClient };
}

async function waitForLoaded(nombre = 'Muzzarella') {
  return screen.findByDisplayValue(nombre);
}

/** Completa lo mínimo para que un alta pase validación: nombre + un tamaño con precio. */
function fillMinimalNewProductForm(nombre = 'Napolitana') {
  fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: nombre } });
  fireEvent.change(screen.getByLabelText('+ agregar tamaño'), { target: { value: 'size-chica' } });
  fireEvent.change(screen.getByLabelText('Precio Chica'), { target: { value: '5000' } });
}

/**
 * NO usa el `File` global de jsdom: `@mswjs/interceptors` arma un `Request`
 * real (undici) para cada request de MSW, y el `Blob`/`File` de jsdom no
 * implementa `bytes()`/`stream()` de forma compatible con eso — mismo bug de
 * entorno que documenta `lib/products/api.test.ts` (vitest-dev/vitest#4327).
 * El `File` de `node:buffer` sí es compatible, y sigue siendo una instancia
 * válida para `<input type="file">` vía `fireEvent.change`.
 */
function makeTestFile(name = 'foto.png'): File {
  return new NodeFile(['foto'], name, { type: 'image/png' }) as unknown as File;
}

function pickPhoto(file: File = makeTestFile()) {
  fireEvent.change(screen.getByLabelText('Foto'), { target: { files: [file] } });
  return file;
}

describe('ProductEditor', () => {
  let objectUrlCounter = 0;

  beforeEach(() => {
    objectUrlCounter = 0;
    // jsdom no implementa `createObjectURL`/`revokeObjectURL` — se stubean acá,
    // sólo para este archivo, en vez de en el setup global.
    URL.createObjectURL = vi.fn(() => `blob:mock-${++objectUrlCounter}`);
    URL.revokeObjectURL = vi.fn();
  });

  it('carga el producto y muestra un renglón por tamaño con su precio', async () => {
    mockProduct(
      buildDetail({
        sizes: [
          { sizeId: 'size-chica', sizeName: 'Chica', basePriceCents: 450000, active: true },
          { sizeId: 'size-grande', sizeName: 'Grande', basePriceCents: 650000, active: false },
        ],
      }),
    );
    renderEditor();

    await waitForLoaded();

    expect(screen.getByLabelText('Precio Chica')).toHaveValue('4.500');
    expect(screen.getByLabelText('Precio Grande')).toHaveValue('6.500');
    expect(screen.getByLabelText('A la venta: Chica')).toBeChecked();
    expect(screen.getByLabelText('A la venta: Grande')).not.toBeChecked();
  });

  it('muestra 4.500,50 para un precio de 450050 centavos y lo guarda igual', async () => {
    mockProduct(
      buildDetail({
        sizes: [{ sizeId: 'size-chica', sizeName: 'Chica', basePriceCents: 450050, active: true }],
      }),
    );
    let captured: unknown = null;
    server.use(
      http.patch(`*/admin/products/${PRODUCT_ID}`, async ({ request }) => {
        captured = await request.json();
        return HttpResponse.json({ ok: true });
      }),
    );

    renderEditor();
    await waitForLoaded();

    expect(screen.getByLabelText('Precio Chica')).toHaveValue('4.500,50');

    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(captured).not.toBeNull());
    expect((captured as ProductFormInput).sizes).toEqual([
      { sizeId: 'size-chica', basePriceCents: 450050, active: true },
    ]);
  });

  it('no deja guardar con el nombre vacío', async () => {
    let called = false;
    server.use(
      http.post('*/admin/products', () => {
        called = true;
        return HttpResponse.json({ id: 'new-product' });
      }),
    );
    renderEditor({ productId: null });

    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    expect(await screen.findByText('El nombre es obligatorio.')).toBeInTheDocument();
    expect(called).toBe(false);
  });

  it('Finding 3: no deja guardar un alta con categoría vacía (categorías sin resolver aún)', async () => {
    // Revisión (Minor 3): si "Nuevo producto" se abre antes de que
    // `/admin/categories` resuelva (o si no llega ninguna categoría activa),
    // `emptyForm` deja `categoryId` en `''`. Sin este chequeo, `handleSave`
    // mandaba ese valor vacío al backend tal cual.
    let called = false;
    server.use(
      http.post('*/admin/products', () => {
        called = true;
        return HttpResponse.json({ id: 'new-product' });
      }),
    );
    renderEditor({ productId: null, categories: [] });

    fillMinimalNewProductForm();
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    expect(await screen.findByText('Elegí una categoría.')).toBeInTheDocument();
    expect(called).toBe(false);
  });

  it('marca el renglón del precio inválido y no guarda', async () => {
    let called = false;
    server.use(
      http.patch(`*/admin/products/${PRODUCT_ID}`, () => {
        called = true;
        return HttpResponse.json({ ok: true });
      }),
    );
    mockProduct(buildDetail());
    renderEditor();
    await waitForLoaded();

    fireEvent.change(screen.getByLabelText('Precio Chica'), { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    expect(await screen.findByText('Precio inválido.')).toBeInTheDocument();
    expect(called).toBe(false);
  });

  it('exige al menos un tamaño con precio válido', async () => {
    let called = false;
    server.use(
      http.patch(`*/admin/products/${PRODUCT_ID}`, () => {
        called = true;
        return HttpResponse.json({ ok: true });
      }),
    );
    mockProduct(buildDetail());
    renderEditor();
    await waitForLoaded();

    fireEvent.change(screen.getByLabelText('Precio Chica'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    expect(await screen.findByText('Agregá al menos un tamaño con precio válido.')).toBeInTheDocument();
    expect(called).toBe(false);
  });

  it('deja guardar con todos los tamaños despausados', async () => {
    mockProduct(
      buildDetail({
        sizes: [
          { sizeId: 'size-chica', sizeName: 'Chica', basePriceCents: 450000, active: true },
          { sizeId: 'size-grande', sizeName: 'Grande', basePriceCents: 650000, active: true },
        ],
      }),
    );
    let captured: unknown = null;
    server.use(
      http.patch(`*/admin/products/${PRODUCT_ID}`, async ({ request }) => {
        captured = await request.json();
        return HttpResponse.json({ ok: true });
      }),
    );
    renderEditor();
    await waitForLoaded();

    fireEvent.click(screen.getByLabelText('A la venta: Chica'));
    fireEvent.click(screen.getByLabelText('A la venta: Grande'));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(captured).not.toBeNull());
    expect((captured as ProductFormInput).sizes).toEqual([
      { sizeId: 'size-chica', basePriceCents: 450000, active: false },
      { sizeId: 'size-grande', basePriceCents: 650000, active: false },
    ]);
  });

  it('el selector ofrece la categoría inactiva actual del producto', async () => {
    mockProduct(buildDetail({ categoryId: 'cat-postres' }));
    renderEditor({
      categories: [
        ...CATEGORIES,
        { id: 'cat-postres', name: 'Postres', sortOrder: 2, active: false },
      ],
    });
    await waitForLoaded();

    const select = screen.getByLabelText('Categoría') as HTMLSelectElement;
    const optionValues = Array.from(select.options).map((option) => option.value);
    expect(optionValues).toContain('cat-postres');
    expect(select.value).toBe('cat-postres');
  });

  it('"+ agregar tamaño" sólo ofrece los tamaños que al producto le faltan', async () => {
    mockProduct(
      buildDetail({
        sizes: [{ sizeId: 'size-chica', sizeName: 'Chica', basePriceCents: 450000, active: true }],
      }),
    );
    renderEditor();
    await waitForLoaded();

    const addSelect = screen.getByLabelText('+ agregar tamaño') as HTMLSelectElement;
    const optionValues = Array.from(addSelect.options).map((option) => option.value).filter(Boolean);
    expect(optionValues).toEqual(['size-grande', 'size-familiar']);

    fireEvent.change(addSelect, { target: { value: 'size-grande' } });

    expect(screen.getByLabelText('Precio Grande')).toBeInTheDocument();
    const addSelectAfter = screen.getByLabelText('+ agregar tamaño') as HTMLSelectElement;
    const optionValuesAfter = Array.from(addSelectAfter.options).map((option) => option.value).filter(Boolean);
    expect(optionValuesAfter).toEqual(['size-familiar']);
  });

  it('guarda "Disponible para la venta" con PATCH /admin/products/:id, no con el de availability', async () => {
    let availabilityCalled = false;
    let patchBody: unknown = null;
    server.use(
      http.patch(`*/admin/products/${PRODUCT_ID}/availability`, () => {
        availabilityCalled = true;
        return HttpResponse.json({ ok: true });
      }),
      http.patch(`*/admin/products/${PRODUCT_ID}`, async ({ request }) => {
        patchBody = await request.json();
        return HttpResponse.json({ ok: true });
      }),
    );
    mockProduct(buildDetail({ active: true }));
    renderEditor();
    await waitForLoaded();

    fireEvent.click(screen.getByLabelText('Disponible para la venta'));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(patchBody).not.toBeNull());
    expect((patchBody as ProductFormInput).active).toBe(false);
    expect(availabilityCalled).toBe(false);
  });

  it('eliminar pide confirmación antes de llamar al backend', async () => {
    let deleteCalled = false;
    server.use(
      http.delete(`*/admin/products/${PRODUCT_ID}`, () => {
        deleteCalled = true;
        return HttpResponse.json({ ok: true });
      }),
    );
    mockProduct(buildDetail());
    renderEditor();
    await waitForLoaded();

    fireEvent.click(screen.getByRole('button', { name: 'Eliminar' }));

    expect(deleteCalled).toBe(false);
    expect(screen.getByText('¿Eliminar este producto? No se puede deshacer.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Confirmar eliminación' }));

    await waitFor(() => expect(deleteCalled).toBe(true));
  });

  it('no sube la foto al elegirla: sólo muestra la vista previa', async () => {
    let uploadCalled = false;
    server.use(
      http.post(`*/admin/products/${PRODUCT_ID}/image`, () => {
        uploadCalled = true;
        return HttpResponse.json({ imageUrl: '/x.webp', imageThumbUrl: '/x-thumb.webp' });
      }),
    );
    mockProduct(buildDetail());
    renderEditor();
    await waitForLoaded();

    pickPhoto();

    const preview = (await screen.findByAltText('Vista previa de la foto')) as HTMLImageElement;
    expect(preview.src).toContain('blob:');
    expect(uploadCalled).toBe(false);
  });

  it('cancelar después de elegir una foto no sube nada', async () => {
    // Review Focus 4 (la mitad barata): el endpoint de imagen no es reversible,
    // así que nada puede subir antes de que el usuario confirme con Guardar.
    let uploadCalled = false;
    server.use(
      http.post(`*/admin/products/${PRODUCT_ID}/image`, () => {
        uploadCalled = true;
        return HttpResponse.json({ imageUrl: '/x.webp', imageThumbUrl: '/x-thumb.webp' });
      }),
    );
    mockProduct(buildDetail());
    const { onClose } = renderEditor();
    await waitForLoaded();

    pickPhoto();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));

    expect(onClose).toHaveBeenCalled();
    expect(uploadCalled).toBe(false);
  });

  it('al crear, primero crea el producto y después sube la imagen', async () => {
    const callOrder: string[] = [];
    server.use(
      http.post('*/admin/products', () => {
        callOrder.push('create');
        return HttpResponse.json({ id: 'new-product' });
      }),
      http.post('*/admin/products/new-product/image', () => {
        callOrder.push('image');
        return HttpResponse.json({ imageUrl: '/x.webp', imageThumbUrl: '/x-thumb.webp' });
      }),
    );
    const { onClose } = renderEditor({ productId: null });

    fillMinimalNewProductForm();
    pickPhoto();
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(callOrder).toEqual(['create', 'image']);
  });

  it('si la creación falla, no sube ninguna imagen y el modal queda abierto', async () => {
    let imageCalled = false;
    server.use(
      http.post('*/admin/products', () =>
        HttpResponse.json({ message: 'no se pudo crear' }, { status: 400 }),
      ),
      http.post('*/admin/products/:id/image', () => {
        imageCalled = true;
        return HttpResponse.json({ imageUrl: '/x.webp', imageThumbUrl: '/x-thumb.webp' });
      }),
    );
    const { onClose } = renderEditor({ productId: null });

    fillMinimalNewProductForm();
    pickPhoto();
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    expect(await screen.findByText('no se pudo crear')).toBeInTheDocument();
    expect(imageCalled).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('si la imagen falla tras crear, el producto queda creado y se avisa', async () => {
    // Review Focus 4: nunca se borra el producto recién creado por un fallo de imagen.
    let productCreated = false;
    server.use(
      http.post('*/admin/products', () => {
        productCreated = true;
        return HttpResponse.json({ id: 'new-product' });
      }),
      http.post('*/admin/products/new-product/image', () =>
        HttpResponse.json({ message: 'no se pudo subir' }, { status: 500 }),
      ),
    );
    const { onClose } = renderEditor({ productId: null });

    fillMinimalNewProductForm();
    pickPhoto();
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(productCreated).toBe(true);

    // Revisión (Important 2): nada de `window.alert` — el aviso viaja como
    // segundo argumento de `onClose` y el host (acá, `EditorHost`; en la app
    // real, la pantalla de Task 10) lo pinta con el mismo `role="alert"` +
    // tokens que el resto de los errores de este editor.
    expect(onClose).toHaveBeenCalledWith(expect.stringMatching(/foto/i));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/foto/i);
  });

  it('invalida la lista de productos recién después de que la subida de la foto resuelve (éxito)', async () => {
    // Revisión (Important 1): invalidar ANTES del POST de imagen dispara un
    // refetch (GET liviano) que casi siempre le gana a la subida (POST más
    // pesado, todavía en vuelo) — la grilla quedaría mostrando el producto
    // sin su foto nueva. Se verifica el orden real de los tres eventos.
    const callOrder: string[] = [];
    server.use(
      http.post('*/admin/products', () => {
        callOrder.push('create');
        return HttpResponse.json({ id: 'new-product' });
      }),
      http.post('*/admin/products/new-product/image', () => {
        callOrder.push('image');
        return HttpResponse.json({ imageUrl: '/x.webp', imageThumbUrl: '/x-thumb.webp' });
      }),
    );
    const { onClose, queryClient } = renderEditor({ productId: null });
    vi.spyOn(queryClient, 'invalidateQueries').mockImplementation(async () => {
      callOrder.push('invalidate');
    });

    fillMinimalNewProductForm();
    pickPhoto();
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    // Revisión (Critical 1): además de invalidar la lista, `onSuccess`
    // ahora también invalida `['product', id]` — ver comentario en el
    // propio `saveMutation` — siempre DESPUÉS de que la subida de la foto
    // resolvió, igual que la invalidación de la lista.
    expect(callOrder).toEqual(['create', 'image', 'invalidate', 'invalidate']);
  });

  it('invalida la lista de productos recién después de que la subida de la foto resuelve (fallo)', async () => {
    const callOrder: string[] = [];
    server.use(
      http.post('*/admin/products', () => {
        callOrder.push('create');
        return HttpResponse.json({ id: 'new-product' });
      }),
      http.post('*/admin/products/new-product/image', () => {
        callOrder.push('image');
        return HttpResponse.json({ message: 'no se pudo subir' }, { status: 500 });
      }),
    );
    const { onClose, queryClient } = renderEditor({ productId: null });
    vi.spyOn(queryClient, 'invalidateQueries').mockImplementation(async () => {
      callOrder.push('invalidate');
    });

    fillMinimalNewProductForm();
    pickPhoto();
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(callOrder).toEqual(['create', 'image', 'invalidate', 'invalidate']);
  });

  it('Finding 1: reabrir el editor tras guardar un precio nuevo no muestra el precio viejo cacheado', async () => {
    // Revisión (Critical 1): `['product', id]` nunca se invalidaba en
    // ningún lado, y el `gcTime` default (5 min) dejaba la respuesta vieja
    // de `GET /admin/products/:id` servible de caché. Al reabrir el editor
    // para el MISMO producto, el gate de `loadedKey` aceptaba esa respuesta
    // vieja como si fuera fresca — cualquier guardado posterior revertía el
    // precio en silencio. Acá se simula exactamente ese flujo: cargar,
    // guardar un precio nuevo, cerrar (desmontar, como hace `/productos` al
    // cerrar el modal) y volver a abrir (remontar) con el MISMO
    // `QueryClient` — tal como pasaría en la app real entre dos aperturas.
    let serverPriceCents = 450000;
    server.use(
      http.get(`*/admin/products/${PRODUCT_ID}`, () =>
        HttpResponse.json(
          buildDetail({
            sizes: [{ sizeId: 'size-chica', sizeName: 'Chica', basePriceCents: serverPriceCents, active: true }],
          }),
        ),
      ),
      http.patch(`*/admin/products/${PRODUCT_ID}`, async ({ request }) => {
        const body = (await request.json()) as ProductFormInput;
        serverPriceCents = body.sizes[0].basePriceCents;
        return HttpResponse.json({ ok: true });
      }),
    );

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
    });
    const onClose = vi.fn();

    const { unmount } = render(
      <QueryClientProvider client={queryClient}>
        <ProductEditor token={TOKEN} productId={PRODUCT_ID} categories={CATEGORIES} sizes={SIZES} ingredients={[]} onClose={onClose} />
      </QueryClientProvider>,
    );

    await waitForLoaded();
    expect(screen.getByLabelText('Precio Chica')).toHaveValue('4.500');

    fireEvent.change(screen.getByLabelText('Precio Chica'), { target: { value: '5000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());

    // El modal real se desmonta al cerrarse (`editorTarget && <ProductEditor ... />`
    // en `app/(shell)/productos/page.tsx`) — se reproduce acá explícitamente.
    unmount();

    render(
      <QueryClientProvider client={queryClient}>
        <ProductEditor token={TOKEN} productId={PRODUCT_ID} categories={CATEGORIES} sizes={SIZES} ingredients={[]} onClose={onClose} />
      </QueryClientProvider>,
    );

    expect(await screen.findByLabelText('Precio Chica')).toHaveValue('5.000');
  });

  it('Finding 1: reabrir el editor después de un toggle externo de disponibilidad no muestra el estado viejo cacheado', async () => {
    // Revisión (Critical 1), segundo escenario del brief: abrir y cancelar,
    // después alguien togglea la disponibilidad desde la grilla (otra
    // mutación que toca `['products']` pero nunca `['product', id]`), y al
    // reabrir el editor de ESE producto el checkbox tiene que reflejar el
    // estado nuevo, no el que estaba cacheado de la primera apertura.
    let serverActive = true;
    server.use(
      http.get(`*/admin/products/${PRODUCT_ID}`, () => HttpResponse.json(buildDetail({ active: serverActive }))),
    );

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
    });
    const onClose = vi.fn();

    const { unmount } = render(
      <QueryClientProvider client={queryClient}>
        <ProductEditor token={TOKEN} productId={PRODUCT_ID} categories={CATEGORIES} sizes={SIZES} ingredients={[]} onClose={onClose} />
      </QueryClientProvider>,
    );

    await waitForLoaded();
    expect(screen.getByLabelText('Disponible para la venta')).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    unmount();

    // El toggle de la grilla (interruptor de `ProductGrid`, vía
    // `useProducts`) cambia el estado del lado del servidor sin que este
    // editor se entere — igual que pasaría en la app real.
    serverActive = false;

    render(
      <QueryClientProvider client={queryClient}>
        <ProductEditor token={TOKEN} productId={PRODUCT_ID} categories={CATEGORIES} sizes={SIZES} ingredients={[]} onClose={onClose} />
      </QueryClientProvider>,
    );

    await waitForLoaded();
    expect(screen.getByLabelText('Disponible para la venta')).not.toBeChecked();
  });

  it('"Quitar" manda PATCH con imageUrl e imageThumbUrl en null', async () => {
    let patchBody: unknown = null;
    server.use(
      http.patch(`*/admin/products/${PRODUCT_ID}`, async ({ request }) => {
        patchBody = await request.json();
        return HttpResponse.json({ ok: true });
      }),
    );
    mockProduct(buildDetail({ imageUrl: '/foto.webp', imageThumbUrl: '/foto-thumb.webp' }));
    renderEditor();
    await waitForLoaded();

    fireEvent.click(screen.getByRole('button', { name: 'Quitar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(patchBody).not.toBeNull());
    expect((patchBody as ProductFormInput).imageUrl).toBeNull();
    expect((patchBody as ProductFormInput).imageThumbUrl).toBeNull();
  });

  it('precarga la receta del producto en la sección de ingredientes', async () => {
    mockProduct(
      buildDetail({
        ingredients: [
          {
            ingredientId: 'ing-queso',
            ingredientName: 'Queso',
            unit: 'kg',
            visibleToCustomer: true,
            quantities: [{ sizeId: 'size-chica', quantityThousandths: 200 }],
          },
        ],
      }),
    );
    renderEditor({ ingredients: INGREDIENTS });
    await waitForLoaded();

    expect(screen.getByLabelText('Cantidad Queso Chica')).toHaveValue('0,2');
    expect(screen.getByLabelText('Visible para el cliente: Queso')).toBeChecked();
  });

  it('manda ingredients en el PATCH, con las cantidades en milésimas', async () => {
    mockProduct(buildDetail());
    let captured: unknown = null;
    server.use(
      http.patch(`*/admin/products/${PRODUCT_ID}`, async ({ request }) => {
        captured = await request.json();
        return HttpResponse.json({ ok: true });
      }),
    );
    renderEditor({ ingredients: INGREDIENTS });
    await waitForLoaded();

    fireEvent.change(screen.getByLabelText('+ agregar ingrediente'), { target: { value: 'ing-queso' } });
    fireEvent.change(screen.getByLabelText('Cantidad Queso Chica'), { target: { value: '0,2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(captured).not.toBeNull());
    expect((captured as ProductFormInput).ingredients).toEqual([
      {
        ingredientId: 'ing-queso',
        visibleToCustomer: true,
        quantities: [{ sizeId: 'size-chica', quantityThousandths: 200 }],
      },
    ]);
  });

  it('una celda de cantidad inválida bloquea el guardado', async () => {
    let called = false;
    server.use(
      http.patch(`*/admin/products/${PRODUCT_ID}`, () => {
        called = true;
        return HttpResponse.json({ ok: true });
      }),
    );
    mockProduct(buildDetail());
    renderEditor({ ingredients: INGREDIENTS });
    await waitForLoaded();

    fireEvent.change(screen.getByLabelText('+ agregar ingrediente'), { target: { value: 'ing-queso' } });
    fireEvent.change(screen.getByLabelText('Cantidad Queso Chica'), { target: { value: '0.200' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    expect(await screen.findByText('Cantidad inválida.')).toBeInTheDocument();
    expect(called).toBe(false);
  });

  it('agregar un tamaño con precio y la receta cargada deja celdas vacías que bloquean el guardado', async () => {
    // Revisión (Important 4): a este test se le agregó el precio del tamaño
    // nuevo (antes se dejaba vacío) — sin precio, ese tamaño NUNCA iba a
    // quedar activo después de este guardado (`sizesPayload` lo descarta en
    // silencio), así que exigirle una celda de receta era el bug mismo, no
    // el comportamiento de la Decisión 6 que este test cubre. Con un precio
    // válido, el tamaño sí va a quedar activo, y la Decisión 6 aplica: cada
    // ingrediente ya cargado necesita cantidad también para ese tamaño
    // nuevo.
    let called = false;
    server.use(
      http.patch(`*/admin/products/${PRODUCT_ID}`, () => {
        called = true;
        return HttpResponse.json({ ok: true });
      }),
    );
    mockProduct(
      buildDetail({
        ingredients: [
          {
            ingredientId: 'ing-queso',
            ingredientName: 'Queso',
            unit: 'kg',
            visibleToCustomer: true,
            quantities: [{ sizeId: 'size-chica', quantityThousandths: 200 }],
          },
        ],
      }),
    );
    renderEditor({ ingredients: INGREDIENTS });
    await waitForLoaded();

    fireEvent.change(screen.getByLabelText('+ agregar tamaño'), { target: { value: 'size-grande' } });
    fireEvent.change(screen.getByLabelText('Precio Grande'), { target: { value: '8000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    expect(await screen.findByText('Cantidad obligatoria.')).toBeInTheDocument();
    expect(called).toBe(false);
  });

  it('agregar un tamaño con precio vacío no exige ni manda cantidad de receta para ese tamaño (Important 4)', async () => {
    // Revisión (Important 4): un tamaño recién agregado SIN precio no va a
    // quedar activo tras el guardado (`sizesPayload` lo descarta), así que
    // la grilla de ingredientes no debe mostrarle una celda, no debe exigir
    // que se complete, y el PATCH final no debe mandar esa cantidad ni ese
    // `sizeId` — nada de esto debería disparar el 400 de
    // `assertRecipeAgainstCatalog` ("no es un tamaño activo").
    let captured: unknown = null;
    server.use(
      http.patch(`*/admin/products/${PRODUCT_ID}`, async ({ request }) => {
        captured = await request.json();
        return HttpResponse.json({ ok: true });
      }),
    );
    mockProduct(
      buildDetail({
        ingredients: [
          {
            ingredientId: 'ing-queso',
            ingredientName: 'Queso',
            unit: 'kg',
            visibleToCustomer: true,
            quantities: [{ sizeId: 'size-chica', quantityThousandths: 200 }],
          },
        ],
      }),
    );
    renderEditor({ ingredients: INGREDIENTS });
    await waitForLoaded();

    fireEvent.change(screen.getByLabelText('+ agregar tamaño'), { target: { value: 'size-grande' } });
    // El precio de "Grande" queda vacío a propósito.
    expect(screen.queryByLabelText('Cantidad Queso Grande')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(captured).not.toBeNull());
    expect((captured as ProductFormInput).ingredients).toEqual([
      {
        ingredientId: 'ing-queso',
        visibleToCustomer: true,
        quantities: [{ sizeId: 'size-chica', quantityThousandths: 200 }],
      },
    ]);
  });

  it('borrar el precio de un tamaño YA activo no pierde su celda de receta ni la cantidad guardada (regresión post-revisión final)', async () => {
    // Revisión post-revisión final: `willBeActiveAfterSave` tiene que seguir
    // contando "Chica" como activo cuando su precio queda sin parsear, si ya
    // estaba activo en la base (`originallyActiveSizeIds`) — el backend
    // (`resolveActiveSizeIdsAfterPatch`) conserva su `active`/precio
    // persistidos porque `sizesPayload` directamente no manda ese `sizeId`
    // sin un precio que parsee. Si la grilla dejara de contarlo como activo
    // acá, perdería en silencio la celda (y la cantidad ya guardada) de un
    // tamaño que en la base sigue activo y vendible.
    let captured: unknown = null;
    server.use(
      http.patch(`*/admin/products/${PRODUCT_ID}`, async ({ request }) => {
        captured = await request.json();
        return HttpResponse.json({ ok: true });
      }),
    );
    mockProduct(
      buildDetail({
        sizes: [
          { sizeId: 'size-chica', sizeName: 'Chica', basePriceCents: 450000, active: true },
          { sizeId: 'size-grande', sizeName: 'Grande', basePriceCents: 650000, active: true },
        ],
        ingredients: [
          {
            ingredientId: 'ing-queso',
            ingredientName: 'Queso',
            unit: 'kg',
            visibleToCustomer: true,
            quantities: [
              { sizeId: 'size-chica', quantityThousandths: 200 },
              { sizeId: 'size-grande', quantityThousandths: 300 },
            ],
          },
        ],
      }),
    );
    renderEditor({ ingredients: INGREDIENTS });
    await waitForLoaded();

    // El admin borra el precio de "Chica" (tamaño ya activo) para retipearlo.
    fireEvent.change(screen.getByLabelText('Precio Chica'), { target: { value: '' } });

    // La celda de receta de "Chica" sigue mostrada y con su cantidad intacta
    // — el dato no se pierde del estado de la UI, no sólo "no se exige".
    expect(screen.getByLabelText('Cantidad Queso Chica')).toHaveValue('0,2');

    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(captured).not.toBeNull());
    const body = captured as ProductFormInput;
    expect(body.ingredients).toEqual([
      {
        ingredientId: 'ing-queso',
        visibleToCustomer: true,
        quantities: [
          { sizeId: 'size-chica', quantityThousandths: 200 },
          { sizeId: 'size-grande', quantityThousandths: 300 },
        ],
      },
    ]);
    // "Chica" no viaja en `sizes` (sin precio que parsee, el backend
    // conserva su precio/`active` persistidos) — pero su receta sí viaja.
    expect(body.sizes).toEqual([{ sizeId: 'size-grande', basePriceCents: 650000, active: true }]);
  });

  it('un tamaño recién agregado con precio válido sigue contando como activo y manda su receta (sin regresión)', async () => {
    // Caso normal que `willBeActiveAfterSave` no debe romper: un tamaño que
    // NO estaba en `originallyActiveSizeIds` (recién agregado esta sesión)
    // pero con un precio que sí parsea cuenta como activo igual que antes
    // del fix — primera rama del predicado, independiente de la segunda.
    let captured: unknown = null;
    server.use(
      http.patch(`*/admin/products/${PRODUCT_ID}`, async ({ request }) => {
        captured = await request.json();
        return HttpResponse.json({ ok: true });
      }),
    );
    mockProduct(
      buildDetail({
        ingredients: [
          {
            ingredientId: 'ing-queso',
            ingredientName: 'Queso',
            unit: 'kg',
            visibleToCustomer: true,
            quantities: [{ sizeId: 'size-chica', quantityThousandths: 200 }],
          },
        ],
      }),
    );
    renderEditor({ ingredients: INGREDIENTS });
    await waitForLoaded();

    fireEvent.change(screen.getByLabelText('+ agregar tamaño'), { target: { value: 'size-grande' } });
    fireEvent.change(screen.getByLabelText('Precio Grande'), { target: { value: '8000' } });
    expect(screen.getByLabelText('Cantidad Queso Grande')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Cantidad Queso Grande'), { target: { value: '0,3' } });

    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(captured).not.toBeNull());
    expect((captured as ProductFormInput).ingredients).toEqual([
      {
        ingredientId: 'ing-queso',
        visibleToCustomer: true,
        quantities: [
          { sizeId: 'size-chica', quantityThousandths: 200 },
          { sizeId: 'size-grande', quantityThousandths: 300 },
        ],
      },
    ]);
  });

  it('guarda sin ingredients cuando la receta está vacía', async () => {
    let captured: unknown = null;
    server.use(
      http.patch(`*/admin/products/${PRODUCT_ID}`, async ({ request }) => {
        captured = await request.json();
        return HttpResponse.json({ ok: true });
      }),
    );
    mockProduct(buildDetail());
    renderEditor({ ingredients: INGREDIENTS });
    await waitForLoaded();

    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(captured).not.toBeNull());
    expect((captured as ProductFormInput).ingredients).toEqual([]);
  });

  it('manda ingredients en el POST al crear un producto (Critical 1)', async () => {
    // Revisión (Critical 1): el editor ya muestra la sección de ingredientes
    // también al dar de alta un producto, y `handleSave` arma `ingredients`
    // para el mismo `ProductFormInput` sin importar si el guardado es
    // `createProduct` o `updateProduct` — este test fija ese contrato del
    // lado del dashboard (espejo de "manda ingredients en el PATCH..." pero
    // para el `POST` de alta), para que una futura regresión que vuelva a
    // omitir la receta en el alta se note acá, no sólo en el backend.
    let captured: unknown = null;
    server.use(
      http.post('*/admin/products', async ({ request }) => {
        captured = await request.json();
        return HttpResponse.json({ id: 'new-product' });
      }),
    );
    const { onClose } = renderEditor({ productId: null, ingredients: INGREDIENTS });

    fillMinimalNewProductForm();
    fireEvent.change(screen.getByLabelText('+ agregar ingrediente'), { target: { value: 'ing-queso' } });
    fireEvent.change(screen.getByLabelText('Cantidad Queso Chica'), { target: { value: '0,2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect((captured as ProductFormInput).ingredients).toEqual([
      {
        ingredientId: 'ing-queso',
        visibleToCustomer: true,
        quantities: [{ sizeId: 'size-chica', quantityThousandths: 200 }],
      },
    ]);
  });
});
