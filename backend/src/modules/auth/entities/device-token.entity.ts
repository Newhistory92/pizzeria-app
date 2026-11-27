import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { User } from './user.entity';

/** Plataforma del dispositivo que registra el push token de Expo. */
export enum DevicePlatform {
  IOS = 'ios',
  ANDROID = 'android',
}

@Entity('device_tokens')
@Unique('UQ_device_tokens_expo_push_token', ['expoPushToken'])
export class DeviceToken {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ name: 'expo_push_token', type: 'varchar' })
  expoPushToken: string;

  @Column({
    type: 'enum',
    enum: DevicePlatform,
    enumName: 'device_platform',
  })
  platform: DevicePlatform;

  @Column({ type: 'boolean', default: true })
  active: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
