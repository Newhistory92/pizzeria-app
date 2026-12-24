/**
 * Tipos del dominio de Configuración del local, espejo exacto de lo que
 * expone el backend:
 * - `StoreSettings` — `backend/src/modules/store/entities/store-settings.entity.ts`
 *   y `StoreAdminController` (`GET`/`PATCH /admin/store-settings`).
 * - `BusinessHoursEntry`/`BusinessHoursInput` — `AdminBusinessHoursDto` y
 *   `BusinessHoursEntry` de `StoreAdminController`
 *   (`GET`/`PUT /admin/business-hours`).
 * - `AdminZone`/`CreateZoneInput`/`UpdateZoneInput` — `AdminZoneDto` y las
 *   requests de `ZonesAdminController` (`/admin/zones`). `polygon` viaja
 *   como WKT (`ST_AsText`), misma convención `lng lat` que el resto del
 *   backend.
 * - `StaffRole`/`StaffAllowedEmail`/`CreateStaffEmailInput`/`UpdateStaffEmailInput`
 *   — `StaffAllowedEmail` (entidad) y las requests de `StaffAdminController`
 *   (`/admin/staff-emails`). `createdAt` llega como string ISO (JSON no
 *   tiene tipo `Date`), aunque en el backend sea `Date`.
 *
 * `fetchStoreStatus`/`pauseOrders`/`resumeOrders`/`StoreStatus` NO se
 * redefinen acá — ya existen en `lib/orders/{api,types}.ts` y se reusan
 * desde ahí (ver `lib/config/api.ts`).
 */

export interface StoreSettings {
  id: number;
  acceptingOrders: boolean;
  minOrderAmountCents: number;
  reportDayCutoffHour: number;
  timezone: string;
}

export interface BusinessHoursEntry {
  id: string;
  dayOfWeek: number;
  openTime: string;
  closeTime: string;
}

export interface BusinessHoursInput {
  dayOfWeek: number;
  openTime: string;
  closeTime: string;
}

export interface AdminZone {
  id: string;
  name: string;
  polygon: string;
  deliveryFeeCents: number;
  etaMinMinutes: number;
  etaMaxMinutes: number;
  active: boolean;
}

export interface CreateZoneInput {
  name: string;
  polygon: string;
  deliveryFeeCents: number;
  etaMinMinutes: number;
  etaMaxMinutes: number;
  active?: boolean;
}

export interface UpdateZoneInput {
  name?: string;
  polygon?: string;
  deliveryFeeCents?: number;
  etaMinMinutes?: number;
  etaMaxMinutes?: number;
  active?: boolean;
}

export type StaffRole = 'admin' | 'staff' | 'rider';

export interface StaffAllowedEmail {
  id: string;
  email: string;
  role: StaffRole;
  active: boolean;
  invitedBy: string | null;
  createdAt: string;
}

export interface CreateStaffEmailInput {
  email: string;
  role: StaffRole;
}

export interface UpdateStaffEmailInput {
  active?: boolean;
  role?: StaffRole;
}

/** Punto geográfico decimal, usado por los helpers de polígonos (Task 7). */
export interface LatLng {
  lat: number;
  lng: number;
}
