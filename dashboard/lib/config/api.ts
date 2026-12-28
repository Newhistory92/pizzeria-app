import { apiFetch } from '../api/client';
import type {
  AdminZone,
  BusinessHoursEntry,
  BusinessHoursInput,
  CreateStaffEmailInput,
  CreateZoneInput,
  StaffAllowedEmail,
  StoreSettings,
  UpdateStaffEmailInput,
  UpdateZoneInput,
} from './types';

// `fetchStoreStatus`, `pauseOrders` y `resumeOrders` ya existen en
// `lib/orders/api.ts` — se reexportan acá para que el resto de este módulo
// (y Task 8 en adelante) los importe desde `lib/config/api` sin tener que
// saber que viven en `orders`.
export { fetchStoreStatus, pauseOrders, resumeOrders } from '../orders/api';

/** `POST`/`PATCH`/`PUT` con cuerpo JSON — mismo wrapper que `lib/marketing/api.ts`. */
function sendJson<T>(
  method: 'POST' | 'PATCH' | 'PUT',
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

// --- Configuración del local -----------------------------------------------

export function fetchStoreSettings(token: string): Promise<StoreSettings> {
  return apiFetch<StoreSettings>('/admin/store-settings', { token });
}

export function updateStoreSettings(
  token: string,
  input: { acceptingOrders?: boolean; minOrderAmountCents?: number },
): Promise<StoreSettings> {
  return sendJson<StoreSettings>('PATCH', '/admin/store-settings', token, input);
}

// --- Horarios de atención ----------------------------------------------------

export function fetchBusinessHours(token: string): Promise<BusinessHoursEntry[]> {
  return apiFetch<BusinessHoursEntry[]>('/admin/business-hours', { token });
}

export function replaceBusinessHours(
  token: string,
  hours: BusinessHoursInput[],
): Promise<BusinessHoursEntry[]> {
  return sendJson<BusinessHoursEntry[]>('PUT', '/admin/business-hours', token, { hours });
}

// --- Zonas de entrega --------------------------------------------------------

export function fetchZones(token: string): Promise<AdminZone[]> {
  return apiFetch<AdminZone[]>('/admin/zones', { token });
}

export function createZone(token: string, input: CreateZoneInput): Promise<AdminZone> {
  return sendJson<AdminZone>('POST', '/admin/zones', token, input);
}

export function updateZone(
  token: string,
  id: string,
  input: UpdateZoneInput,
): Promise<AdminZone> {
  return sendJson<AdminZone>('PATCH', `/admin/zones/${id}`, token, input);
}

export function deactivateZone(token: string, id: string): Promise<{ ok: true }> {
  return apiFetch<{ ok: true }>(`/admin/zones/${id}`, { method: 'DELETE', token });
}

// --- Lista blanca de personal --------------------------------------------------

export function fetchStaffEmails(token: string): Promise<StaffAllowedEmail[]> {
  return apiFetch<StaffAllowedEmail[]>('/admin/staff-emails', { token });
}

export function createStaffEmail(
  token: string,
  input: CreateStaffEmailInput,
): Promise<StaffAllowedEmail> {
  return sendJson<StaffAllowedEmail>('POST', '/admin/staff-emails', token, input);
}

export function updateStaffEmail(
  token: string,
  email: string,
  input: UpdateStaffEmailInput,
): Promise<StaffAllowedEmail> {
  return sendJson<StaffAllowedEmail>(
    'PATCH',
    `/admin/staff-emails/${encodeURIComponent(email)}`,
    token,
    input,
  );
}
