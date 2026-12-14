import { Injectable, OnModuleDestroy } from "@nestjs/common";
import { Pool } from "pg";

@Injectable()
export class Database implements OnModuleDestroy {
  readonly pool: Pool;

  constructor() {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error("DATABASE_URL must be configured");

    this.pool = new Pool({ connectionString, max: 10 });
  }

  async onModuleDestroy() {
    await this.pool.end();
  }
}
