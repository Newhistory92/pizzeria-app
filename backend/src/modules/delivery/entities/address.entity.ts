import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { User } from '../../auth/entities/user.entity';
import { DeliveryZone } from './delivery-zone.entity';

/**
 * Dirección guardada por un cliente. Se crea asociada a la zona ya
 * resuelta por `ZoneResolverService` (`deliveryZoneId`) para no tener que
 * recalcular el punto-en-polígono en cada pedido.
 *
 * Sólo la entidad y la tabla se crean en esta tarea: el alta/listado
 * (`POST/GET /addresses`) es de un plan posterior.
 */
@Entity('addresses')
export class Address {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ type: 'varchar' })
  label: string;

  @Column({ type: 'double precision' })
  lat: number;

  @Column({ type: 'double precision' })
  lng: number;

  @Column({ name: 'formatted_address', type: 'varchar' })
  formattedAddress: string;

  @Column({ name: 'reference_note', type: 'varchar', nullable: true })
  referenceNote: string | null;

  @Column({ name: 'delivery_zone_id', type: 'uuid' })
  deliveryZoneId: string;

  @ManyToOne(() => DeliveryZone, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'delivery_zone_id' })
  deliveryZone: DeliveryZone;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
