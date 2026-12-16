import { apiFetch } from '../api/client';
import type {
  OrderDto,
  OrderHistoryFilter,
  OrderHistoryPage,
  RiderDto,
  StoreStatus,
} from './types';

/** `POST` con cuerpo JSON opcional — un wrapper por acción de abajo lo usa para no repetir los mismos headers. */
function postJson<T>(path: string, token: string, body?: unknown): Promise<T> {
  return apiFetch<T>(path, {
    method: 'POST',
    token,
    ...(body !== undefined
      ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : {}),
  });
}

export function fetchKitchenQueue(token: string): Promise<OrderDto[]> {
  return apiFetch<OrderDto[]>('/admin/orders', { token });
}

/** Arma el query string sólo con los filtros presentes; `statuses` se une con comas. */
export function fetchOrderHistory(
  token: string,
  filter: OrderHistoryFilter,
): Promise<OrderHistoryPage> {
  const params = new URLSearchParams();
  if (filter.statuses && filter.statuses.length > 0) {
    params.set('status', filter.statuses.join(','));
  }
  if (filter.from !== undefined) {
    params.set('from', filter.from);
  }
  if (filter.to !== undefined) {
    params.set('to', filter.to);
  }
  if (filter.limit !== undefined) {
    params.set('limit', String(filter.limit));
  }
  if (filter.offset !== undefined) {
    params.set('offset', String(filter.offset));
  }
  const query = params.toString();
  return apiFetch<OrderHistoryPage>(
    `/admin/orders/history${query ? `?${query}` : ''}`,
    { token },
  );
}

export function fetchOrder(token: string, id: string): Promise<OrderDto> {
  return apiFetch<OrderDto>(`/orders/${id}`, { token });
}

export function acceptOrder(token: string, id: string): Promise<OrderDto> {
  return postJson<OrderDto>(`/admin/orders/${id}/accept`, token);
}

export function rejectOrder(token: string, id: string): Promise<OrderDto> {
  return postJson<OrderDto>(`/admin/orders/${id}/reject`, token);
}

export function markReady(token: string, id: string): Promise<OrderDto> {
  return postJson<OrderDto>(`/admin/orders/${id}/ready`, token);
}

export function markOnTheWay(token: string, id: string): Promise<OrderDto> {
  return postJson<OrderDto>(`/admin/orders/${id}/on-the-way`, token);
}

export function markDelivered(token: string, id: string): Promise<OrderDto> {
  return postJson<OrderDto>(`/admin/orders/${id}/delivered`, token);
}

export function cancelOrder(token: string, id: string, reason: string): Promise<OrderDto> {
  return postJson<OrderDto>(`/admin/orders/${id}/cancel`, token, { reason });
}

export async function assignRider(
  token: string,
  id: string,
  riderUserId: string,
): Promise<void> {
  await postJson<{ ok: true }>(`/admin/orders/${id}/assign-rider`, token, { riderUserId });
}

export async function markCashCollected(token: string, id: string): Promise<void> {
  await postJson<{ ok: true }>(`/admin/orders/${id}/cash-collected`, token);
}

export function fetchRiders(token: string): Promise<RiderDto[]> {
  return apiFetch<RiderDto[]>('/admin/riders', { token });
}

export function fetchStoreStatus(token: string): Promise<StoreStatus> {
  return apiFetch<StoreStatus>('/store/status', { token });
}

export async function pauseOrders(token: string): Promise<void> {
  await postJson<{ ok: true }>('/admin/orders/pause', token);
}

export async function resumeOrders(token: string): Promise<void> {
  await postJson<{ ok: true }>('/admin/orders/resume', token);
}
