import 'dotenv/config';
import { dataSource } from '../src/database/data-source';
import { OrderStatus, PaymentMethod } from '../src/modules/orders/entities/order.entity';

/**
 * Cuadrado propio de este archivo (ver el mismo comentario, y la misma
 * razón, en `orders-tracking.e2e-spec.ts`): no se superpone con ninguno de
 * los usados por los demás specs ni por `dev-seed.ts`.
 *
 * No levanta la app: lo que se prueba es puramente lo que garantiza la base,
 * así que el pedido se inserta directo por SQL, sin `delivery_code`.
 */
const SQUARE_DELIVERY_CODE =
  'POLYGON((-68.460 -31.460, -68.460 -31.450, -68.450 -31.450, -68.450 -31.460, -68.460 -31.460))';

const ALFABETO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

describe('Código de entrega del pedido (e2e)', () => {
  let userId: string;
  let zoneId: string;
  let addressId: string;
  let pedidoId: string;

  beforeAll(async () => {
    await dataSource.initialize();

    const [user] = await dataSource.query(
      `insert into users (role, email, google_id, name)
       values ('customer', 'cliente-delivery-code@gmail.com', 'g-delivery-code-1', 'Test')
       returning id`,
    );
    userId = user.id;

    const [zone] = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values
        ('Centro delivery code', ST_SetSRID(ST_GeomFromText($1), 4326), 150000, 30, 45, true)
       returning id`,
      [SQUARE_DELIVERY_CODE],
    );
    zoneId = zone.id;

    const [address] = await dataSource.query(
      `insert into addresses (user_id, label, lat, lng, formatted_address, delivery_zone_id)
       values ($1, 'Casa', -31.455, -68.455, 'Av. Libertador 1234', $2)
       returning id`,
      [userId, zoneId],
    );
    addressId = address.id;

    const [order] = await dataSource.query(
      `insert into orders (
         user_id, address_id, address_formatted_snapshot, address_lat, address_lng,
         delivery_zone_id, eta_min_minutes, eta_max_minutes, status,
         subtotal_cents, delivery_fee_cents, discount_total_cents, total_cents,
         payment_method, idempotency_key
       ) values ($1, $2, 'Av. Libertador 1234', -31.455, -68.455, $3, 30, 45, $4,
         720000, 150000, 0, 870000, $5, 'delivery-code-k-1')
       returning id`,
      [userId, addressId, zoneId, OrderStatus.PENDING_ACCEPTANCE, PaymentMethod.CASH],
    );
    pedidoId = order.id;
  });

  afterAll(async () => {
    await dataSource.query(`delete from orders where id = $1`, [pedidoId]);
    await dataSource.query(`delete from addresses where id = $1`, [addressId]);
    await dataSource.query(`delete from delivery_zones where id = $1`, [zoneId]);
    await dataSource.query(`delete from users where id = $1`, [userId]);
    await dataSource.destroy();
  });

  it('un pedido insertado sin código nace con uno de 4 caracteres del alfabeto', async () => {
    const [row] = await dataSource.query(
      `select delivery_code from orders where id = $1`, [pedidoId],
    );
    expect(row.delivery_code).toHaveLength(4);
    expect(row.delivery_code.split('').every((c: string) => ALFABETO.includes(c))).toBe(true);
  });

  it('no genera caracteres que se confunden al deletrear', async () => {
    const rows = await dataSource.query(
      `select gen_delivery_code() as code from generate_series(1, 300)`,
    );
    const todos = rows.map((r: { code: string }) => r.code).join('');
    for (const prohibido of ['I', 'L', 'O', '0', '1']) {
      expect(todos).not.toContain(prohibido);
    }
  });

  it('la columna es obligatoria', async () => {
    const [col] = await dataSource.query(
      `select is_nullable from information_schema.columns
       where table_name = 'orders' and column_name = 'delivery_code'`,
    );
    expect(col.is_nullable).toBe('NO');
  });
});
