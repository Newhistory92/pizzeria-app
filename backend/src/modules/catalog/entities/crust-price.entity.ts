import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { Crust } from './crust.entity';
import { Size } from './size.entity';

/** Costo extra de una masa para un tamaño dado. A lo sumo una fila por par. */
@Entity('crust_prices')
@Unique('UQ_crust_prices_crust_size', ['crustId', 'sizeId'])
export class CrustPrice {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'crust_id', type: 'uuid' })
  crustId: string;

  @ManyToOne(() => Crust, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'crust_id' })
  crust: Crust;

  @Column({ name: 'size_id', type: 'uuid' })
  sizeId: string;

  @ManyToOne(() => Size)
  @JoinColumn({ name: 'size_id' })
  size: Size;

  @Column({ name: 'extra_price_cents', type: 'integer' })
  extraPriceCents: number;
}
