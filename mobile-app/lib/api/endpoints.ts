import type {
  ActivePromotionDto,
  ProductCustomizationDto,
  PublicCatalogDto,
  PublicZoneDto,
  ResolveZoneResponse,
  StoreStatusResponse,
} from '@/types/api';

import { apiFetch } from './client';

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
};
