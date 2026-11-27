import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';

/**
 * Roles de aplicación. Un usuario nuevo arranca siempre en `CUSTOMER`;
 * los demás roles sólo se asignan vía la lista blanca de personal
 * (`StaffAllowedEmail`, Task 4).
 */
export enum UserRole {
  CUSTOMER = 'customer',
  ADMIN = 'admin',
  STAFF = 'staff',
  RIDER = 'rider',
}

/** Nombre del tipo enum de Postgres, compartido con `StaffAllowedEmail`. */
export const USER_ROLE_ENUM_NAME = 'user_role';

@Entity('users')
@Unique('UQ_users_email', ['email'])
export class User {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({
    type: 'enum',
    enum: UserRole,
    enumName: USER_ROLE_ENUM_NAME,
    default: UserRole.CUSTOMER,
  })
  role: UserRole;

  /**
   * `citext`: los emails de Google llegan con mayúsculas inconsistentes
   * (p. ej. `Ana@Gmail.com` vs `ana@gmail.com`); la unicidad debe ser
   * case-insensitive sin depender de normalizar el string a mano antes de
   * cada consulta.
   */
  @Column({ type: 'citext' })
  email: string;

  @Column({ name: 'google_id', type: 'varchar', unique: true })
  googleId: string;

  @Column({ type: 'varchar' })
  name: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
