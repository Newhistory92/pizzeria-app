import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ProductCard } from './product-card';
import type { ProductListItem } from '../../lib/products/types';

/** Construye un `ProductListItem` de prueba, con overrides puntuales. */
function producto(overrides: Partial<ProductListItem> = {}): ProductListItem {
  return {
    id: 'prod-1',
    categoryId: 'cat-1',
    categoryName: 'Pizzas',
    name: 'Muzzarella',
    imageThumbUrl: 'https://example.test/muzza.jpg',
    active: true,
    deletedAt: null,
    fromPriceCents: 450_000,
    activeSizeCount: 3,
    ...overrides,
  };
}

interface Opciones {
  pending?: boolean;
  error?: string | null;
  canEdit?: boolean;
  onToggle?: (active: boolean) => void;
  onOpen?: () => void;
}

function renderizar(product: ProductListItem, opciones: Opciones = {}) {
  const onToggle = opciones.onToggle ?? vi.fn();
  const onOpen = opciones.onOpen ?? vi.fn();
  render(
    <ProductCard
      product={product}
      pending={opciones.pending ?? false}
      error={opciones.error ?? null}
      canEdit={opciones.canEdit ?? true}
      onToggle={onToggle}
      onOpen={onOpen}
    />,
  );
  return { onToggle, onOpen };
}

describe('ProductCard', () => {
  it('muestra "desde $4.500" con más de un tamaño activo', () => {
    renderizar(producto({ activeSizeCount: 3, fromPriceCents: 450_000 }));

    expect(screen.getByText('desde $ 4.500')).toBeInTheDocument();
  });

  it('muestra "$1.500" sin "desde" con un solo tamaño', () => {
    renderizar(producto({ activeSizeCount: 1, fromPriceCents: 150_000 }));

    expect(screen.getByText('$ 1.500')).toBeInTheDocument();
    expect(screen.queryByText(/desde/)).not.toBeInTheDocument();
  });

  it('muestra "Sin precio" cuando fromPriceCents es null, sin mostrar NaN', () => {
    renderizar(producto({ activeSizeCount: 0, fromPriceCents: null }));

    expect(screen.getByText('Sin precio')).toBeInTheDocument();
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
  });

  it('muestra la inicial del producto cuando no hay imageThumbUrl', () => {
    renderizar(producto({ name: 'Napolitana', imageThumbUrl: null }));

    expect(screen.getByText('N')).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('se ve atenuada y dice "Agotado" cuando active es false', () => {
    renderizar(producto({ active: false }));

    expect(screen.getByText('Agotado')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Disponibilidad de Muzzarella' })).toHaveAttribute(
      'aria-checked',
      'false',
    );
    expect(screen.getByRole('article')).toHaveClass('opacity-60');
  });

  it('el interruptor queda deshabilitado mientras pending es true', () => {
    renderizar(producto(), { pending: true });

    expect(screen.getByRole('switch', { name: 'Disponibilidad de Muzzarella' })).toBeDisabled();
  });

  it('tocar el interruptor llama a onToggle y NO a onOpen', () => {
    const { onToggle, onOpen } = renderizar(producto({ active: true }));

    fireEvent.click(screen.getByRole('switch', { name: 'Disponibilidad de Muzzarella' }));

    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onToggle).toHaveBeenCalledWith(false);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('no deja abrir el editor cuando canEdit es false', () => {
    const { onOpen } = renderizar(producto(), { canEdit: false });

    fireEvent.click(screen.getByRole('button', { name: /Muzzarella/ }));

    expect(onOpen).not.toHaveBeenCalled();
  });

  it('abre el editor al tocar la tarjeta cuando canEdit es true', () => {
    const { onOpen } = renderizar(producto(), { canEdit: true });

    fireEvent.click(screen.getByRole('button', { name: /Muzzarella/ }));

    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('muestra el mensaje de error de disponibilidad en la tarjeta', () => {
    renderizar(producto(), { error: 'No se pudo cambiar la disponibilidad' });

    expect(screen.getByText('No se pudo cambiar la disponibilidad')).toBeInTheDocument();
  });
});
