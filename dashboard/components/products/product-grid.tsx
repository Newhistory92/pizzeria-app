'use client';

import { useMemo, useState } from 'react';
import type { ProductListItem } from '../../lib/products/types';
import { ProductCard } from './product-card';

interface ProductGridProps {
  products: ProductListItem[];
  pendingIds: ReadonlySet<string>;
  toggleErrors: ReadonlyMap<string, string>;
  canEdit: boolean;
  onToggle(id: string, active: boolean): void;
  onOpen(id: string): void;
}

interface CategoriaChip {
  id: string;
  name: string;
}

/**
 * Quita acentos y pasa a minúsculas, para que "Tiramisú" matchee "tiramisu".
 */
function normalizar(texto: string): string {
  return texto.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

/**
 * Categorías derivadas de los propios productos, deduplicadas en el orden en
 * que aparecen (el backend ya los ordena por `sort_order` de categoría). No
 * se usa `GET /admin/categories`: es admin-only y staff también ve esta grilla.
 */
function categoriasDe(products: ProductListItem[]): CategoriaChip[] {
  const vistas = new Map<string, CategoriaChip>();
  for (const product of products) {
    if (!vistas.has(product.categoryId)) {
      vistas.set(product.categoryId, { id: product.categoryId, name: product.categoryName });
    }
  }
  return [...vistas.values()];
}

const CHIP_BASE =
  'rounded-full border px-3 py-1 text-[length:var(--font-size-sm)] font-semibold transition-colors';

/**
 * Grilla de productos agrupada por categoría, con buscador y chips de filtro.
 * Presentacional: no llama hooks ni fetch. Búsqueda y chip activo son estado
 * local; el estado de disponibilidad llega por props desde el padre.
 */
export function ProductGrid({ products, pendingIds, toggleErrors, canEdit, onToggle, onOpen }: ProductGridProps) {
  const [busqueda, setBusqueda] = useState('');
  const [categoriaActiva, setCategoriaActiva] = useState<string | null>(null);

  const categorias = useMemo(() => categoriasDe(products), [products]);

  // Si la categoría activa desapareció de la lista, se trata como "Todas".
  const filtroCategoria = categorias.some((c) => c.id === categoriaActiva) ? categoriaActiva : null;

  const secciones = useMemo(() => {
    const termino = normalizar(busqueda.trim());
    const visibles = products.filter((product) => {
      if (filtroCategoria !== null && product.categoryId !== filtroCategoria) return false;
      return termino === '' || normalizar(product.name).includes(termino);
    });

    return categorias
      .map((categoria) => ({
        categoria,
        items: visibles.filter((product) => product.categoryId === categoria.id),
      }))
      .filter((seccion) => seccion.items.length > 0);
  }, [products, categorias, busqueda, filtroCategoria]);

  const hayFiltros = busqueda.trim() !== '' || filtroCategoria !== null;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <input
          type="search"
          aria-label="Buscar producto"
          placeholder="Buscar producto"
          value={busqueda}
          onChange={(event) => setBusqueda(event.target.value)}
          className="w-full rounded-[var(--radius-md)] border border-[color:var(--border-glass-strong)] bg-[color:var(--color-card-overlay-soft)] px-3 py-2 text-[length:var(--font-size-base)] font-medium text-[color:var(--color-text-primary)]"
        />

        <div role="group" aria-label="Filtrar por categoría" className="flex flex-wrap gap-2">
          <button
            type="button"
            aria-pressed={filtroCategoria === null}
            onClick={() => setCategoriaActiva(null)}
            className={`${CHIP_BASE} ${
              filtroCategoria === null
                ? 'border-transparent bg-[color:var(--color-accent)] text-[color:var(--color-text-primary)]'
                : 'border-[color:var(--border-glass-strong)] text-[color:var(--color-text-muted)]'
            }`}
          >
            Todas
          </button>
          {categorias.map((categoria) => {
            const activa = filtroCategoria === categoria.id;
            return (
              <button
                key={categoria.id}
                type="button"
                aria-pressed={activa}
                onClick={() => setCategoriaActiva(categoria.id)}
                className={`${CHIP_BASE} ${
                  activa
                    ? 'border-transparent bg-[color:var(--color-accent)] text-[color:var(--color-text-primary)]'
                    : 'border-[color:var(--border-glass-strong)] text-[color:var(--color-text-muted)]'
                }`}
              >
                {categoria.name}
              </button>
            );
          })}
        </div>
      </div>

      {secciones.length === 0 ? (
        <p className="text-[length:var(--font-size-base)] font-medium text-[color:var(--color-text-muted)]">
          {hayFiltros
            ? 'No hay productos que coincidan con la búsqueda.'
            : 'Todavía no hay productos.'}
        </p>
      ) : (
        secciones.map(({ categoria, items }) => (
          <section key={categoria.id} aria-label={categoria.name} className="flex flex-col gap-3">
            <h2 className="text-[length:var(--font-size-lg)] font-semibold text-[color:var(--color-text-primary)]">
              {categoria.name}
            </h2>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-4">
              {items.map((product) => (
                <ProductCard
                  key={product.id}
                  product={product}
                  pending={pendingIds.has(product.id)}
                  error={toggleErrors.get(product.id) ?? null}
                  canEdit={canEdit}
                  onToggle={(active) => onToggle(product.id, active)}
                  onOpen={() => onOpen(product.id)}
                />
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}
