import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Product } from './product.entity';

/**
 * Grupo de modificadores (ej. "Extras", "Aderezos"). `productId` nullable:
 * NULL significa que el grupo es global (aplica a cualquier producto), no
 * nulo lo liga a un producto específico. `minSelect`/`maxSelect` acotan
 * cuántas opciones del grupo puede elegir el cliente.
 */
@Entity('modifier_groups')
export class ModifierGroup {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'product_id', type: 'uuid', nullable: true })
  productId: string | null;

  @ManyToOne(() => Product, { nullable: true, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'product_id' })
  product: Product | null;

  @Column({ type: 'varchar' })
  name: string;

  @Column({ name: 'min_select', type: 'smallint' })
  minSelect: number;

  @Column({ name: 'max_select', type: 'smallint' })
  maxSelect: number;
}
