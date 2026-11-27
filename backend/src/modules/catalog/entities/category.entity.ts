import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** Categoría del catálogo (ej. "Pizzas", "Bebidas"). Orden visual via `sortOrder`. */
@Entity('categories')
export class Category {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar' })
  name: string;

  @Column({ name: 'sort_order', type: 'integer', default: 0 })
  sortOrder: number;

  @Column({ type: 'boolean', default: true })
  active: boolean;
}
