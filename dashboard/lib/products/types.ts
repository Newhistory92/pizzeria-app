/**
 * Tipos del dominio de productos del dashboard, espejo exacto de lo que
 * expone el backend — ver `backend/src/modules/catalog/catalog.service.ts`
 * (`AdminProductListItem`, `AdminProductDetailDto`, `AdminProductSizeDto`,
 * `AdminCategoryDto`, `AdminSizeDto`) y `catalog-admin.controller.ts`
 * (`CreateProductInput`/`UpdateProductInput`, acá unificados en
 * `ProductFormInput`).
 *
 * `deletedAt` viaja como string ISO (o `null`): el backend serializa el
 * `Date` de Postgres como JSON antes de llegar acá, así que nunca hay un
 * `Date` real de este lado — igual que `OrderDto.createdAt` en
 * `lib/orders/types.ts`.
 */

/** Fila de `GET /admin/products`. */
export interface ProductListItem {
  id: string;
  categoryId: string;
  categoryName: string;
  name: string;
  imageThumbUrl: string | null;
  active: boolean;
  deletedAt: string | null;
  fromPriceCents: number | null;
  activeSizeCount: number;
}

/** Tamaño de un producto, tal como viaja en `GET /admin/products/:id`. */
export interface ProductSize {
  sizeId: string;
  sizeName: string;
  basePriceCents: number;
  active: boolean;
}

/** `GET /admin/products/:id`: el producto completo, con TODOS sus tamaños. */
export interface ProductDetail {
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  imageThumbUrl: string | null;
  allowsHalves: boolean;
  active: boolean;
  deletedAt: string | null;
  sizes: ProductSize[];
}

/** `GET /admin/categories`: para el selector de categoría del editor. */
export interface CategoryOption {
  id: string;
  name: string;
  sortOrder: number;
  active: boolean;
}

/** `GET /admin/sizes`: para el selector de tamaños del editor. */
export interface SizeOption {
  id: string;
  name: string;
  sortOrder: number;
}

/**
 * Cuerpo de `POST /admin/products` y `PATCH /admin/products/:id` (este
 * último como `Partial<ProductFormInput>`, igual que `UpdateProductInput`
 * del backend). `sizes` es un reemplazo completo, no un diff — mismo
 * comportamiento que `CatalogService.upsertProductSize`.
 */
export interface ProductFormInput {
  categoryId: string;
  name: string;
  description: string | null;
  allowsHalves: boolean;
  active: boolean;
  sizes: Array<{ sizeId: string; basePriceCents: number; active: boolean }>;
  /**
   * Sólo se manda al "Quitar" la foto (Task 9): no hay endpoint de borrado de
   * imagen, así que vaciarla es un `PATCH /admin/products/:id` normal con
   * estos dos campos en `null` — ver `UpdateProductInput` en
   * `catalog.service.ts`, que ya los acepta. Nunca se setean al crear: la
   * foto de un alta se sube después, vía `uploadProductImage`.
   */
  imageUrl?: string | null;
  imageThumbUrl?: string | null;
}
