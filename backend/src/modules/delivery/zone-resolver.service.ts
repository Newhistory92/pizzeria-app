import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { DeliveryZone } from './entities/delivery-zone.entity';

/** Fila cruda que devuelve la consulta de resolución (columnas snake_case). */
interface DeliveryZoneRow {
  id: string;
  name: string;
  delivery_fee_cents: number;
  eta_min_minutes: number;
  eta_max_minutes: number;
  active: boolean;
}

const toDeliveryZone = (row: DeliveryZoneRow): DeliveryZone => {
  const zone = new DeliveryZone();
  zone.id = row.id;
  zone.name = row.name;
  zone.deliveryFeeCents = row.delivery_fee_cents;
  zone.etaMinMinutes = row.eta_min_minutes;
  zone.etaMaxMinutes = row.eta_max_minutes;
  zone.active = row.active;
  return zone;
};

/**
 * Resuelve a qué zona de entrega pertenece un punto (lat/lng de GPS).
 *
 * Usa `ST_Covers`, no `ST_Contains`: `ST_Contains` deja afuera los puntos
 * que caen exactamente sobre el borde del polígono, y un punto sobre el
 * borde debe resolver igual que uno adentro.
 *
 * Si el punto cae dentro de más de una zona activa (polígonos superpuestos,
 * típicamente por un error del admin al dibujarlos), desempata siempre por
 * `delivery_fee_cents ASC, id ASC` y toma la primera fila: el cliente paga
 * el envío más barato de las zonas que lo cubren, y el resultado es el
 * mismo en cada llamada (nunca "la que Postgres devuelva primero").
 */
@Injectable()
export class ZoneResolverService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /**
   * Lista las zonas activas, ordenadas por nombre. Lectura pública (sin JWT):
   * la usa `ZonesController` para que la app pueda mostrar las zonas de
   * entrega disponibles antes de que el cliente inicie sesión. No expone el
   * polígono (eso queda sólo para el ABM de admin).
   */
  async listActiveZones(): Promise<DeliveryZone[]> {
    const rows: DeliveryZoneRow[] = await this.dataSource.query(
      `select id, name, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active
       from delivery_zones
       where active = true
       order by name asc`,
    );
    return rows.map(toDeliveryZone);
  }

  async resolveZoneForPoint(
    lat: number,
    lng: number,
  ): Promise<DeliveryZone | null> {
    const rows: DeliveryZoneRow[] = await this.dataSource.query(
      `select id, name, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active
       from delivery_zones
       where active = true
         and ST_Covers(polygon, ST_SetSRID(ST_MakePoint($1, $2), 4326))
       order by delivery_fee_cents asc, id asc
       limit 1`,
      [lng, lat],
    );

    if (rows.length === 0) {
      return null;
    }

    return toDeliveryZone(rows[0]);
  }
}
