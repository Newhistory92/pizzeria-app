import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { User } from '../../auth/entities/user.entity';
import { Payment } from './payment.entity';
import { PaymentStatus } from './payment.entity';

/**
 * Reembolso (total o parcial) de un pago. `status` guarda el estado crudo
 * de Mercado Pago (ya no reutiliza el enum de `Payment.status`, ver el
 * comentario de la columna). Siempre lo dispara una persona
 * (admin/staff) — `createdBy` no es nulo, a diferencia de
 * `OrderStatusHistory.changedByUserId`.
 */
@Entity('refunds')
@Unique('UQ_refunds_idempotency_key', ['idempotencyKey'])
export class Refund {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'payment_id', type: 'uuid' })
  paymentId: string;

  @ManyToOne(() => Payment)
  @JoinColumn({ name: 'payment_id' })
  payment: Payment;

  @Column({ name: 'mp_refund_id', type: 'varchar', nullable: true })
  mpRefundId: string | null;

  @Column({ name: 'amount_cents', type: 'integer' })
  amountCents: number;

  @Column({ type: 'varchar' })
  reason: string;

  /**
   * Estado CRUDO que devolvió Mercado Pago para el reembolso (final review,
   * Important 2): `varchar`, no el enum `payment_status`. El SDK oficial
   * tipa este campo como `string` abierto (con `approved`/`in_process` como
   * ejemplos documentados), así que no hay un conjunto cerrado que
   * modelar — y un estado no previsto (`in_process`) no puede hacer fallar
   * la escritura DESPUÉS de que Mercado Pago ya aceptó devolver la plata.
   * Arranca en `pending` (fila insertada antes de llamar a Mercado Pago).
   */
  @Column({ type: 'varchar', default: PaymentStatus.PENDING })
  status: string;

  @Column({ name: 'idempotency_key', type: 'varchar' })
  idempotencyKey: string;

  @Column({ name: 'created_by', type: 'uuid' })
  createdBy: string;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'created_by' })
  createdByUser: User;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
