import { http, HttpResponse, type HttpHandler } from 'msw';

import { API_BASE_URL } from '@/lib/api/client';
import type {
  AddressDto,
  AuthResponse,
  LoyaltyBalanceDto,
  OrderDto,
  OrderQuoteDto,
} from '@/types/api';

import { recordRequest } from './request-log';

function url(path: string): string {
  return `${API_BASE_URL}${path}`;
}

const fakeAuth: AuthResponse = {
  accessToken: 'jwt-de-prueba',
  user: { id: 'user-1', email: 'cliente@example.com', name: 'Cliente de prueba', role: 'customer' },
};

const fakeAddress: AddressDto = {
  id: 'addr-1',
  label: 'Casa',
  lat: -34.6,
  lng: -58.4,
  formattedAddress: 'Av. Siempre Viva 742',
  referenceNote: null,
  deliveryZoneId: 'zone-1',
  deliveryFeeCents: 50000,
  etaMinMinutes: 20,
  etaMaxMinutes: 35,
};

const fakeQuote: OrderQuoteDto = {
  subtotalCents: 800000,
  deliveryFeeCents: 50000,
  discounts: [],
  discountTotalCents: 0,
  totalCents: 850000,
  couponRejectionReason: null,
  quoteToken: 'quote-token-de-prueba',
  quoteExpiresAt: '2026-12-27T00:10:00.000Z',
};

const fakeOrder: OrderDto = {
  id: 'ord-1',
  orderNumber: 1043,
  status: 'pending_acceptance',
  paymentMethod: 'cash',
  paymentStatus: 'approved',
  subtotalCents: 800000,
  deliveryFeeCents: 50000,
  discountTotalCents: 0,
  totalCents: 850000,
  etaMinMinutes: 20,
  etaMaxMinutes: 35,
  address: { formattedAddress: 'Av. Siempre Viva 742', referenceNote: null },
  discounts: [],
  createdAt: '2026-12-27T00:00:00.000Z',
};

const fakeLoyalty: LoyaltyBalanceDto = {
  stamps: 7,
  rewards: [
    {
      id: 'reward-1',
      name: 'Pizza muzzarella gratis',
      description: 'Canjeable a partir de 10 sellos',
      stampsRequired: 10,
      affordable: false,
    },
  ],
};

// Las nueve rutas nuevas de la rebanada 2 (identidad y checkout). Ninguna
// otra tarea de este plan agrega rutas acá — todas asumen que ya están.
export const handlers: HttpHandler[] = [
  http.post(url('/auth/google'), async ({ request }) => {
    recordRequest(request);
    return HttpResponse.json(fakeAuth);
  }),

  http.get(url('/auth/me'), ({ request }) => {
    recordRequest(request);
    return HttpResponse.json(fakeAuth.user);
  }),

  http.get(url('/addresses'), ({ request }) => {
    recordRequest(request);
    return HttpResponse.json([fakeAddress]);
  }),

  http.post(url('/addresses'), async ({ request }) => {
    recordRequest(request);
    return HttpResponse.json(fakeAddress);
  }),

  http.post(url('/orders/quote'), async ({ request }) => {
    recordRequest(request);
    return HttpResponse.json(fakeQuote);
  }),

  http.post(url('/orders'), async ({ request }) => {
    recordRequest(request);
    return HttpResponse.json(fakeOrder);
  }),

  http.get(url('/orders/:id'), ({ request }) => {
    recordRequest(request);
    return HttpResponse.json(fakeOrder);
  }),

  http.post(url('/orders/:id/payment/sync'), ({ request }) => {
    recordRequest(request);
    return HttpResponse.json(fakeOrder);
  }),

  http.get(url('/loyalty/me'), ({ request }) => {
    recordRequest(request);
    return HttpResponse.json(fakeLoyalty);
  }),
];
