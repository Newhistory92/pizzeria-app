import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Premio canjeable con sellos. `reward_value_cents` es el descuento en
 * centavos que otorga el premio al canjearse.
 */
@Entity('loyalty_rewards')
export class LoyaltyReward {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar' })
  name: string;

  @Column({ name: 'stamps_required', type: 'smallint' })
  stampsRequired: number;

  @Column({ name: 'reward_value_cents', type: 'integer' })
  rewardValueCents: number;

  @Column({ type: 'boolean', default: true })
  active: boolean;
}
