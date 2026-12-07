import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { Combo } from './combo.entity';
import { Crust } from './crust.entity';
import { Product } from './product.entity';
import { Size } from './size.entity';

/** Ítem de un combo: qué producto/tamaño/masa incluye y en qué cantidad. */
@Entity('combo_items')
@Unique('UQ_combo_items_combo_product_size_crust', [
  'comboId',
  'productId',
  'sizeId',
  'crustId',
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

  @Column({ name: 'crust_id', type: 'uuid' })
  crustId: string;

  @ManyToOne(() => Crust)
  @JoinColumn({ name: 'crust_id' })
  crust: Crust;

  @Column({ type: 'smallint', default: 1 })
  quantity: number;
}
