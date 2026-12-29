import { http, HttpResponse, type HttpHandler } from 'msw';

import { API_BASE_URL } from '@/lib/api/client';
import type {
  AddressDto,
  AuthResponse,
  CreateOrderBody,
  LoyaltyBalanceDto,
  OrderDto,
  OrderQuoteDto,
  ProductCustomizationDto,
  PublicCatalogDto,
  PublicZoneDto,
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
  deliveryCode: 'AB12',
  statusHistory: [],
  rating: null,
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

// `/zones` y `/zones/resolve` — defaults genéricos para que cualquier
// pantalla que los llame (hallazgo I1: `useQuote` ahora resuelve el "visto"
// contra `cart.zoneId` + `api.zones()`; `address.tsx` ahora muestra la zona
// resuelta en vivo, I11) no rompa por `onUnhandledRequest: 'error'` en los
// archivos de test que no pisan estos handlers con los suyos propios.
const fakeZone: PublicZoneDto = { id: 'zone-1', name: 'Zona de prueba', deliveryFeeCents: 50000, etaMinMinutes: 20, etaMaxMinutes: 35 };
const fakeResolvedZone = {
  zoneId: 'zone-1',
  name: 'Zona de prueba',
  deliveryFeeCents: 50000,
  etaMinMinutes: 20,
  etaMaxMinutes: 35,
};

// Catálogo mínimo para `OrderSummary` (hallazgo I11) — un único producto
// genérico, suficiente para que `describeLine` no se rompa con arrays
// vacíos (confirmado leyendo `lib/cart/describe.ts`), sin tener que
// mantener una copia del catálogo real en cada test de checkout.
const fakeCatalog: PublicCatalogDto = {
  categories: [
    {
      id: 'cat-1',
      name: 'Pizzas',
      products: [
        {
          id: 'prod-1',
          name: 'Muzzarella',
          description: null,
          imageThumbUrl: null,
          allowsHalves: false,
          fromPriceCents: 500000,
        },
      ],
    },
  ],
  combos: [],
};

const fakeProduct: ProductCustomizationDto = {
  id: 'prod-1',
  name: 'Muzzarella',
  description: null,
  imageUrl: null,
  imageThumbUrl: null,
  allowsHalves: false,
  sizes: [{ id: 'size-1', name: 'Grande', priceCents: 500000 }],
  crusts: [],
  ingredients: [],
  modifierGroups: [],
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

  http.get(url('/zones'), ({ request }) => {
    recordRequest(request);
    return HttpResponse.json([fakeZone]);
  }),

  http.get(url('/zones/resolve'), ({ request }) => {
    recordRequest(request);
    return HttpResponse.json(fakeResolvedZone);
  }),

  // Default genérico, mismo motivo que `/zones`/`/zones/resolve` arriba:
  // `PromoBannerCarousel` (pantalla de elegir zona) usa `usePromotions()`,
  // que ahora golpea esta ruta desde esa pantalla además del inicio.
  http.get(url('/promotions/active'), ({ request }) => {
    recordRequest(request);
    return HttpResponse.json([]);
  }),

  http.get(url('/catalog'), ({ request }) => {
    recordRequest(request);
    return HttpResponse.json(fakeCatalog);
  }),

  http.get(url('/catalog/products/:id'), ({ request }) => {
    recordRequest(request);
    return HttpResponse.json(fakeProduct);
  }),

  http.post(url('/orders/quote'), async ({ request }) => {
    recordRequest(request);
    return HttpResponse.json(fakeQuote);
  }),

  http.post(url('/orders'), async ({ request }) => {
    recordRequest(request);
    // Hallazgo C1 de la revisión final: el backend real (ver
    // `orders.service.ts`) sólo trata `cashChangeForCents` como "no
    // informado" cuando el campo está AUSENTE del body — si está presente
    // y es menor al total, responde 400. Se espeja acá para que un test
    // pueda probar el camino real contra este mock, no sólo contra el tipo.
    const body = (await request.clone().json()) as CreateOrderBody;
    if (
      body.paymentMethod === 'cash' &&
      body.cashChangeForCents !== undefined &&
      body.cashChangeForCents < fakeQuote.totalCents
    ) {
      return HttpResponse.json(
        { message: 'El vuelto debe ser mayor o igual al total del pedido' },
        { status: 400 },
      );
    }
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
