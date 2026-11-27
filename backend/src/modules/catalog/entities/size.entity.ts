import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** Tamaño de producto (ej. "Chica", "Mediana", "Grande"), compartido entre productos. */
@Entity('sizes')
export class Size {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar' })
  name: string;

  @Column({ name: 'sort_order', type: 'integer', default: 0 })
  sortOrder: number;
}
