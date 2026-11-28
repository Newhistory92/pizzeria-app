import { MigrationInterface, QueryRunner } from "typeorm";

export class OrdersAndPayments1795898676789 implements MigrationInterface {
    name = 'OrdersAndPayments1795898676789'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TYPE "public"."order_status" AS ENUM('pending_payment', 'pending_acceptance', 'accepted', 'ready', 'on_the_way', 'delivered', 'rejected', 'cancelled', 'expired')`);
        await queryRunner.query(`CREATE TYPE "public"."payment_method" AS ENUM('mercadopago', 'cash')`);
        await queryRunner.query(`CREATE TABLE "orders" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "user_id" uuid NOT NULL, "address_id" uuid NOT NULL, "address_formatted_snapshot" character varying NOT NULL, "address_reference_snapshot" character varying, "address_lat" double precision NOT NULL, "address_lng" double precision NOT NULL, "delivery_zone_id" uuid NOT NULL, "eta_min_minutes" smallint NOT NULL, "eta_max_minutes" smallint NOT NULL, "status" "public"."order_status" NOT NULL DEFAULT 'pending_acceptance', "subtotal_cents" integer NOT NULL, "delivery_fee_cents" integer NOT NULL, "discount_total_cents" integer NOT NULL, "total_cents" integer NOT NULL, "payment_method" "public"."payment_method" NOT NULL, "idempotency_key" character varying NOT NULL, "rider_id" uuid, "expires_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_orders_idempotency_key" UNIQUE ("idempotency_key"), CONSTRAINT "PK_710e2d4957aa5878dfe94e4ac2f" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TYPE "public"."payment_status" AS ENUM('pending', 'approved', 'rejected', 'refunded')`);
        await queryRunner.query(`CREATE TABLE "payments" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "order_id" uuid NOT NULL, "provider" "public"."payment_method" NOT NULL, "mp_payment_id" character varying, "status" "public"."payment_status" NOT NULL DEFAULT 'pending', "amount_cents" integer NOT NULL, "cash_change_for_cents" integer, "idempotency_key" character varying NOT NULL, CONSTRAINT "PK_197ab7af18c93fbb0c9b28b4a59" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "refunds" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "payment_id" uuid NOT NULL, "mp_refund_id" character varying, "amount_cents" integer NOT NULL, "reason" character varying NOT NULL, "status" "public"."payment_status" NOT NULL DEFAULT 'pending', "idempotency_key" character varying NOT NULL, "created_by" uuid NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_refunds_idempotency_key" UNIQUE ("idempotency_key"), CONSTRAINT "PK_5106efb01eeda7e49a78b869738" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "payment_events" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "payment_id" uuid NOT NULL, "external_event_id" character varying NOT NULL, "payload" jsonb NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_payment_events_external_event_id" UNIQUE ("external_event_id"), CONSTRAINT "PK_9f1d16fc78b33e676940a32e8b5" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "order_status_history" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "order_id" uuid NOT NULL, "status" "public"."order_status" NOT NULL, "changed_by_user_id" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_e6c66d853f155531985fc4f6ec8" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "order_items" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "order_id" uuid NOT NULL, "size_name_snapshot" character varying NOT NULL, "crust_name_snapshot" character varying NOT NULL, "unit_price_snapshot_cents" integer NOT NULL, "quantity" integer NOT NULL, CONSTRAINT "PK_005269d8574e6fac0493715c308" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TYPE "public"."order_item_half_position" AS ENUM('full', 'left', 'right')`);
        await queryRunner.query(`CREATE TABLE "order_item_halves" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "order_item_id" uuid NOT NULL, "half" "public"."order_item_half_position" NOT NULL, "product_name_snapshot" character varying NOT NULL, "price_snapshot_cents" integer NOT NULL, CONSTRAINT "PK_b4ac87b613d7ea9e87f524a4fec" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TYPE "public"."order_item_modifier_kind" AS ENUM('add', 'remove')`);
        await queryRunner.query(`CREATE TABLE "order_item_modifiers" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "order_item_half_id" uuid NOT NULL, "kind" "public"."order_item_modifier_kind" NOT NULL, "ingredient_id_snapshot" uuid, "option_id_snapshot" uuid, "name_snapshot" character varying NOT NULL, "price_snapshot_cents" integer NOT NULL, CONSTRAINT "PK_e87d8ed07e34e0bd3cdc8f64ec8" PRIMARY KEY ("id"))`);
        await queryRunner.query(`ALTER TABLE "orders" ADD CONSTRAINT "FK_a922b820eeef29ac1c6800e826a" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "orders" ADD CONSTRAINT "FK_d39c53244703b8534307adcd073" FOREIGN KEY ("address_id") REFERENCES "addresses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "orders" ADD CONSTRAINT "FK_cd57b908ee36ea2d8601f660d8f" FOREIGN KEY ("delivery_zone_id") REFERENCES "delivery_zones"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "orders" ADD CONSTRAINT "FK_a261413fe1e85c38c6c5cb9bede" FOREIGN KEY ("rider_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "payments" ADD CONSTRAINT "FK_b2f7b823a21562eeca20e72b006" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "refunds" ADD CONSTRAINT "FK_7f48aa5d56c42aeb495db016683" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "refunds" ADD CONSTRAINT "FK_dcf8f786aaeb2746c93a332b635" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "payment_events" ADD CONSTRAINT "FK_829c2f9024093a7f56a239acd97" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "order_status_history" ADD CONSTRAINT "FK_1ca7d5228cf9dc589b60243933c" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "order_status_history" ADD CONSTRAINT "FK_965678b54f0a0361ca72c541b20" FOREIGN KEY ("changed_by_user_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "order_items" ADD CONSTRAINT "FK_145532db85752b29c57d2b7b1f1" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "order_item_halves" ADD CONSTRAINT "FK_91a2beb9898bbdad12c2da80a87" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "order_item_modifiers" ADD CONSTRAINT "FK_85b2b0c007fa393877be2b63dd0" FOREIGN KEY ("order_item_half_id") REFERENCES "order_item_halves"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "order_item_modifiers" DROP CONSTRAINT "FK_85b2b0c007fa393877be2b63dd0"`);
        await queryRunner.query(`ALTER TABLE "order_item_halves" DROP CONSTRAINT "FK_91a2beb9898bbdad12c2da80a87"`);
        await queryRunner.query(`ALTER TABLE "order_items" DROP CONSTRAINT "FK_145532db85752b29c57d2b7b1f1"`);
        await queryRunner.query(`ALTER TABLE "order_status_history" DROP CONSTRAINT "FK_965678b54f0a0361ca72c541b20"`);
        await queryRunner.query(`ALTER TABLE "order_status_history" DROP CONSTRAINT "FK_1ca7d5228cf9dc589b60243933c"`);
        await queryRunner.query(`ALTER TABLE "payment_events" DROP CONSTRAINT "FK_829c2f9024093a7f56a239acd97"`);
        await queryRunner.query(`ALTER TABLE "refunds" DROP CONSTRAINT "FK_dcf8f786aaeb2746c93a332b635"`);
        await queryRunner.query(`ALTER TABLE "refunds" DROP CONSTRAINT "FK_7f48aa5d56c42aeb495db016683"`);
        await queryRunner.query(`ALTER TABLE "payments" DROP CONSTRAINT "FK_b2f7b823a21562eeca20e72b006"`);
        await queryRunner.query(`ALTER TABLE "orders" DROP CONSTRAINT "FK_a261413fe1e85c38c6c5cb9bede"`);
        await queryRunner.query(`ALTER TABLE "orders" DROP CONSTRAINT "FK_cd57b908ee36ea2d8601f660d8f"`);
        await queryRunner.query(`ALTER TABLE "orders" DROP CONSTRAINT "FK_d39c53244703b8534307adcd073"`);
        await queryRunner.query(`ALTER TABLE "orders" DROP CONSTRAINT "FK_a922b820eeef29ac1c6800e826a"`);
        await queryRunner.query(`DROP TABLE "order_item_modifiers"`);
        await queryRunner.query(`DROP TYPE "public"."order_item_modifier_kind"`);
        await queryRunner.query(`DROP TABLE "order_item_halves"`);
        await queryRunner.query(`DROP TYPE "public"."order_item_half_position"`);
        await queryRunner.query(`DROP TABLE "order_items"`);
        await queryRunner.query(`DROP TABLE "order_status_history"`);
        await queryRunner.query(`DROP TABLE "payment_events"`);
        await queryRunner.query(`DROP TABLE "refunds"`);
        await queryRunner.query(`DROP TABLE "payments"`);
        await queryRunner.query(`DROP TYPE "public"."payment_status"`);
        await queryRunner.query(`DROP TABLE "orders"`);
        await queryRunner.query(`DROP TYPE "public"."payment_method"`);
        await queryRunner.query(`DROP TYPE "public"."order_status"`);
    }

}
