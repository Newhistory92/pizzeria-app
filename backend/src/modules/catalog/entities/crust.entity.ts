import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** Tipo de masa/borde (ej. "Tradicional", "Rellena"). El extra por tamaño vive en `CrustPrice`. */
@Entity('crusts')
export class Crust {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar' })
  name: string;
}
