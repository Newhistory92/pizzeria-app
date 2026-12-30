import { apiFetch } from '../api/client';
import type {
  CategoryOption,
  IngredientOption,
  ProductDetail,
  ProductFormInput,
  ProductListItem,
  SizeOption,
} from './types';

/** `POST`/`PATCH` con cuerpo JSON — mismo wrapper que `lib/orders/api.ts`. */
function sendJson<T>(
  method: 'POST' | 'PATCH',
  path: string,
  token: string,
  body: unknown,
): Promise<T> {
  return apiFetch<T>(path, {
    method,
    token,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function fetchProducts(token: string): Promise<ProductListItem[]> {
  return apiFetch<ProductListItem[]>('/admin/products', { token });
}

export function fetchProduct(token: string, id: string): Promise<ProductDetail> {
  return apiFetch<ProductDetail>(`/admin/products/${id}`, { token });
}

export function fetchCategories(token: string): Promise<CategoryOption[]> {
  return apiFetch<CategoryOption[]>('/admin/categories', { token });
}

export function fetchSizes(token: string): Promise<SizeOption[]> {
  return apiFetch<SizeOption[]>('/admin/sizes', { token });
}

export function createCategory(
  token: string,
  input: { name: string; sortOrder?: number },
): Promise<CategoryOption> {
  return sendJson<CategoryOption>('POST', '/admin/categories', token, input);
}

export function updateCategory(
  token: string,
  id: string,
  input: Partial<{ name: string; sortOrder: number; active: boolean }>,
): Promise<CategoryOption> {
  return sendJson<CategoryOption>('PATCH', `/admin/categories/${id}`, token, input);
}

export async function deleteCategory(token: string, id: string): Promise<void> {
  await apiFetch<{ ok: true }>(`/admin/categories/${id}`, { method: 'DELETE', token });
}

export function createSize(
  token: string,
  input: { name: string; sortOrder?: number },
): Promise<SizeOption> {
  return sendJson<SizeOption>('POST', '/admin/sizes', token, input);
}

export function updateSize(
  token: string,
  id: string,
  input: Partial<{ name: string; sortOrder: number }>,
): Promise<SizeOption> {
  return sendJson<SizeOption>('PATCH', `/admin/sizes/${id}`, token, input);
}

export async function deleteSize(token: string, id: string): Promise<void> {
  await apiFetch<{ ok: true }>(`/admin/sizes/${id}`, { method: 'DELETE', token });
}

export function fetchIngredients(token: string): Promise<IngredientOption[]> {
  return apiFetch<IngredientOption[]>('/admin/ingredients', { token });
}

/** Admin y staff pueden pausar/reactivar un producto sin tocar el resto del catálogo. */
export async function setProductAvailability(
  token: string,
  id: string,
  active: boolean,
): Promise<void> {
  await sendJson<{ ok: true }>('PATCH', `/admin/products/${id}/availability`, token, {
    active,
  });
}

export function createProduct(
  token: string,
  input: ProductFormInput,
): Promise<{ id: string }> {
  return sendJson<{ id: string }>('POST', '/admin/products', token, input);
}

export async function updateProduct(
  token: string,
  id: string,
  input: Partial<ProductFormInput>,
): Promise<void> {
  await sendJson<unknown>('PATCH', `/admin/products/${id}`, token, input);
}

/**
 * `POST /admin/products/:id/image`, multipart con el campo `file`. A
 * propósito NO se fija `Content-Type`: dejar que `apiFetch`/el browser lo
 * hagan a partir del `FormData` es lo que pone el boundary del multipart —
 * fijarlo a mano acá rompería el upload.
 */
export async function uploadProductImage(
  token: string,
  id: string,
  file: File,
): Promise<void> {
  const formData = new FormData();
  formData.append('file', file);
  await apiFetch<unknown>(`/admin/products/${id}/image`, {
    method: 'POST',
    token,
    body: formData,
  });
}

export async function deleteProduct(token: string, id: string): Promise<void> {
  await apiFetch<{ ok: true }>(`/admin/products/${id}`, {
    method: 'DELETE',
    token,
  });
}
