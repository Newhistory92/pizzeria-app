import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Zona de entrega: un polígono geográfico con su costo de envío y ETA.
 * `polygon` se guarda como `geometry(Polygon, 4326)` (WGS84, igual que
 * lat/lng de GPS) con índice GIST para que `ZoneResolverService` pueda
 * resolver `ST_Covers(polygon, punto)` usando el índice en vez de un
 * sequential scan.
 *
 * El admin puede dibujar polígonos que se superponen por error; cuando eso
 * pasa, `ZoneResolverService` desempata siempre por `deliveryFeeCents ASC,
 * id ASC` (ver ese servicio), nunca al azar.
 */
@Entity('delivery_zones')
export class DeliveryZone {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar' })
  name: string;

  @Index('IDX_delivery_zones_polygon', { spatial: true })
  @Column({
    type: 'geometry',
    spatialFeatureType: 'Polygon',
    srid: 4326,
  })
  polygon: string;

  @Column({ name: 'delivery_fee_cents', type: 'integer' })
  deliveryFeeCents: number;

  @Column({ name: 'eta_min_minutes', type: 'smallint' })
  etaMinMinutes: number;

  @Column({ name: 'eta_max_minutes', type: 'smallint' })
  etaMaxMinutes: number;

  @Column({ type: 'boolean', default: true })
  active: boolean;
}
