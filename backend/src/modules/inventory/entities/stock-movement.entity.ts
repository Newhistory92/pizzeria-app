import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { User } from '../../auth/entities/user.entity';
import { Ingredient } from '../../catalog/entities/ingredient.entity';
import { Order } from '../../orders/entities/order.entity';

/**
 * Tipo de movimiento de stock: compra (entrada), desperdicio, ajuste manual
 * o consumo por venta.
 */
export enum StockMovementType {
  PURCHASE = 'purchase',
  WASTE = 'waste',
  ADJUSTMENT = 'adjustment',
  CONSUMPTION = 'consumption',
}

/** Nombre del tipo enum de Postgres para `stock_movements.type`. */
export const STOCK_MOVEMENT_TYPE_ENUM_NAME = 'stock_movement_type';

/**
 * Movimiento de stock de un insumo. `quantity` usa `numeric` (cantidades
 * físicas fraccionarias, igual que `Ingredient.stockQuantity`) y es firmada:
 * positiva suma stock, negativa lo descuenta. Los campos de origen (`order_id`,
 * `created_by`) son opcionales según el tipo de movimiento.
 */
@Entity('stock_movements')
export class StockMovement {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'ingredient_id', type: 'uuid' })
  ingredientId: string;

  @ManyToOne(() => Ingredient, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'ingredient_id' })
  ingredient: Ingredient;

  @Column({
    type: 'enum',
    enum: StockMovementType,
    enumName: STOCK_MOVEMENT_TYPE_ENUM_NAME,
  })
  type: StockMovementType;

  @Column({ type: 'numeric', precision: 10, scale: 3 })
  quantity: string;

  @Column({ name: 'order_id', type: 'uuid', nullable: true })
  orderId: string | null;

  @ManyToOne(() => Order, { nullable: true })
  @JoinColumn({ name: 'order_id' })
  order: Order | null;

  @Column({ type: 'varchar', nullable: true })
  reason: string | null;

  @Column({ name: 'created_by', type: 'uuid', nullable: true })
  createdBy: string | null;

  @ManyToOne(() => User, { nullable: true })
  @JoinColumn({ name: 'created_by' })
  createdByUser: User | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
