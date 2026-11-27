import { Check, Column, Entity, PrimaryGeneratedColumn, Unique } from 'typeorm';

/**
 * Horario de atención por día de semana (0 = domingo ... 6 = sábado, según
 * convención de Postgres `extract(dow from ...)`). El set completo se
 * reemplaza vía `PUT /admin/business-hours` (Task 9), de ahí el índice
 * único en `dayOfWeek`: a lo sumo una fila por día.
 */
@Entity('business_hours')
@Unique('UQ_business_hours_day_of_week', ['dayOfWeek'])
@Check('CHK_business_hours_day_of_week_range', '"day_of_week" between 0 and 6')
export class BusinessHours {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'day_of_week', type: 'smallint' })
  dayOfWeek: number;

  @Column({ name: 'open_time', type: 'time' })
  openTime: string;

  @Column({ name: 'close_time', type: 'time' })
  closeTime: string;
}
