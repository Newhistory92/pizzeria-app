import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { Product } from './product.entity';
import { Size } from './size.entity';

/** Precio base de un producto para un tamaño dado. A lo sumo una fila por par. */
@Entity('product_sizes')
@Unique('UQ_product_sizes_product_size', ['productId', 'sizeId'])
export class ProductSize {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'product_id', type: 'uuid' })
  productId: string;

  @ManyToOne(() => Product, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'product_id' })
  product: Product;

  @Column({ name: 'size_id', type: 'uuid' })
  sizeId: string;

  @ManyToOne(() => Size)
  @JoinColumn({ name: 'size_id' })
  size: Size;

  @Column({ name: 'base_price_cents', type: 'integer' })
  basePriceCents: number;

  @Column({ type: 'boolean', default: true })
  active: boolean;
}
