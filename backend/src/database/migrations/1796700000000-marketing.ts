import { MigrationInterface, QueryRunner } from "typeorm";

export class Marketing1796700000000 implements MigrationInterface {
    name = 'Marketing1796700000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TYPE "public"."promotion_discount_type" ADD VALUE IF NOT EXISTS 'free_delivery'`);
        await queryRunner.query(`ALTER TYPE "public"."coupon_discount_type" ADD VALUE IF NOT EXISTS 'free_delivery'`);

        await queryRunner.query(`CREATE TYPE "public"."discount_origin" AS ENUM('promotion', 'coupon', 'loyalty_reward', 'quote_honor')`);
        await queryRunner.query(`CREATE TABLE "order_discounts" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "order_id" uuid NOT NULL, "origin" "public"."discount_origin" NOT NULL, "source_id" uuid, "label_snapshot" character varying NOT NULL, "amount_cents" integer NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_f3c5e7dfd4a3b3f91c9e5a2b6a1" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_order_discounts_order" ON "order_discounts" ("order_id")`);
        await queryRunner.query(`ALTER TABLE "order_discounts" ADD CONSTRAINT "FK_e7b488cebe333f449398769b2cc" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);

        await queryRunner.query(`ALTER TABLE "coupon_redemptions" ADD "released_at" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "loyalty_redemptions" ADD "released_at" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "order_items" ADD "combo_name_snapshot" character varying`);

        await queryRunner.query(`ALTER TABLE "loyalty_rewards" ADD "product_id" uuid`);
        await queryRunner.query(`ALTER TABLE "loyalty_rewards" ADD "size_id" uuid`);
        await queryRunner.query(`ALTER TABLE "loyalty_rewards" ADD "crust_id" uuid`);
        await queryRunner.query(`ALTER TABLE "loyalty_rewards" ADD CONSTRAINT "FK_21369083ea43208bc561ddb32b2" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "loyalty_rewards" ADD CONSTRAINT "FK_457cea0dcd758f0f16b68868027" FOREIGN KEY ("size_id") REFERENCES "sizes"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "loyalty_rewards" ADD CONSTRAINT "FK_219aaef1cacfbdee5d481a51d7b" FOREIGN KEY ("crust_id") REFERENCES "crusts"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);

        // combo_items está vacío en todos los entornos (nada escribe combos todavía);
        // este delete es una guarda defensiva, no un backfill real.
        await queryRunner.query(`DELETE FROM "combo_items"`);
        await queryRunner.query(`ALTER TABLE "combo_items" DROP CONSTRAINT "UQ_combo_items_combo_product_size"`);
        await queryRunner.query(`ALTER TABLE "combo_items" ADD "crust_id" uuid NOT NULL`);
        await queryRunner.query(`ALTER TABLE "combo_items" ADD CONSTRAINT "FK_369cd8ebf193e252c62ecb60408" FOREIGN KEY ("crust_id") REFERENCES "crusts"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "combo_items" ADD CONSTRAINT "UQ_combo_items_combo_product_size_crust" UNIQUE ("combo_id", "product_id", "size_id", "crust_id")`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "combo_items" DROP CONSTRAINT "UQ_combo_items_combo_product_size_crust"`);
        await queryRunner.query(`ALTER TABLE "combo_items" DROP CONSTRAINT "FK_369cd8ebf193e252c62ecb60408"`);
        await queryRunner.query(`ALTER TABLE "combo_items" DROP COLUMN "crust_id"`);
        await queryRunner.query(`ALTER TABLE "combo_items" ADD CONSTRAINT "UQ_combo_items_combo_product_size" UNIQUE ("combo_id", "product_id", "size_id")`);

        await queryRunner.query(`ALTER TABLE "loyalty_rewards" DROP CONSTRAINT "FK_219aaef1cacfbdee5d481a51d7b"`);
        await queryRunner.query(`ALTER TABLE "loyalty_rewards" DROP CONSTRAINT "FK_457cea0dcd758f0f16b68868027"`);
        await queryRunner.query(`ALTER TABLE "loyalty_rewards" DROP CONSTRAINT "FK_21369083ea43208bc561ddb32b2"`);
        await queryRunner.query(`ALTER TABLE "loyalty_rewards" DROP COLUMN "crust_id"`);
        await queryRunner.query(`ALTER TABLE "loyalty_rewards" DROP COLUMN "size_id"`);
        await queryRunner.query(`ALTER TABLE "loyalty_rewards" DROP COLUMN "product_id"`);

        await queryRunner.query(`ALTER TABLE "order_items" DROP COLUMN "combo_name_snapshot"`);
        await queryRunner.query(`ALTER TABLE "loyalty_redemptions" DROP COLUMN "released_at"`);
        await queryRunner.query(`ALTER TABLE "coupon_redemptions" DROP COLUMN "released_at"`);

        await queryRunner.query(`ALTER TABLE "order_discounts" DROP CONSTRAINT "FK_e7b488cebe333f449398769b2cc"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_order_discounts_order"`);
        await queryRunner.query(`DROP TABLE "order_discounts"`);
        await queryRunner.query(`DROP TYPE "public"."discount_origin"`);

        // Postgres no permite quitar un valor de un enum: 'free_delivery' queda
        // en promotion_discount_type y coupon_discount_type incluso al revertir.
    }

}
