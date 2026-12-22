import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { Ingredient } from './ingredient.entity';
import { Product } from './product.entity';
import { Size } from './size.entity';

/**
 * Receta: cuánto de un ingrediente lleva un producto. `sizeId` es nullable:
 * NULL significa "aplica a todos los tamaños" (ej. una regla de queso que no
 * cambia por tamaño), mientras que una fila con `sizeId` seteado sobrescribe
 * la cantidad para ese tamaño puntual. `removable` habilita el "sin cebolla"
 * en el pedido (ver `order_item_modifiers.kind = 'remove'`).
 */
@Entity('product_ingredients')
@Unique('UQ_product_ingredients_product_size_ingredient', [
  'productId',
  'sizeId',
  'ingredientId',
])
export class ProductIngredient {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'product_id', type: 'uuid' })
  productId: string;

  @ManyToOne(() => Product, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'product_id' })
  product: Product;

  @Column({ name: 'size_id', type: 'uuid', nullable: true })
  sizeId: string | null;

  @ManyToOne(() => Size, { nullable: true })
  @JoinColumn({ name: 'size_id' })
  size: Size | null;

  @Column({ name: 'ingredient_id', type: 'uuid' })
  ingredientId: string;

  @ManyToOne(() => Ingredient)
  @JoinColumn({ name: 'ingredient_id' })
  ingredient: Ingredient;

  @Column({ type: 'numeric', precision: 10, scale: 3 })
  quantity: string;

  @Column({ type: 'boolean', default: false })
  removable: boolean;

  @Column({ name: 'visible_to_customer', type: 'boolean', default: true })
  visibleToCustomer: boolean;
}
