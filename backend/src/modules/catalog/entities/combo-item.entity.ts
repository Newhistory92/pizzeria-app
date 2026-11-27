import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { Combo } from './combo.entity';
import { Product } from './product.entity';
import { Size } from './size.entity';

/** Ítem de un combo: qué producto/tamaño incluye y en qué cantidad. */
@Entity('combo_items')
@Unique('UQ_combo_items_combo_product_size', [
  'comboId',
  'productId',
  'sizeId',
])
export class ComboItem {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'combo_id', type: 'uuid' })
  comboId: string;

  @ManyToOne(() => Combo, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'combo_id' })
  combo: Combo;

  @Column({ name: 'product_id', type: 'uuid' })
  productId: string;

  @ManyToOne(() => Product)
  @JoinColumn({ name: 'product_id' })
  product: Product;

  @Column({ name: 'size_id', type: 'uuid' })
  sizeId: string;

  @ManyToOne(() => Size)
  @JoinColumn({ name: 'size_id' })
  size: Size;

  @Column({ type: 'smallint', default: 1 })
  quantity: number;
}
