import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { Payment } from './payment.entity';

/**
 * Registro de cada notificación webhook de Mercado Pago recibida para un
 * pago, usado para procesar los eventos de forma idempotente (una tarea
 * posterior consume esta tabla): `externalEventId` es el id que manda
 * Mercado Pago en cada notificación y es único, así un reintento del mismo
 * webhook no se procesa dos veces. `payload` guarda el cuerpo crudo para
 * auditoría/debug.
 *
 * No especificada por columnas en el diseño del plan (a diferencia de
 * `payments`/`refunds`); se modela aquí con el mínimo necesario para
 * idempotencia de webhook, que es la preocupación explícita del plan.
 */
@Entity('payment_events')
@Unique('UQ_payment_events_external_event_id', ['externalEventId'])
export class PaymentEvent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'payment_id', type: 'uuid' })
  paymentId: string;

  @ManyToOne(() => Payment, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'payment_id' })
  payment: Payment;

  @Column({ name: 'external_event_id', type: 'varchar' })
  externalEventId: string;

  @Column({ type: 'jsonb' })
  payload: Record<string, unknown>;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
