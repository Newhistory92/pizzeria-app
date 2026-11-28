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
import { PaymentStatus, PAYMENT_STATUS_ENUM_NAME } from './payment.entity';

/**
 * Reembolso (total o parcial) de un pago. `status` reutiliza el mismo tipo
 * Postgres que `Payment.status`. Siempre lo dispara una persona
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

  @Column({
    type: 'enum',
    enum: PaymentStatus,
    enumName: PAYMENT_STATUS_ENUM_NAME,
    default: PaymentStatus.PENDING,
  })
  status: PaymentStatus;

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
