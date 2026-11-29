import { MigrationInterface, QueryRunner } from "typeorm";

export class MarketingStockFinance1795920509321 implements MigrationInterface {
    name = 'MarketingStockFinance1795920509321'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TYPE "public"."promotion_discount_type" AS ENUM('percent', 'fixed')`);
        await queryRunner.query(`CREATE TABLE "promotions" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "name" character varying NOT NULL, "discount_type" "public"."promotion_discount_type" NOT NULL, "discount_percent" smallint, "discount_amount_cents" integer, "days_of_week" smallint array NOT NULL, "start_time" TIME NOT NULL, "end_time" TIME NOT NULL, "active" boolean NOT NULL DEFAULT true, CONSTRAINT "PK_380cecbbe3ac11f0e5a7c452c34" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "loyalty_stamp_events" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "user_id" uuid NOT NULL, "delta" smallint NOT NULL, "order_id" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_0dc5514d6ef3a7028c673e506db" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "loyalty_rewards" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "name" character varying NOT NULL, "stamps_required" smallint NOT NULL, "description" character varying NOT NULL, "active" boolean NOT NULL DEFAULT true, CONSTRAINT "PK_a0a01f0a250a96d6249e0af9ce3" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "loyalty_redemptions" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "user_id" uuid NOT NULL, "reward_id" uuid NOT NULL, "order_id" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_6f31b853f967275feb257789cb5" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TYPE "public"."coupon_discount_type" AS ENUM('percent', 'fixed')`);
        await queryRunner.query(`CREATE TABLE "coupons" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "code" character varying NOT NULL, "discount_type" "public"."coupon_discount_type" NOT NULL, "discount_percent" smallint, "discount_amount_cents" integer, "max_discount_amount_cents" integer, "min_order_amount_cents" integer NOT NULL DEFAULT '0', "usage_limit_per_user" integer, "usage_limit_total" integer, "valid_from" TIMESTAMP WITH TIME ZONE, "valid_to" TIMESTAMP WITH TIME ZONE, "active" boolean NOT NULL DEFAULT true, CONSTRAINT "UQ_coupons_code" UNIQUE ("code"), CONSTRAINT "PK_d7ea8864a0150183770f3e9a8cb" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "coupon_redemptions" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "coupon_id" uuid NOT NULL, "user_id" uuid NOT NULL, "order_id" uuid NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_5086813ea980d21dbeb190ed0a7" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TYPE "public"."stock_movement_type" AS ENUM('purchase', 'waste', 'adjustment', 'consumption')`);
        await queryRunner.query(`CREATE TABLE "stock_movements" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "ingredient_id" uuid NOT NULL, "type" "public"."stock_movement_type" NOT NULL, "quantity" numeric(10,3) NOT NULL, "order_id" uuid, "reason" character varying, "created_by" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_57a26b190618550d8e65fb860e7" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "expenses" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "category" character varying NOT NULL, "amount_cents" integer NOT NULL, "description" character varying NOT NULL, "date" date NOT NULL, CONSTRAINT "PK_94c3ceb17e3140abc9282c20610" PRIMARY KEY ("id"))`);
        await queryRunner.query(`ALTER TABLE "loyalty_stamp_events" ADD CONSTRAINT "FK_ecc47d41a3ed7cf11bc8efcff1c" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "loyalty_stamp_events" ADD CONSTRAINT "FK_a070a8c5198d060a60150d4a752" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "loyalty_redemptions" ADD CONSTRAINT "FK_e223a4449ae69f109776d49a60d" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "loyalty_redemptions" ADD CONSTRAINT "FK_09d6bed25a55b92b2de4c913f8d" FOREIGN KEY ("reward_id") REFERENCES "loyalty_rewards"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "loyalty_redemptions" ADD CONSTRAINT "FK_916f861e7379e160d7fd2f03cf8" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "coupon_redemptions" ADD CONSTRAINT "FK_9df1b9bc48e3eea5da3762f8e56" FOREIGN KEY ("coupon_id") REFERENCES "coupons"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "coupon_redemptions" ADD CONSTRAINT "FK_986f8dd830915cf2835f89709df" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "coupon_redemptions" ADD CONSTRAINT "FK_adb70aa4959d5b2676fa4fde836" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "stock_movements" ADD CONSTRAINT "FK_990da5f8a5976f2d02cf60fbdcb" FOREIGN KEY ("ingredient_id") REFERENCES "ingredients"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "stock_movements" ADD CONSTRAINT "FK_8311bb94d8e30b9995383801e3d" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "stock_movements" ADD CONSTRAINT "FK_0d3747894dc26f5f5c34f640d23" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "stock_movements" DROP CONSTRAINT "FK_0d3747894dc26f5f5c34f640d23"`);
        await queryRunner.query(`ALTER TABLE "stock_movements" DROP CONSTRAINT "FK_8311bb94d8e30b9995383801e3d"`);
        await queryRunner.query(`ALTER TABLE "stock_movements" DROP CONSTRAINT "FK_990da5f8a5976f2d02cf60fbdcb"`);
        await queryRunner.query(`ALTER TABLE "coupon_redemptions" DROP CONSTRAINT "FK_adb70aa4959d5b2676fa4fde836"`);
        await queryRunner.query(`ALTER TABLE "coupon_redemptions" DROP CONSTRAINT "FK_986f8dd830915cf2835f89709df"`);
        await queryRunner.query(`ALTER TABLE "coupon_redemptions" DROP CONSTRAINT "FK_9df1b9bc48e3eea5da3762f8e56"`);
        await queryRunner.query(`ALTER TABLE "loyalty_redemptions" DROP CONSTRAINT "FK_916f861e7379e160d7fd2f03cf8"`);
        await queryRunner.query(`ALTER TABLE "loyalty_redemptions" DROP CONSTRAINT "FK_09d6bed25a55b92b2de4c913f8d"`);
        await queryRunner.query(`ALTER TABLE "loyalty_redemptions" DROP CONSTRAINT "FK_e223a4449ae69f109776d49a60d"`);
        await queryRunner.query(`ALTER TABLE "loyalty_stamp_events" DROP CONSTRAINT "FK_a070a8c5198d060a60150d4a752"`);
        await queryRunner.query(`ALTER TABLE "loyalty_stamp_events" DROP CONSTRAINT "FK_ecc47d41a3ed7cf11bc8efcff1c"`);
        await queryRunner.query(`DROP TABLE "expenses"`);
        await queryRunner.query(`DROP TABLE "stock_movements"`);
        await queryRunner.query(`DROP TYPE "public"."stock_movement_type"`);
        await queryRunner.query(`DROP TABLE "coupon_redemptions"`);
        await queryRunner.query(`DROP TABLE "coupons"`);
        await queryRunner.query(`DROP TYPE "public"."coupon_discount_type"`);
        await queryRunner.query(`DROP TABLE "loyalty_redemptions"`);
        await queryRunner.query(`DROP TABLE "loyalty_rewards"`);
        await queryRunner.query(`DROP TABLE "loyalty_stamp_events"`);
        await queryRunner.query(`DROP TABLE "promotions"`);
        await queryRunner.query(`DROP TYPE "public"."promotion_discount_type"`);
    }

}
