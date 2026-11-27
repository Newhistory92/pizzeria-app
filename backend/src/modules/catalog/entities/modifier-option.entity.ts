import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { ModifierGroup } from './modifier-group.entity';

/** Opción dentro de un grupo de modificadores (ej. "Aceitunas" en "Extras"). */
@Entity('modifier_options')
export class ModifierOption {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'modifier_group_id', type: 'uuid' })
  modifierGroupId: string;

  @ManyToOne(() => ModifierGroup, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'modifier_group_id' })
  modifierGroup: ModifierGroup;

  @Column({ type: 'varchar' })
  name: string;
}
