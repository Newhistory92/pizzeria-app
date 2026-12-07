import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Order } from './order.entity';

/**
 * Línea de pedido: un producto con su tamaño y masa elegidos. Guarda
 * snapshots de nombre y precio (no FKs a `Product`/`Size`/`Crust`) porque el
 * catálogo puede cambiar después de hecho el pedido. `combo_name_snapshot` es
 * nulo salvo que la línea venga de un combo.
 */
@Entity('order_items')
export class OrderItem {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'order_id', type: 'uuid' })
  orderId: string;

  @ManyToOne(() => Order, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_id' })
  order: Order;

  @Column({ name: 'size_name_snapshot', type: 'varchar' })
  sizeNameSnapshot: string;

  @Column({ name: 'crust_name_snapshot', type: 'varchar' })
  crustNameSnapshot: string;

  @Column({ name: 'unit_price_snapshot_cents', type: 'integer' })
  unitPriceSnapshotCents: number;

  @Column({ name: 'combo_name_snapshot', type: 'varchar', nullable: true })
  comboNameSnapshot: string | null;

  @Column({ type: 'integer' })
  quantity: number;
}
