import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Query,
} from '@nestjs/common';
import { ZoneResolverService } from './zone-resolver.service';

export interface ResolveZoneResponse {
  zoneId: string;
  name: string;
  deliveryFeeCents: number;
  etaMinMinutes: number;
  etaMaxMinutes: number;
}

export interface PublicZoneDto {
  id: string;
  name: string;
  deliveryFeeCents: number;
  etaMinMinutes: number;
  etaMaxMinutes: number;
}

/**
 * Resolución de zona de entrega por punto. Endpoint público (sin JWT): el
 * paso de "¿a qué zona pertenece esta dirección?" ocurre en la app antes
 * de que el cliente inicie sesión.
 */
@Controller('zones')
export class ZonesController {
  constructor(private readonly zoneResolver: ZoneResolverService) {}

  /**
   * Lista pública de zonas activas (sin JWT), ordenadas por nombre. No
   * expone el polígono: eso sólo se usa en el ABM de admin.
   */
  @Get()
  async list(): Promise<PublicZoneDto[]> {
    const zones = await this.zoneResolver.listActiveZones();
    return zones.map((zone) => ({
      id: zone.id,
      name: zone.name,
      deliveryFeeCents: zone.deliveryFeeCents,
      etaMinMinutes: zone.etaMinMinutes,
      etaMaxMinutes: zone.etaMaxMinutes,
    }));
  }

  @Get('resolve')
  async resolve(
    @Query('lat') latRaw: string,
    @Query('lng') lngRaw: string,
  ): Promise<ResolveZoneResponse> {
    const lat = this.parseCoordinate(latRaw, -90, 90, 'lat');
    const lng = this.parseCoordinate(lngRaw, -180, 180, 'lng');

    const zone = await this.zoneResolver.resolveZoneForPoint(lat, lng);
    if (!zone) {
      throw new NotFoundException(
        'Ninguna zona de entrega cubre ese punto',
      );
    }

    return {
      zoneId: zone.id,
      name: zone.name,
      deliveryFeeCents: zone.deliveryFeeCents,
      etaMinMinutes: zone.etaMinMinutes,
      etaMaxMinutes: zone.etaMaxMinutes,
    };
  }

  private parseCoordinate(
    raw: string | undefined,
    min: number,
    max: number,
    paramName: string,
  ): number {
    const value = Number(raw);
    if (raw === undefined || raw === '' || !Number.isFinite(value)) {
      throw new BadRequestException(`${paramName} debe ser un número`);
    }
    if (value < min || value > max) {
      throw new BadRequestException(
        `${paramName} debe estar entre ${min} y ${max}`,
      );
    }
    return value;
  }
}
