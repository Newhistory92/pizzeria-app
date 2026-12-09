import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { User } from '../../auth/entities/user.entity';
import { Order } from '../../orders/entities/order.entity';
import { LoyaltyReward } from './loyalty-reward.entity';

/**
 * Canje de un premio de fidelidad por un usuario. `order_id` es nulo si el
 * canje no va atado a un pedido. `released_at` es nulo mientras el canje
 * sigue vigente; se completa cuando el pedido que lo consumió se cancela o
 * rechaza, para liberar el premio sin borrar el historial.
 */
@Entity('loyalty_redemptions')
export class LoyaltyRedemption {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ name: 'reward_id', type: 'uuid' })
  rewardId: string;

  @ManyToOne(() => LoyaltyReward, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'reward_id' })
  reward: LoyaltyReward;

  @Column({ name: 'order_id', type: 'uuid', nullable: true })
  orderId: string | null;

  @ManyToOne(() => Order, { nullable: true })
  @JoinColumn({ name: 'order_id' })
  order: Order | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @Column({ name: 'released_at', type: 'timestamptz', nullable: true })
  releasedAt: Date | null;
}
