import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ProductGrid } from './product-grid';
import type { ProductListItem } from '../../lib/products/types';

/** Construye un `ProductListItem` de prueba, con overrides puntuales. */
function producto(overrides: Partial<ProductListItem> = {}): ProductListItem {
  return {
    id: 'prod-1',
    categoryId: 'cat-pizzas',
    categoryName: 'Pizzas',
    name: 'Muzzarella',
    imageThumbUrl: null,
    active: true,
    deletedAt: null,
    fromPriceCents: 450_000,
    activeSizeCount: 3,
    ...overrides,
  };
}

const PRODUCTOS: ProductListItem[] = [
  producto({ id: 'p1', name: 'Muzzarella', categoryId: 'cat-pizzas', categoryName: 'Pizzas' }),
  producto({ id: 'p2', name: 'Napolitana', categoryId: 'cat-pizzas', categoryName: 'Pizzas' }),
  producto({ id: 'p3', name: 'Coca Cola', categoryId: 'cat-bebidas', categoryName: 'Bebidas' }),
  producto({ id: 'p4', name: 'Tiramisú', categoryId: 'cat-postres', categoryName: 'Postres' }),
];

interface Opciones {
  products?: ProductListItem[];
  pendingIds?: ReadonlySet<string>;
  toggleErrors?: ReadonlyMap<string, string>;
  canEdit?: boolean;
  onToggle?: (id: string, active: boolean) => void;
  onOpen?: (id: string) => void;
}

function renderizar(opciones: Opciones = {}) {
  const onToggle = opciones.onToggle ?? vi.fn();
  const onOpen = opciones.onOpen ?? vi.fn();
  render(
    <ProductGrid
      products={opciones.products ?? PRODUCTOS}
      pendingIds={opciones.pendingIds ?? new Set()}
      toggleErrors={opciones.toggleErrors ?? new Map()}
      canEdit={opciones.canEdit ?? true}
      onToggle={onToggle}
      onOpen={onOpen}
    />,
  );
  return { onToggle, onOpen };
}

/** Nombres de las tarjetas visibles, en orden de aparición en el DOM. */
function nombresVisibles(): string[] {
  return screen
    .queryAllByRole('button', { name: /^Editar / })
    .map((boton) => boton.getAttribute('aria-label')!.replace('Editar ', ''));
}

describe('ProductGrid', () => {
  it('agrupa los productos en una sección por categoría', () => {
    renderizar();

    const secciones = screen.getAllByRole('region');
    expect(secciones.map((s) => s.getAttribute('aria-label'))).toEqual(['Pizzas', 'Bebidas', 'Postres']);

    const pizzas = screen.getByRole('region', { name: 'Pizzas' });
    expect(within(pizzas).getByRole('button', { name: 'Editar Muzzarella' })).toBeInTheDocument();
    expect(within(pizzas).getByRole('button', { name: 'Editar Napolitana' })).toBeInTheDocument();
    expect(within(pizzas).queryByRole('button', { name: 'Editar Coca Cola' })).not.toBeInTheDocument();
  });

  it('arma los chips de categoría a partir de los productos, no de un endpoint', () => {
    // Una categoría sin productos no genera chip ni sección vacía.
    renderizar({ products: [producto({ id: 'p1', name: 'Muzzarella', categoryId: 'cat-pizzas', categoryName: 'Pizzas' })] });

    const chips = screen.getByRole('group', { name: 'Filtrar por categoría' });
    expect(within(chips).getByRole('button', { name: 'Todas' })).toBeInTheDocument();
    expect(within(chips).getByRole('button', { name: 'Pizzas' })).toBeInTheDocument();
    expect(within(chips).getAllByRole('button')).toHaveLength(2);
    expect(screen.getAllByRole('region')).toHaveLength(1);
  });

  it('el buscador filtra por nombre sin distinguir mayúsculas ni acentos', () => {
    renderizar();
    const buscador = screen.getByRole('searchbox', { name: 'Buscar producto' });

    fireEvent.change(buscador, { target: { value: 'MUZZ' } });
    expect(nombresVisibles()).toEqual(['Muzzarella']);

    fireEvent.change(buscador, { target: { value: 'tiramisu' } });
    expect(nombresVisibles()).toEqual(['Tiramisú']);
  });

  it('el chip de categoría filtra, y "Todas" vuelve a mostrar todo', () => {
    renderizar();

    fireEvent.click(screen.getByRole('button', { name: 'Bebidas' }));
    expect(nombresVisibles()).toEqual(['Coca Cola']);
    expect(screen.queryByRole('region', { name: 'Pizzas' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Todas' }));
    expect(nombresVisibles()).toEqual(['Muzzarella', 'Napolitana', 'Coca Cola', 'Tiramisú']);
  });

  it('muestra un estado vacío cuando la búsqueda no encuentra nada', () => {
    renderizar();

    fireEvent.change(screen.getByRole('searchbox', { name: 'Buscar producto' }), {
      target: { value: 'hamburguesa' },
    });

    expect(screen.getByText('No hay productos que coincidan con la búsqueda.')).toBeInTheDocument();
    expect(screen.queryAllByRole('region')).toHaveLength(0);
  });
});
