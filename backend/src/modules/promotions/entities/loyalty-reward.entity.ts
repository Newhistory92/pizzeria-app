import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Crust } from '../../catalog/entities/crust.entity';
import { Product } from '../../catalog/entities/product.entity';
import { Size } from '../../catalog/entities/size.entity';

/**
 * Premio canjeable con sellos. `description` es texto libre (ej. "una pizza
 * mediana gratis", "20% de descuento en tu próximo pedido"): el premio no
 * está limitado a ser un descuento en dinero. `product_id`/`size_id`/
 * `crust_id` identifican el producto concreto que da el premio cuando
 * corresponde (ej. "una pizza mediana gratis" apunta a un producto, tamaño y
 * masa puntuales); son nulos para un premio que es un descuento en dinero o
 * en porcentaje. Nullable hoy porque no hay backfill; el ABM de Task 8 los
 * exige al crear un premio de ese tipo.
 */
@Entity('loyalty_rewards')
export class LoyaltyReward {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar' })
  name: string;

  @Column({ name: 'stamps_required', type: 'smallint' })
  stampsRequired: number;

  @Column({ type: 'varchar' })
  description: string;

  @Column({ name: 'product_id', type: 'uuid', nullable: true })
  productId: string | null;

  @ManyToOne(() => Product, { nullable: true })
  @JoinColumn({ name: 'product_id' })
  product: Product | null;

  @Column({ name: 'size_id', type: 'uuid', nullable: true })
  sizeId: string | null;

  @ManyToOne(() => Size, { nullable: true })
  @JoinColumn({ name: 'size_id' })
  size: Size | null;

  @Column({ name: 'crust_id', type: 'uuid', nullable: true })
  crustId: string | null;

  @ManyToOne(() => Crust, { nullable: true })
  @JoinColumn({ name: 'crust_id' })
  crust: Crust | null;

  @Column({ type: 'boolean', default: true })
  active: boolean;
}
