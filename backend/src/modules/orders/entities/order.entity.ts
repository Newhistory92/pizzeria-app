import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { User } from '../../auth/entities/user.entity';
import { Address } from '../../delivery/entities/address.entity';
import { DeliveryZone } from '../../delivery/entities/delivery-zone.entity';

/**
 * Estados del ciclo de vida de un pedido. `PENDING_PAYMENT` sólo aplica a
 * pedidos pagados con Mercado Pago (esperando la confirmación del webhook);
 * un pedido en efectivo arranca directo en `PENDING_ACCEPTANCE`.
 */
export enum OrderStatus {
  PENDING_PAYMENT = 'pending_payment',
  PENDING_ACCEPTANCE = 'pending_acceptance',
  ACCEPTED = 'accepted',
  READY = 'ready',
  ON_THE_WAY = 'on_the_way',
  DELIVERED = 'delivered',
  REJECTED = 'rejected',
  CANCELLED = 'cancelled',
  EXPIRED = 'expired',
}

/** Nombre del tipo enum de Postgres para `orders.status` / `order_status_history.status`. */
export const ORDER_STATUS_ENUM_NAME = 'order_status';

/** Métodos de pago soportados. */
export enum PaymentMethod {
  MERCADOPAGO = 'mercadopago',
  CASH = 'cash',
}

/** Nombre del tipo enum de Postgres para `orders.payment_method`. */
export const PAYMENT_METHOD_ENUM_NAME = 'payment_method';

/**
 * Pedido. Guarda un snapshot de la dirección y de la zona de entrega en el
 * momento de la compra (`address_*_snapshot`, `eta_*_minutes`) para que un
 * cambio posterior en `Address`/`DeliveryZone` no altere pedidos ya hechos.
 */
@Entity('orders')
@Unique('UQ_orders_idempotency_key', ['idempotencyKey'])
// Respaldo a nivel base (final review, Critical 1): ni el envío ni el total
// pueden ser negativos, aunque algún camino de código futuro se saltee las
// validaciones del controller/`PricingService`. Creadas a mano por la
// migración `OrdersNonNegativeAmounts`; declaradas acá para que un
// `migration:generate` futuro no las vea como drift a borrar.
@Check('CHK_orders_delivery_fee_cents_non_negative', '"delivery_fee_cents" >= 0')
@Check('CHK_orders_total_cents_non_negative', '"total_cents" >= 0')
export class Order {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  // Task 1 (plan dashboard modo cocina y pedidos): número correlativo y
  // legible ("#1043") para que cocina identifique un pedido en voz alta sin
  // usar el UUID. Respaldado por la secuencia `orders_order_number_seq`
  // (migración `OrdersOrderNumber`) vía `default nextval(...)`: el write va
  // por SQL crudo como el resto de `orders`, así que nunca se asigna acá.
  @Column({ name: 'order_number', type: 'int' })
  orderNumber: number;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ name: 'address_id', type: 'uuid' })
  addressId: string;

  @ManyToOne(() => Address, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'address_id' })
  address: Address;

  @Column({ name: 'address_formatted_snapshot', type: 'varchar' })
  addressFormattedSnapshot: string;

  @Column({ name: 'address_reference_snapshot', type: 'varchar', nullable: true })
  addressReferenceSnapshot: string | null;

  @Column({ name: 'address_lat', type: 'double precision' })
  addressLat: number;

  @Column({ name: 'address_lng', type: 'double precision' })
  addressLng: number;

  @Column({ name: 'delivery_zone_id', type: 'uuid' })
  deliveryZoneId: string;

  @ManyToOne(() => DeliveryZone, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'delivery_zone_id' })
  deliveryZone: DeliveryZone;

  @Column({ name: 'eta_min_minutes', type: 'smallint' })
  etaMinMinutes: number;

  @Column({ name: 'eta_max_minutes', type: 'smallint' })
  etaMaxMinutes: number;

  @Column({
    type: 'enum',
    enum: OrderStatus,
    enumName: ORDER_STATUS_ENUM_NAME,
    default: OrderStatus.PENDING_ACCEPTANCE,
  })
  status: OrderStatus;

  @Column({ name: 'subtotal_cents', type: 'integer' })
  subtotalCents: number;

  @Column({ name: 'delivery_fee_cents', type: 'integer' })
  deliveryFeeCents: number;

  @Column({ name: 'discount_total_cents', type: 'integer' })
  discountTotalCents: number;

  @Column({ name: 'total_cents', type: 'integer' })
  totalCents: number;

  @Column({
    name: 'payment_method',
    type: 'enum',
    enum: PaymentMethod,
    enumName: PAYMENT_METHOD_ENUM_NAME,
  })
  paymentMethod: PaymentMethod;

  @Column({ name: 'idempotency_key', type: 'varchar' })
  idempotencyKey: string;

  @Column({ name: 'rider_id', type: 'uuid', nullable: true })
  riderId: string | null;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'rider_id' })
  rider: User | null;

  @Column({ name: 'expires_at', type: 'timestamptz', nullable: true })
  expiresAt: Date | null;

  // Final review, Important (producto ya aprobó la decisión): `jti` del
  // quote-token efectivamente honrado por este pedido (`quote_honor`), o
  // null si este pedido no honró ninguna cotización. Junto con el índice
  // único parcial `UQ_orders_quote_jti` (migración
  // `OrdersQuoteJtiSingleUse`), hace que un mismo token no pueda honrarse
  // dos veces — ver `OrdersService.resolveCompetitiveDiscount`. El write va
  // por SQL crudo como el resto de `orders`; esta declaración es sólo para
  // documentación de esquema.
  @Column({ name: 'quote_jti', type: 'uuid', nullable: true })
  quoteJti: string | null;

  // Minor de la revisión final de la rebanada 3 (seguimiento): columna
  // agregada por la migración `OrdersDeliveryCode1797400000000`, con su
  // propio default generado por la base (`gen_delivery_code()`, ver esa
  // migración) — nunca por código de aplicación. Declarada acá sólo para que
  // un futuro `migration:generate` no la vea como drift a borrar, mismo
  // motivo que `quoteJti` arriba.
  @Column({
    name: 'delivery_code',
    type: 'varchar',
    length: 4,
    default: () => 'gen_delivery_code()',
  })
  deliveryCode: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
