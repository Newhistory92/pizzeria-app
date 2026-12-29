import { apiFetch } from '../api/client';
import type {
  AdminComboDto,
  AdminCouponDto,
  AdminCrustWithPricesDto,
  AdminLoyaltyRewardDto,
  AdminPromotionDto,
  CreateComboInput,
  CreateCouponInput,
  CreatePromotionInput,
  CreateRewardInput,
  MarketingSummary,
  ReportPeriod,
  UpdateComboInput,
  UpdateCouponInput,
  UpdatePromotionInput,
  UpdateRewardInput,
} from './types';

/** `POST`/`PATCH` con cuerpo JSON — mismo wrapper que `lib/products/api.ts`. */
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

/** `date` (YYYY-MM-DD) se agrega sólo cuando se pasa; si no, el backend usa el día comercial actual. */
export function fetchMarketingSummary(
  token: string,
  period: ReportPeriod,
  date?: string,
): Promise<MarketingSummary> {
  const params = new URLSearchParams({ period });
  if (date !== undefined) {
    params.set('date', date);
  }
  return apiFetch<MarketingSummary>(`/admin/marketing/summary?${params.toString()}`, { token });
}

export function fetchCrusts(token: string): Promise<AdminCrustWithPricesDto[]> {
  return apiFetch<AdminCrustWithPricesDto[]>('/admin/crusts', { token });
}

// --- Promociones -----------------------------------------------------------

export function fetchPromotions(token: string): Promise<AdminPromotionDto[]> {
  return apiFetch<AdminPromotionDto[]>('/promotions-admin/promotions', { token });
}

export function createPromotion(
  token: string,
  input: CreatePromotionInput,
): Promise<AdminPromotionDto> {
  return sendJson<AdminPromotionDto>('POST', '/promotions-admin/promotions', token, input);
}

export function updatePromotion(
  token: string,
  id: string,
  input: UpdatePromotionInput,
): Promise<AdminPromotionDto> {
  return sendJson<AdminPromotionDto>('PATCH', `/promotions-admin/promotions/${id}`, token, input);
}

/** `POST /promotions-admin/promotions/:id/image` (multipart) — mismo wrapper que `uploadProductImage`. */
export async function uploadPromotionImage(token: string, id: string, file: File): Promise<void> {
  const formData = new FormData();
  formData.append('file', file);
  await apiFetch<unknown>(`/promotions-admin/promotions/${id}/image`, {
    method: 'POST',
    token,
    body: formData,
  });
}

// --- Cupones ---------------------------------------------------------------

export function fetchCoupons(token: string): Promise<AdminCouponDto[]> {
  return apiFetch<AdminCouponDto[]>('/promotions-admin/coupons', { token });
}

export function createCoupon(token: string, input: CreateCouponInput): Promise<AdminCouponDto> {
  return sendJson<AdminCouponDto>('POST', '/promotions-admin/coupons', token, input);
}

export function updateCoupon(
  token: string,
  id: string,
  input: UpdateCouponInput,
): Promise<AdminCouponDto> {
  return sendJson<AdminCouponDto>('PATCH', `/promotions-admin/coupons/${id}`, token, input);
}

// --- Premios de fidelidad --------------------------------------------------

export function fetchRewards(token: string): Promise<AdminLoyaltyRewardDto[]> {
  return apiFetch<AdminLoyaltyRewardDto[]>('/promotions-admin/rewards', { token });
}

export function createReward(
  token: string,
  input: CreateRewardInput,
): Promise<AdminLoyaltyRewardDto> {
  return sendJson<AdminLoyaltyRewardDto>('POST', '/promotions-admin/rewards', token, input);
}

export function updateReward(
  token: string,
  id: string,
  input: UpdateRewardInput,
): Promise<AdminLoyaltyRewardDto> {
  return sendJson<AdminLoyaltyRewardDto>('PATCH', `/promotions-admin/rewards/${id}`, token, input);
}

// --- Combos ----------------------------------------------------------------

export function fetchCombos(token: string): Promise<AdminComboDto[]> {
  return apiFetch<AdminComboDto[]>('/admin/combos', { token });
}

export function createCombo(token: string, input: CreateComboInput): Promise<AdminComboDto> {
  return sendJson<AdminComboDto>('POST', '/admin/combos', token, input);
}

export function updateCombo(
  token: string,
  id: string,
  input: UpdateComboInput,
): Promise<AdminComboDto> {
  return sendJson<AdminComboDto>('PATCH', `/admin/combos/${id}`, token, input);
}
