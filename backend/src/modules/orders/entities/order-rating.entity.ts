import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  OneToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Order } from './order.entity';

/**
 * Calificación rápida del pedido entregado (Task 13, último paso del flujo
 * del cliente). El esquema del diseño no define tabla para esto: a lo sumo
 * una fila por pedido (`order_id` `UNIQUE`, vía el `@OneToOne` de abajo,
 * mismo patrón que `Delivery.orderId` — no se agrega un `@Unique` propio
 * además, porque duplicaría el constraint que TypeORM ya genera para la
 * relación) — calificar dos veces el mismo pedido choca contra ese unique
 * y `OrdersService.rateOrder` lo traduce a `ConflictException` (409),
 * mismo patrón que la idempotencia de `createOrder` (Task 4).
 *
 * `stars` es `smallint` con un CHECK `between 1 and 5`: la base lo exige
 * también, no sólo la validación del controller/service, porque el valor
 * nunca llega acá por otro camino que `rateOrder` (que ya valida, pero el
 * constraint es la última línea de defensa si algo escribiera directo).
 *
 * `onDelete: 'CASCADE'`: si el pedido se borra (no pasa en este dominio,
 * pero mantiene la FK consistente con el resto de `order_*`), la
 * calificación no queda huérfana.
 *
 * Se guarda `user_id` (no sólo se infiere vía `order.user_id`) para no
 * depender de un join al pedido cuando la fase 2 liste calificaciones por
 * cliente.
 */
@Entity('order_ratings')
@Check('CHK_order_ratings_stars_range', '"stars" between 1 and 5')
export class OrderRating {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'order_id', type: 'uuid' })
  orderId: string;

  @OneToOne(() => Order, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_id' })
  order: Order;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @Column({ type: 'smallint' })
  stars: number;

  @Column({ type: 'varchar', nullable: true })
  comment: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
