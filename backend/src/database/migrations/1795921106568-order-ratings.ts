import { MigrationInterface, QueryRunner } from "typeorm";

export class OrderRatings1795921106568 implements MigrationInterface {
    name = 'OrderRatings1795921106568'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "order_ratings" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "order_id" uuid NOT NULL, "user_id" uuid NOT NULL, "stars" smallint NOT NULL, "comment" character varying, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "REL_ac2ea4d30e34d7bb72afd11cea" UNIQUE ("order_id"), CONSTRAINT "CHK_order_ratings_stars_range" CHECK ("stars" between 1 and 5), CONSTRAINT "PK_6d707a3d524f0038d682da8d9ee" PRIMARY KEY ("id"))`);
        await queryRunner.query(`ALTER TABLE "order_ratings" ADD CONSTRAINT "FK_ac2ea4d30e34d7bb72afd11cea2" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "order_ratings" DROP CONSTRAINT "FK_ac2ea4d30e34d7bb72afd11cea2"`);
        await queryRunner.query(`DROP TABLE "order_ratings"`);
    }

}
