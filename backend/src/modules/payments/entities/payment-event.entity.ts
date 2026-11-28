import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Payment } from './payment.entity';

/**
 * Registro de cada notificación webhook de Mercado Pago recibida para un
 * pago. Columnas fijadas por el esquema que necesita la tarea de webhooks
 * (tarea posterior): `id, payment_id, raw_payload, processed, received_at`.
 *
 * Sin restricción de unicidad: Mercado Pago puede entregar la misma
 * notificación más de una vez (su cuerpo no trae un id de evento propio,
 * sólo `data.id`, que es el id del pago y se repite en cada reintento), y
 * el diseño de idempotencia de la tarea de webhooks es insertar una fila
 * nueva por cada entrega y volver a chequear el estado real contra la API
 * de Mercado Pago, no deduplicar por un id de evento. `processed` lo marca
 * en `true` esa tarea posterior una vez que actuó sobre el evento.
 */
@Entity('payment_events')
export class PaymentEvent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'payment_id', type: 'uuid' })
  paymentId: string;

  @ManyToOne(() => Payment, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'payment_id' })
  payment: Payment;

  @Column({ name: 'raw_payload', type: 'jsonb' })
  rawPayload: Record<string, unknown>;

  @Column({ type: 'boolean', default: false })
  processed: boolean;

  @CreateDateColumn({ name: 'received_at', type: 'timestamptz' })
  receivedAt: Date;
}
