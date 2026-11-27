import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { USER_ROLE_ENUM_NAME, UserRole } from './user.entity';

/**
 * Lista blanca de personal: una fila activa habilita a ese email a recibir
 * un rol distinto de `customer` al loguearse con Google (Task 4). El `User`
 * correspondiente puede no existir todavía — se invita por email antes de
 * que la persona haga su primer login.
 */
@Entity('staff_allowed_emails')
@Unique('UQ_staff_allowed_emails_email', ['email'])
export class StaffAllowedEmail {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** `citext`: misma razón que `users.email` — case-insensitive. */
  @Column({ type: 'citext' })
  email: string;

  @Column({ type: 'enum', enum: UserRole, enumName: USER_ROLE_ENUM_NAME })
  role: UserRole;

  @Column({ type: 'boolean', default: true })
  active: boolean;

  /** Email del admin que creó la invitación; informativo, no es una FK. */
  @Column({ name: 'invited_by', type: 'varchar', nullable: true })
  invitedBy: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
