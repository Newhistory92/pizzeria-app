import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { AppModule } from '../src/app.module';
import { dataSource } from '../src/database/data-source';
import { loadEnv } from '../src/config/env';
import { UserRole } from '../src/modules/auth/entities/user.entity';
import { OrderStatus, PaymentMethod } from '../src/modules/orders/entities/order.entity';

/**
 * Cuadrado propio de este archivo (ver el mismo comentario en
 * `orders-delivery.e2e-spec.ts`/`zones-admin.e2e-spec.ts`): no se
 * superpone con el de ningún otro spec.
 */
const SQUARE_RIDERS =
  'POLYGON((-68.700 -31.700, -68.700 -31.690, -68.690 -31.690, -68.690 -31.700, -68.700 -31.700))';
const TEST_POINT = { lat: -31.695, lng: -68.695 };

/**
 * ABM y listado de repartidores (Task 2 del plan de fundaciones del
 * dashboard): hasta esta tarea no había una sola línea de código que
 * insertara en `riders`, así que `POST /admin/orders/:id/assign-rider`
 * (que ya valida contra esa tabla desde Task 7) fallaba siempre. El último
 * test de este archivo ("después del alta, asignar...") es la prueba de
 * punta a punta de que esta tarea cierra ese agujero de verdad, no sólo en
 * el papel.
 */
describe('ABM y listado de repartidores (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;

  let adminToken: string;
  let staffToken: string;

  let zoneId: string;
  let addressId: string;
  let customerId: string;

  const createdUserIds: string[] = [];
  const createdRiderUserIds: string[] = [];
  const createdOrderIds: string[] = [];
  const createdAddressIds: string[] = [];
  const whitelistedEmails: string[] = [
    'admin-riders@pizzeria.com',
    'mostrador-riders@pizzeria.com',
  ];

  const auth = (token: string): Record<string, string> => ({
    Authorization: `Bearer ${token}`,
  });

  const signToken = (userId: string, role: UserRole, email: string): string =>
    jwt.sign({ sub: userId, email, role }, env.JWT_SECRET, {
      expiresIn: '1h',
    });

  const seedStaffEmail = async (
    email: string,
    role: 'admin' | 'staff',
  ): Promise<void> => {
    await dataSource.query(
      `insert into staff_allowed_emails (email, role, active)
       values ($1, $2, true)
       on conflict (email) do update set role = excluded.role, active = true`,
      [email, role],
    );
  };

  /**
   * Usuario con una fila activa en `staff_allowed_emails` para el rol
   * dado — mismo contrato que `RidersService.create` exige para dar de
   * alta. El `role` del `User` en sí se setea igual que el de la lista
   * blanca, como haría `AuthService.loginWithGoogle` en el mundo real.
   */
  const seedUserWithWhitelist = async (opts: {
    email: string;
    role: 'rider';
    name?: string;
  }): Promise<{ id: string; email: string; name: string }> => {
    const name = opts.name ?? 'Repartidor';
    const [user] = await dataSource.query(
      `insert into users (role, email, google_id, name)
       values ($1, $2, $3, $4)
       returning id`,
      [opts.role, opts.email, `g-riders-${opts.email}`, name],
    );
    createdUserIds.push(user.id);
    whitelistedEmails.push(opts.email);
    await dataSource.query(
      `insert into staff_allowed_emails (email, role, active)
       values ($1, $2, true)
       on conflict (email) do update set role = excluded.role, active = true`,
      [opts.email, opts.role],
    );
    return { id: user.id, email: opts.email, name };
  };

  /** Usuario `customer` común, sin ninguna fila en `staff_allowed_emails`. */
  const seedCustomer = async (): Promise<{ id: string }> => {
    const email = `cliente-riders-${Date.now()}-${Math.random()}@gmail.com`;
    const [user] = await dataSource.query(
      `insert into users (role, email, google_id, name)
       values ($1, $2, $3, 'Cliente')
       returning id`,
      [UserRole.CUSTOMER, email, `g-riders-customer-${email}`],
    );
    createdUserIds.push(user.id);
    return { id: user.id };
  };

  /** Inserta directo en `riders`, sin pasar por `RidersService.create` — para sembrar el estado previo que un test necesita. */
  const seedRider = async (
    userId: string,
    opts?: { vehicleType?: string; available?: boolean },
  ): Promise<void> => {
    createdRiderUserIds.push(userId);
    await dataSource.query(
      `insert into riders (user_id, vehicle_type, available)
       values ($1, $2, $3)
       on conflict (user_id) do update
         set vehicle_type = excluded.vehicle_type, available = excluded.available`,
      [userId, opts?.vehicleType ?? 'moto', opts?.available ?? true],
    );
  };

  /**
   * Pedido mínimo en estado dado — sólo lo que `assignRider` necesita
   * (`orders`), sin ítems/pagos/historial: esos no participan de esa
   * validación, a diferencia de `orders-delivery.e2e-spec.ts`, que sí los
   * siembra porque ejercita cobro en efectivo y el resto del ciclo de vida.
   */
  const seedOrder = async (opts: { status: OrderStatus }): Promise<string> => {
    const idempotencyKey = `riders-k-${Date.now()}-${Math.random()}`;
    const [order] = await dataSource.query(
      `insert into orders (
         user_id, address_id, address_formatted_snapshot, address_reference_snapshot,
         address_lat, address_lng, delivery_zone_id, eta_min_minutes, eta_max_minutes,
         status, subtotal_cents, delivery_fee_cents, discount_total_cents, total_cents,
         payment_method, idempotency_key, expires_at
       ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
       returning id`,
      [
        customerId,
        addressId,
        'Av. Riders 1',
        null,
        TEST_POINT.lat,
        TEST_POINT.lng,
        zoneId,
        30,
        45,
        opts.status,
        720000,
        150000,
        0,
        870000,
        PaymentMethod.CASH,
        idempotencyKey,
        null,
      ],
    );
    createdOrderIds.push(order.id);
    return order.id;
  };

  beforeAll(async () => {
    env = loadEnv();

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    server = app.getHttpServer();

    await dataSource.initialize();

    await seedStaffEmail('admin-riders@pizzeria.com', 'admin');
    await seedStaffEmail('mostrador-riders@pizzeria.com', 'staff');
    adminToken = signToken('test-admin', UserRole.ADMIN, 'admin-riders@pizzeria.com');
    staffToken = signToken('test-staff', UserRole.STAFF, 'mostrador-riders@pizzeria.com');

    const [zone] = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values
        ('Centro riders', ST_SetSRID(ST_GeomFromText($1), 4326), 150000, 30, 45, true)
       returning id`,
      [SQUARE_RIDERS],
    );
    zoneId = zone.id;

    const customer = await seedCustomer();
    customerId = customer.id;

    const [address] = await dataSource.query(
      `insert into addresses (user_id, label, lat, lng, formatted_address, reference_note, delivery_zone_id)
       values ($1, 'Casa', $2, $3, $4, null, $5)
       returning id`,
      [customerId, TEST_POINT.lat, TEST_POINT.lng, 'Av. Riders 1', zoneId],
    );
    addressId = address.id;
    createdAddressIds.push(addressId);
  });

  afterEach(async () => {
    if (createdOrderIds.length > 0) {
      await dataSource.query(`delete from deliveries where order_id = any($1)`, [
        createdOrderIds,
      ]);
      await dataSource.query(`delete from orders where id = any($1)`, [
        createdOrderIds,
      ]);
      createdOrderIds.length = 0;
    }
    if (createdRiderUserIds.length > 0) {
      await dataSource.query(`delete from riders where user_id = any($1)`, [
        createdRiderUserIds,
      ]);
      createdRiderUserIds.length = 0;
    }
  });

  afterAll(async () => {
    await dataSource.query(`delete from addresses where id = any($1)`, [
      createdAddressIds,
    ]);
    await dataSource.query(`delete from delivery_zones where id = $1`, [zoneId]);
    await dataSource.query(`delete from users where id = any($1)`, [
      createdUserIds,
    ]);
    await dataSource.query(
      `delete from staff_allowed_emails where email = any($1)`,
      [whitelistedEmails],
    );
    await dataSource.destroy();
    await app.close();
  });

  it('da de alta como repartidor a un usuario habilitado', async () => {
    const user = await seedUserWithWhitelist({ email: 'moto1@pizzeria.com', role: 'rider' });
    createdRiderUserIds.push(user.id);
    const res = await request(server)
      .post('/admin/riders')
      .set(auth(adminToken))
      .send({ userId: user.id, vehicleType: 'moto' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ userId: user.id, vehicleType: 'moto', available: true });
  });

  it('rechaza dar de alta a alguien que no está en la lista blanca como rider', async () => {
    const user = await seedCustomer();
    await request(server)
      .post('/admin/riders')
      .set(auth(adminToken))
      .send({ userId: user.id, vehicleType: 'moto' })
      .expect(400);
  });

  it('el listado trae el nombre, para poder elegirlo', async () => {
    const user = await seedUserWithWhitelist({
      email: 'moto2@pizzeria.com',
      role: 'rider',
      name: 'Juan',
    });
    await seedRider(user.id);
    const res = await request(server)
      .get('/admin/riders')
      .set(auth(staffToken));
    expect(res.status).toBe(200);
    const found = (res.body as Array<{ name: string; email: string }>).find(
      (r) => r.email === 'moto2@pizzeria.com',
    );
    expect(found).toMatchObject({ name: 'Juan', email: 'moto2@pizzeria.com' });
  });

  it('staff puede listar pero no dar de alta', async () => {
    await request(server).get('/admin/riders').set(auth(staffToken)).expect(200);
    await request(server)
      .post('/admin/riders')
      .set(auth(staffToken))
      .send({ userId: 'x', vehicleType: 'moto' })
      .expect(403);
  });

  // Review Focus 4
  it('asignar un repartidor no disponible falla con 409, no con 500', async () => {
    const user = await seedUserWithWhitelist({ email: 'moto3@pizzeria.com', role: 'rider' });
    await seedRider(user.id, { available: false });
    const order = await seedOrder({ status: OrderStatus.READY });
    const res = await request(server)
      .post(`/admin/orders/${order}/assign-rider`)
      .set(auth(staffToken))
      .send({ riderUserId: user.id });
    expect(res.status).toBe(409);
  });

  it('después del alta, asignar ese repartidor funciona de punta a punta', async () => {
    const user = await seedUserWithWhitelist({ email: 'moto4@pizzeria.com', role: 'rider' });
    createdRiderUserIds.push(user.id);
    await request(server)
      .post('/admin/riders')
      .set(auth(adminToken))
      .send({ userId: user.id, vehicleType: 'moto' })
      .expect(201);
    const order = await seedOrder({ status: OrderStatus.READY });
    await request(server)
      .post(`/admin/orders/${order}/assign-rider`)
      .set(auth(staffToken))
      .send({ riderUserId: user.id })
      .expect(200);
  });

  // Revisión final (Important, finding 4)
  it('un repartidor dado de baja de la lista blanca ya no aparece en el listado', async () => {
    const user = await seedUserWithWhitelist({ email: 'moto5@pizzeria.com', role: 'rider' });
    await seedRider(user.id);
    await dataSource.query(
      `update staff_allowed_emails set active = false where email = $1`,
      [user.email],
    );

    const res = await request(server).get('/admin/riders').set(auth(staffToken));
    expect(res.status).toBe(200);
    const found = (res.body as Array<{ email: string }>).find(
      (r) => r.email === user.email,
    );
    expect(found).toBeUndefined();
  });

  it('asignar un repartidor dado de baja de la lista blanca falla con 409, no queda asignado', async () => {
    const user = await seedUserWithWhitelist({ email: 'moto6@pizzeria.com', role: 'rider' });
    await seedRider(user.id);
    await dataSource.query(
      `update staff_allowed_emails set active = false where email = $1`,
      [user.email],
    );
    const order = await seedOrder({ status: OrderStatus.READY });

    const res = await request(server)
      .post(`/admin/orders/${order}/assign-rider`)
      .set(auth(staffToken))
      .send({ riderUserId: user.id });
    expect(res.status).toBe(409);

    const [orderRow] = await dataSource.query(
      `select rider_id from orders where id = $1`,
      [order],
    );
    expect(orderRow.rider_id).toBeNull();
  });
});
