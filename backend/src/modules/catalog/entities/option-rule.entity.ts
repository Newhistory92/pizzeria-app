import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { ModifierOption } from './modifier-option.entity';

/**
 * Regla de compatibilidad entre opciones de modificador. `conflictsWithOptionId`
 * marca una opción que no puede elegirse junto con esta; `requiresOptionId`
 * marca una opción que debe estar elegida para poder elegir esta. Ambas son
 * nullable y, si la opción referenciada se borra, la regla no se borra con
 * ella: solo se limpia la referencia (`SET NULL`).
 */
@Entity('option_rules')
export class OptionRule {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'modifier_option_id', type: 'uuid' })
  modifierOptionId: string;

  @ManyToOne(() => ModifierOption, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'modifier_option_id' })
  modifierOption: ModifierOption;

  @Column({ name: 'conflicts_with_option_id', type: 'uuid', nullable: true })
  conflictsWithOptionId: string | null;

  @ManyToOne(() => ModifierOption, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'conflicts_with_option_id' })
  conflictsWithOption: ModifierOption | null;

  @Column({ name: 'requires_option_id', type: 'uuid', nullable: true })
  requiresOptionId: string | null;

  @ManyToOne(() => ModifierOption, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'requires_option_id' })
  requiresOption: ModifierOption | null;
}
