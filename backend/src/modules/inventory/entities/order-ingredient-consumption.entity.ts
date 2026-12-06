import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { Ingredient } from '../../catalog/entities/ingredient.entity';
import { Order } from '../../orders/entities/order.entity';

/**
 * Consumo congelado de un insumo para un pedido: cuánto va a descontar ese
 * pedido, calculado al momento de congelarlo. `quantity` es positiva (es
 * "cuánto va a consumir", no un movimiento firmado) y `numeric` por ser una
 * cantidad física fraccionaria. Una fila por insumo por pedido: la cantidad ya
 * viene sumada de todos los ítems.
 */
@Entity('order_ingredient_consumptions')
@Unique('UQ_order_ingredient_consumptions_order_ingredient', ['orderId', 'ingredientId'])
export class OrderIngredientConsumption {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'order_id', type: 'uuid' })
  orderId: string;

  @ManyToOne(() => Order, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_id' })
  order: Order;

  @Column({ name: 'ingredient_id', type: 'uuid' })
  ingredientId: string;

  @ManyToOne(() => Ingredient, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'ingredient_id' })
  ingredient: Ingredient;

  @Column({ type: 'numeric', precision: 10, scale: 3 })
  quantity: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
