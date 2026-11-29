import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Premio canjeable con sellos. `description` es texto libre (ej. "una pizza
 * mediana gratis", "20% de descuento en tu próximo pedido"): el premio no
 * está limitado a ser un descuento en dinero.
 */
@Entity('loyalty_rewards')
export class LoyaltyReward {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar' })
  name: string;

  @Column({ name: 'stamps_required', type: 'smallint' })
  stampsRequired: number;

  @Column({ type: 'varchar' })
  description: string;

  @Column({ type: 'boolean', default: true })
  active: boolean;
}
