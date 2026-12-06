import { MigrationInterface, QueryRunner } from "typeorm";

export class FinanceReportColumns1796608000000 implements MigrationInterface {
    name = 'FinanceReportColumns1796608000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "payments" ADD "fee_cents" integer`);
        await queryRunner.query(`ALTER TABLE "payments" ADD "net_received_cents" integer`);
        await queryRunner.query(`ALTER TABLE "stock_movements" ADD "unit_cost_cents" integer`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "stock_movements" DROP COLUMN "unit_cost_cents"`);
        await queryRunner.query(`ALTER TABLE "payments" DROP COLUMN "net_received_cents"`);
        await queryRunner.query(`ALTER TABLE "payments" DROP COLUMN "fee_cents"`);
    }

}
