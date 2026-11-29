import { Column, Entity, JoinColumn, OneToOne, PrimaryColumn } from 'typeorm';
import { User } from '../../auth/entities/user.entity';

/**
 * Repartidor. `user_id` es a la vez PK y FK a `users` (Task 7 brief): un
 * repartidor es un `User` con `role = rider` (Task 1) que además tiene fila
 * acá — no hay un id propio porque no hace falta, `riders` sólo agrega los
 * datos específicos del reparto sobre un usuario que ya existe.
 *
 * En el MVP no hay pantallas de repartidor (decisión de diseño, "Pantallas
 * de repartidor → fase 2"): esta fila la crea un seed/admin manualmente, no
 * un endpoint de este plan. `available` queda sin uso todavía (no hay
 * asignación automática por disponibilidad, Task 7 asigna a mano desde el
 * dashboard) pero se persiste para no romper ese flujo futuro.
 */
@Entity('riders')
export class Rider {
  @PrimaryColumn({ name: 'user_id', type: 'uuid' })
  userId: string;

  @OneToOne(() => User)
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ name: 'vehicle_type', type: 'varchar' })
  vehicleType: string;

  @Column({ type: 'boolean', default: true })
  available: boolean;
}
