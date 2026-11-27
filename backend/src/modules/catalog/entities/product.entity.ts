import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Category } from './category.entity';

/**
 * Producto del catálogo (ej. una pizza). `allowsHalves` habilita pedir mitad
 * y mitad (ver `order_item_halves` en pedidos). Borrado lógico vía
 * `deletedAt`: nunca se hace `DELETE` físico porque pedidos pasados
 * referencian productos por snapshot, no por FK viva.
 */
@Entity('products')
export class Product {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'category_id', type: 'uuid' })
  categoryId: string;

  @ManyToOne(() => Category)
  @JoinColumn({ name: 'category_id' })
  category: Category;

  @Column({ type: 'varchar' })
  name: string;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  @Column({ name: 'image_url', type: 'varchar', nullable: true })
  imageUrl: string | null;

  @Column({ name: 'image_thumb_url', type: 'varchar', nullable: true })
  imageThumbUrl: string | null;

  @Column({ name: 'allows_halves', type: 'boolean', default: false })
  allowsHalves: boolean;

  @Column({ type: 'boolean', default: true })
  active: boolean;

  @Column({ name: 'deleted_at', type: 'timestamptz', nullable: true })
  deletedAt: Date | null;
}
