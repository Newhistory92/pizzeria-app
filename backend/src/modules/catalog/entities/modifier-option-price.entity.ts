import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { ModifierOption } from './modifier-option.entity';
import { Size } from './size.entity';

/** Precio de una opción de modificador para un tamaño dado. A lo sumo una fila por par. */
@Entity('modifier_option_prices')
@Unique('UQ_modifier_option_prices_option_size', [
  'modifierOptionId',
  'sizeId',
])
export class ModifierOptionPrice {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'modifier_option_id', type: 'uuid' })
  modifierOptionId: string;

  @ManyToOne(() => ModifierOption, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'modifier_option_id' })
  modifierOption: ModifierOption;

  @Column({ name: 'size_id', type: 'uuid' })
  sizeId: string;

  @ManyToOne(() => Size)
  @JoinColumn({ name: 'size_id' })
  size: Size;

  @Column({ name: 'price_cents', type: 'integer' })
  priceCents: number;
}
