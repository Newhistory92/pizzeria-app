import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Combo } from '../../catalog/entities/combo.entity';
import { Order } from './order.entity';

/**
 * Resumen por combo de un pedido: una fila por combo DISTINTO pedido (no
 * por unidad), con `quantity` = cuántas veces apareció ese id en
 * `comboIds` y el precio/nombre del combo congelados al momento de la
 * compra. `order_items` no alcanza para esto: ahí sólo sobreviven las
 * líneas ya expandidas del combo (un `combo_name_snapshot` por línea), sin
 * ninguna fila que diga "esto fue 1 unidad del combo X" — eso es lo que la
 * Task 4 (resumen de marketing) necesita leer de acá.
 */
@Entity('order_combos')
export class OrderCombo {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'order_id', type: 'uuid' })
  orderId: string;

  @ManyToOne(() => Order, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_id' })
  order: Order;

  @Column({ name: 'combo_id', type: 'uuid' })
  comboId: string;

  @ManyToOne(() => Combo, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'combo_id' })
  combo: Combo;

  @Column({ name: 'combo_name_snapshot', type: 'varchar' })
  comboNameSnapshot: string;

  @Column({ name: 'unit_price_snapshot_cents', type: 'integer' })
  unitPriceSnapshotCents: number;

  @Column({ type: 'integer' })
  quantity: number;
}
