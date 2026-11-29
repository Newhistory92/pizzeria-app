import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Gasto del negocio. `amount_cents` es dinero: entero en centavos, nunca
 * `numeric`/float. `date` es un día calendario (sin hora ni zona).
 */
@Entity('expenses')
export class Expense {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar' })
  category: string;

  @Column({ name: 'amount_cents', type: 'integer' })
  amountCents: number;

  @Column({ type: 'varchar' })
  description: string;

  @Column({ type: 'date' })
  date: string;
}
