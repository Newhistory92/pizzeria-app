import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** Combo de productos a precio fijo (ej. "2 pizzas + bebida"). Ítems en `ComboItem`. */
@Entity('combos')
export class Combo {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar' })
  name: string;

  @Column({ name: 'price_cents', type: 'integer' })
  priceCents: number;

  @Column({ type: 'boolean', default: true })
  active: boolean;
}
