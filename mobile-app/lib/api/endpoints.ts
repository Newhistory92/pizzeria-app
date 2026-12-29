import type {
  ActivePromotionDto,
  AddressDto,
  AuthResponse,
  CreateOrderBody,
  LoyaltyBalanceDto,
  OrderDto,
  OrderQuoteDto,
  ProductCustomizationDto,
  PublicCatalogDto,
  PublicZoneDto,
  QuoteOrderBody,
  ResolveZoneResponse,
  StoreStatusResponse,
} from '@/types/api';

import { apiFetch } from './client';

const JSON_HEADERS = { 'Content-Type': 'application/json' };

export const api = {
  zones(): Promise<PublicZoneDto[]> {
    return apiFetch<PublicZoneDto[]>('/zones');
  },

  resolveZone(lat: number, lng: number): Promise<ResolveZoneResponse> {
    const params = new URLSearchParams({ lat: String(lat), lng: String(lng) });
    return apiFetch<ResolveZoneResponse>(`/zones/resolve?${params.toString()}`);
  },

  storeStatus(): Promise<StoreStatusResponse> {
    return apiFetch<StoreStatusResponse>('/store/status');
  },

  activePromotions(): Promise<ActivePromotionDto[]> {
    return apiFetch<ActivePromotionDto[]>('/promotions/active');
  },

  catalog(): Promise<PublicCatalogDto> {
    return apiFetch<PublicCatalogDto>('/catalog');
  },

  product(id: string): Promise<ProductCustomizationDto> {
    return apiFetch<ProductCustomizationDto>(`/catalog/products/${encodeURIComponent(id)}`);
  },

  loginWithGoogle(idToken: string): Promise<AuthResponse> {
    return apiFetch<AuthResponse>('/auth/google', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ idToken }),
    });
  },

  me(): Promise<AuthResponse['user']> {
    return apiFetch<AuthResponse['user']>('/auth/me');
  },

  addresses(): Promise<AddressDto[]> {
    return apiFetch<AddressDto[]>('/addresses');
  },

  createAddress(body: {
    label: string;
    lat: number;
    lng: number;
    formattedAddress: string;
    referenceNote?: string;
  }): Promise<AddressDto> {
    return apiFetch<AddressDto>('/addresses', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(body),
    });
  },

  quoteOrder(body: QuoteOrderBody): Promise<OrderQuoteDto> {
    return apiFetch<OrderQuoteDto>('/orders/quote', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(body),
    });
  },

  createOrder(body: CreateOrderBody): Promise<OrderDto> {
    return apiFetch<OrderDto>('/orders', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(body),
    });
  },

  order(id: string): Promise<OrderDto> {
    return apiFetch<OrderDto>(`/orders/${encodeURIComponent(id)}`);
  },

  /**
   * Task 9 de la rebanada 3 (seguimiento), §7.7 del spec: todos los pedidos
   * del usuario logueado, más nuevo primero (`orders.controller.ts:112`,
   * registrada antes de `:id` a propósito para que `"mine"` no caiga en esa
   * ruta). La usa `useActiveOrder` para la franja del inicio.
   */
  myOrders(): Promise<OrderDto[]> {
    return apiFetch<OrderDto[]>('/orders/mine');
  },

  syncPayment(id: string): Promise<OrderDto> {
    return apiFetch<OrderDto>(`/orders/${encodeURIComponent(id)}/payment/sync`, {
      method: 'POST',
    });
  },

  loyalty(): Promise<LoyaltyBalanceDto> {
    return apiFetch<LoyaltyBalanceDto>('/loyalty/me');
  },

  /**
   * Calificación del pedido entregado (Task 8 de la rebanada 3,
   * §7.7 del spec). Responde 201 sin cuerpo. No trata el 409 (alguien
   * calificó este mismo pedido desde otro dispositivo) como nada especial
   * acá — lo deja pasar como el `ApiError` que ya es, igual que cualquier
   * otro método de este objeto; es quien llama (`rating-form.tsx`) el que
   * decide tratarlo como éxito.
   */
  rateOrder(id: string, stars: number, comment: string | null): Promise<void> {
    return apiFetch<void>(`/orders/${encodeURIComponent(id)}/rating`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ stars, comment }),
    });
  },
};
