import { MigrationInterface, QueryRunner } from "typeorm";

export class Catalog1795795851637 implements MigrationInterface {
    name = 'Catalog1795795851637'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "sizes" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "name" character varying NOT NULL, "sort_order" integer NOT NULL DEFAULT '0', CONSTRAINT "PK_09ffc681886e25eb5ce3b319fab" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "categories" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "name" character varying NOT NULL, "sort_order" integer NOT NULL DEFAULT '0', "active" boolean NOT NULL DEFAULT true, CONSTRAINT "PK_24dbc6126a28ff948da33e97d3b" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "products" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "category_id" uuid NOT NULL, "name" character varying NOT NULL, "description" text, "image_url" character varying, "image_thumb_url" character varying, "allows_halves" boolean NOT NULL DEFAULT false, "active" boolean NOT NULL DEFAULT true, "deleted_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_0806c755e0aca124e67c0cf6d7d" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "product_sizes" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "product_id" uuid NOT NULL, "size_id" uuid NOT NULL, "base_price_cents" integer NOT NULL, "active" boolean NOT NULL DEFAULT true, CONSTRAINT "UQ_product_sizes_product_size" UNIQUE ("product_id", "size_id"), CONSTRAINT "PK_19c3d021f81c5b1ff367bad6164" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "ingredients" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "name" character varying NOT NULL, "unit" character varying NOT NULL, "stock_quantity" numeric(10,3) NOT NULL DEFAULT '0', "min_stock" numeric(10,3) NOT NULL DEFAULT '0', "cost_per_unit_cents" integer NOT NULL, CONSTRAINT "PK_9240185c8a5507251c9f15e0649" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "product_ingredients" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "product_id" uuid NOT NULL, "size_id" uuid, "ingredient_id" uuid NOT NULL, "quantity" numeric(10,3) NOT NULL, "removable" boolean NOT NULL DEFAULT false, CONSTRAINT "UQ_product_ingredients_product_size_ingredient" UNIQUE ("product_id", "size_id", "ingredient_id"), CONSTRAINT "PK_82b8cf241e3716a8d4682e79190" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "modifier_groups" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "product_id" uuid, "name" character varying NOT NULL, "min_select" smallint NOT NULL, "max_select" smallint NOT NULL, CONSTRAINT "PK_b3cea1c985339de5ea73d77101d" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "modifier_options" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "modifier_group_id" uuid NOT NULL, "name" character varying NOT NULL, CONSTRAINT "PK_55e07bad7529e62c4d0f2b5fdc8" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "option_rules" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "modifier_option_id" uuid NOT NULL, "conflicts_with_option_id" uuid, "requires_option_id" uuid, CONSTRAINT "PK_229f8097cbe4eeedb0e73a6be0a" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "modifier_option_prices" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "modifier_option_id" uuid NOT NULL, "size_id" uuid NOT NULL, "price_cents" integer NOT NULL, CONSTRAINT "UQ_modifier_option_prices_option_size" UNIQUE ("modifier_option_id", "size_id"), CONSTRAINT "PK_d5d498999e68cf56c99e50c7085" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "crusts" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "name" character varying NOT NULL, CONSTRAINT "PK_17150c34384fce1894018e6184b" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "crust_prices" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "crust_id" uuid NOT NULL, "size_id" uuid NOT NULL, "extra_price_cents" integer NOT NULL, CONSTRAINT "UQ_crust_prices_crust_size" UNIQUE ("crust_id", "size_id"), CONSTRAINT "PK_46dbc64c8b38a3643fa5ec354ef" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "combos" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "name" character varying NOT NULL, "price_cents" integer NOT NULL, "active" boolean NOT NULL DEFAULT true, CONSTRAINT "PK_5b4bab633aee439e2bade42cc3c" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "combo_items" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "combo_id" uuid NOT NULL, "product_id" uuid NOT NULL, "size_id" uuid NOT NULL, "quantity" smallint NOT NULL DEFAULT '1', CONSTRAINT "UQ_combo_items_combo_product_size" UNIQUE ("combo_id", "product_id", "size_id"), CONSTRAINT "PK_f633e0564e3422d489c5cebe2e6" PRIMARY KEY ("id"))`);
        await queryRunner.query(`ALTER TABLE "products" ADD CONSTRAINT "FK_9a5f6868c96e0069e699f33e124" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "product_sizes" ADD CONSTRAINT "FK_b6d94a689dd115cdf01589b9615" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "product_sizes" ADD CONSTRAINT "FK_b77c486737027396bcfdc0897bf" FOREIGN KEY ("size_id") REFERENCES "sizes"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "product_ingredients" ADD CONSTRAINT "FK_04c6e59f037eb2a72ca672d44f5" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "product_ingredients" ADD CONSTRAINT "FK_dd2cac9b774278405ad463bdc9e" FOREIGN KEY ("size_id") REFERENCES "sizes"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "product_ingredients" ADD CONSTRAINT "FK_2da52a63061f2c51bb4dacb4ef5" FOREIGN KEY ("ingredient_id") REFERENCES "ingredients"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "modifier_groups" ADD CONSTRAINT "FK_32eadb1f83c1d3e3a2bfd82ddd7" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "modifier_options" ADD CONSTRAINT "FK_a69da30d003de944324f80e2a78" FOREIGN KEY ("modifier_group_id") REFERENCES "modifier_groups"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "option_rules" ADD CONSTRAINT "FK_6b8f988052b5c896a80cead73c6" FOREIGN KEY ("modifier_option_id") REFERENCES "modifier_options"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "option_rules" ADD CONSTRAINT "FK_51d149394a8e654a074c0fd08aa" FOREIGN KEY ("conflicts_with_option_id") REFERENCES "modifier_options"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "option_rules" ADD CONSTRAINT "FK_2d541cdcb67825b28460b791f07" FOREIGN KEY ("requires_option_id") REFERENCES "modifier_options"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "modifier_option_prices" ADD CONSTRAINT "FK_8f41d3446e75c641255f15c433d" FOREIGN KEY ("modifier_option_id") REFERENCES "modifier_options"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "modifier_option_prices" ADD CONSTRAINT "FK_75d6d46c399b6faae7505d32b43" FOREIGN KEY ("size_id") REFERENCES "sizes"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "crust_prices" ADD CONSTRAINT "FK_ef5f7b936be9d7b3ccb49ec1b1f" FOREIGN KEY ("crust_id") REFERENCES "crusts"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "crust_prices" ADD CONSTRAINT "FK_ebfc04ddd9e87029bc824148d87" FOREIGN KEY ("size_id") REFERENCES "sizes"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "combo_items" ADD CONSTRAINT "FK_06e1d3d98150e65c8091cd4359b" FOREIGN KEY ("combo_id") REFERENCES "combos"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "combo_items" ADD CONSTRAINT "FK_4256f97167da7da758920d62870" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "combo_items" ADD CONSTRAINT "FK_e67e472de34933c43fd8202e5ed" FOREIGN KEY ("size_id") REFERENCES "sizes"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "combo_items" DROP CONSTRAINT "FK_e67e472de34933c43fd8202e5ed"`);
        await queryRunner.query(`ALTER TABLE "combo_items" DROP CONSTRAINT "FK_4256f97167da7da758920d62870"`);
        await queryRunner.query(`ALTER TABLE "combo_items" DROP CONSTRAINT "FK_06e1d3d98150e65c8091cd4359b"`);
        await queryRunner.query(`ALTER TABLE "crust_prices" DROP CONSTRAINT "FK_ebfc04ddd9e87029bc824148d87"`);
        await queryRunner.query(`ALTER TABLE "crust_prices" DROP CONSTRAINT "FK_ef5f7b936be9d7b3ccb49ec1b1f"`);
        await queryRunner.query(`ALTER TABLE "modifier_option_prices" DROP CONSTRAINT "FK_75d6d46c399b6faae7505d32b43"`);
        await queryRunner.query(`ALTER TABLE "modifier_option_prices" DROP CONSTRAINT "FK_8f41d3446e75c641255f15c433d"`);
        await queryRunner.query(`ALTER TABLE "option_rules" DROP CONSTRAINT "FK_2d541cdcb67825b28460b791f07"`);
        await queryRunner.query(`ALTER TABLE "option_rules" DROP CONSTRAINT "FK_51d149394a8e654a074c0fd08aa"`);
        await queryRunner.query(`ALTER TABLE "option_rules" DROP CONSTRAINT "FK_6b8f988052b5c896a80cead73c6"`);
        await queryRunner.query(`ALTER TABLE "modifier_options" DROP CONSTRAINT "FK_a69da30d003de944324f80e2a78"`);
        await queryRunner.query(`ALTER TABLE "modifier_groups" DROP CONSTRAINT "FK_32eadb1f83c1d3e3a2bfd82ddd7"`);
        await queryRunner.query(`ALTER TABLE "product_ingredients" DROP CONSTRAINT "FK_2da52a63061f2c51bb4dacb4ef5"`);
        await queryRunner.query(`ALTER TABLE "product_ingredients" DROP CONSTRAINT "FK_dd2cac9b774278405ad463bdc9e"`);
        await queryRunner.query(`ALTER TABLE "product_ingredients" DROP CONSTRAINT "FK_04c6e59f037eb2a72ca672d44f5"`);
        await queryRunner.query(`ALTER TABLE "product_sizes" DROP CONSTRAINT "FK_b77c486737027396bcfdc0897bf"`);
        await queryRunner.query(`ALTER TABLE "product_sizes" DROP CONSTRAINT "FK_b6d94a689dd115cdf01589b9615"`);
        await queryRunner.query(`ALTER TABLE "products" DROP CONSTRAINT "FK_9a5f6868c96e0069e699f33e124"`);
        await queryRunner.query(`DROP TABLE "combo_items"`);
        await queryRunner.query(`DROP TABLE "combos"`);
        await queryRunner.query(`DROP TABLE "crust_prices"`);
        await queryRunner.query(`DROP TABLE "crusts"`);
        await queryRunner.query(`DROP TABLE "modifier_option_prices"`);
        await queryRunner.query(`DROP TABLE "option_rules"`);
        await queryRunner.query(`DROP TABLE "modifier_options"`);
        await queryRunner.query(`DROP TABLE "modifier_groups"`);
        await queryRunner.query(`DROP TABLE "product_ingredients"`);
        await queryRunner.query(`DROP TABLE "ingredients"`);
        await queryRunner.query(`DROP TABLE "product_sizes"`);
        await queryRunner.query(`DROP TABLE "products"`);
        await queryRunner.query(`DROP TABLE "categories"`);
        await queryRunner.query(`DROP TABLE "sizes"`);
    }

}
