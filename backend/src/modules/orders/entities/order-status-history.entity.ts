import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { User } from '../../auth/entities/user.entity';
import { Order, ORDER_STATUS_ENUM_NAME, OrderStatus } from './order.entity';

/**
 * Historial de cambios de estado de un pedido, una fila por transición.
 * `changedByUserId` es nulo cuando el cambio lo dispara el sistema (p. ej.
 * expiración automática) en vez de un humano (admin/staff/rider).
 */
@Entity('order_status_history')
export class OrderStatusHistory {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  // Minor de la revisión final de la rebanada 3 (seguimiento): índice
  // agregado por la migración `OrderStatusHistoryOrderIdIndex1797500000000`
  // — se consulta en cada carga de pedido (`statusHistory` del `OrderDto`).
  @Column({ name: 'order_id', type: 'uuid' })
  @Index('IDX_order_status_history_order_id')
  orderId: string;

  @ManyToOne(() => Order, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_id' })
  order: Order;

  @Column({
    type: 'enum',
    enum: OrderStatus,
    enumName: ORDER_STATUS_ENUM_NAME,
  })
  status: OrderStatus;

  @Column({ name: 'changed_by_user_id', type: 'uuid', nullable: true })
  changedByUserId: string | null;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'changed_by_user_id' })
  changedByUser: User | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
