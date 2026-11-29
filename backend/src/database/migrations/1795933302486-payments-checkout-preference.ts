import { MigrationInterface, QueryRunner } from "typeorm";

export class PaymentsCheckoutPreference1795933302486 implements MigrationInterface {
    name = 'PaymentsCheckoutPreference1795933302486'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "payments" ADD "mp_preference_id" character varying`);
        await queryRunner.query(`ALTER TABLE "payments" ADD "checkout_url" character varying`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "payments" DROP COLUMN "checkout_url"`);
        await queryRunner.query(`ALTER TABLE "payments" DROP COLUMN "mp_preference_id"`);
    }

}
