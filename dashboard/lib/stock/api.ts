import { apiFetch } from '../api/client';
import type { IngredientFormInput, MovementType, StockIngredient, StockMovement } from './types';

/** `POST`/`PATCH` con cuerpo JSON — mismo wrapper que `lib/products/api.ts`/`lib/orders/api.ts`. */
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

/**
 * `GET /admin/inventory/ingredients` (Task 4) — admin-only, el único
 * endpoint de este módulo que expone costo. `includeArchived` siempre viaja
 * explícito en el query string (nunca se omite cuando es `false`): así el
 * handler MSW de los tests puede distinguir "no vino" de "vino en false" sin
 * ambigüedad.
 */
export function fetchStockIngredients(
  token: string,
  includeArchived: boolean,
): Promise<StockIngredient[]> {
  return apiFetch<StockIngredient[]>(
    `/admin/inventory/ingredients?includeArchived=${includeArchived}`,
    { token },
  );
}

/**
 * `GET /admin/inventory/movements/detailed` (Task 5) — NUNCA el
 * `/admin/inventory/movements` compartido con `staff`: ese excluye a
 * propósito el costo, y esta pantalla (admin-only) lo necesita.
 */
export function fetchMovements(
  token: string,
  params: { ingredientId?: string; limit?: number },
): Promise<StockMovement[]> {
  const query = new URLSearchParams();
  if (params.ingredientId !== undefined) {
    query.set('ingredientId', params.ingredientId);
  }
  if (params.limit !== undefined) {
    query.set('limit', String(params.limit));
  }
  const queryString = query.toString();
  const path = queryString
    ? `/admin/inventory/movements/detailed?${queryString}`
    : '/admin/inventory/movements/detailed';
  return apiFetch<StockMovement[]>(path, { token });
}

/**
 * `POST /admin/inventory/movements`. Revisión (brief Task 6): `unitCostCents`
 * no puede construirse con `input.unitCostCents || undefined` ni ningún otro
 * atajo que trate `0` como ausente — el backend distingue `undefined`
 * ("caé al costo de referencia del insumo", ver
 * `InventoryAdminController.parseUnitCostCents`) de `0` (un costo real, p.
 * ej. una donación). Por eso el cuerpo se arma condicionando sobre
 * `!== undefined`, nunca sobre la verdad del valor.
 */
export async function registerMovement(
  token: string,
  input: {
    ingredientId: string;
    type: MovementType;
    quantity: number;
    reason?: string;
    unitCostCents?: number;
  },
): Promise<void> {
  const body: Record<string, unknown> = {
    ingredientId: input.ingredientId,
    type: input.type,
    quantity: input.quantity,
  };
  if (input.reason !== undefined) {
    body.reason = input.reason;
  }
  if (input.unitCostCents !== undefined) {
    body.unitCostCents = input.unitCostCents;
  }
  await sendJson<{ ok: true; stockQuantity: string }>(
    'POST',
    '/admin/inventory/movements',
    token,
    body,
  );
}

export function createIngredient(
  token: string,
  input: IngredientFormInput,
): Promise<{ id: string }> {
  return sendJson<{ id: string }>('POST', '/admin/ingredients', token, input);
}

export async function updateIngredient(
  token: string,
  id: string,
  input: Partial<IngredientFormInput>,
): Promise<void> {
  await sendJson<unknown>('PATCH', `/admin/ingredients/${id}`, token, input);
}

export async function archiveIngredient(token: string, id: string): Promise<void> {
  await apiFetch<{ ok: true }>(`/admin/ingredients/${id}/archive`, {
    method: 'POST',
    token,
  });
}

export async function restoreIngredient(token: string, id: string): Promise<void> {
  await apiFetch<{ ok: true }>(`/admin/ingredients/${id}/restore`, {
    method: 'POST',
    token,
  });
}
