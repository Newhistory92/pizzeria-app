import { Check, Column, Entity, PrimaryColumn } from 'typeorm';

/**
 * Configuración del local: una única fila (singleton), sembrada por la
 * migración. `id` está fijado a `1` por un CHECK — nunca se inserta una
 * segunda fila.
 */
@Entity('store_settings')
@Check('CHK_store_settings_singleton', '"id" = 1')
export class StoreSettings {
  @PrimaryColumn({ type: 'smallint', default: 1 })
  id: number;

  @Column({ name: 'accepting_orders', type: 'boolean', default: true })
  acceptingOrders: boolean;

  @Column({ name: 'min_order_amount_cents', type: 'integer', default: 0 })
  minOrderAmountCents: number;

  @Column({ name: 'report_day_cutoff_hour', type: 'smallint', default: 6 })
  reportDayCutoffHour: number;

  @Column({ type: 'varchar' })
  timezone: string;
}
