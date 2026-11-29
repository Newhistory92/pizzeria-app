import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Order } from './order.entity';
import { Rider } from './rider.entity';

/**
 * Reparto de un pedido (Task 7). La escribe el dashboard de cocina/admin
 * (`OrdersAdminController`), no el repartidor (que no tiene pantalla propia
 * en el MVP): `assigned_at` se sella al asignar repartidor,
 * `picked_up_at`/`delivered_at` al marcar "en camino"/"entregado" — siempre
 * que exista esta fila, porque un pedido puede entregarse sin repartidor
 * asignado (lo retira el propio dueño del local).
 *
 * `order_id` es `UNIQUE` (vía el `@OneToOne` de abajo): a lo sumo un
 * reparto por pedido — reasignar repartidor actualiza esta misma fila vía
 * upsert, no crea una segunda.
 */
@Entity('deliveries')
export class Delivery {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'order_id', type: 'uuid' })
  orderId: string;

  @OneToOne(() => Order)
  @JoinColumn({ name: 'order_id' })
  order: Order;

  @Column({ name: 'rider_id', type: 'uuid' })
  riderId: string;

  @ManyToOne(() => Rider)
  @JoinColumn({ name: 'rider_id' })
  rider: Rider;

  @Column({ name: 'assigned_at', type: 'timestamptz' })
  assignedAt: Date;

  @Column({ name: 'picked_up_at', type: 'timestamptz', nullable: true })
  pickedUpAt: Date | null;

  @Column({ name: 'delivered_at', type: 'timestamptz', nullable: true })
  deliveredAt: Date | null;
}
