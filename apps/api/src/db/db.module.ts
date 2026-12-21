import { Global, Inject, Module, type OnApplicationShutdown } from "@nestjs/common";
import { makeDb, type Db } from "./client.js";

export const DB = Symbol("DB");
export const SQL = Symbol("SQL");
export const InjectDb = () => Inject(DB);
export const InjectSql = () => Inject(SQL);
export type Sql = ReturnType<typeof makeDb>["sql"];
export type { Db };

const conn = { current: undefined as ReturnType<typeof makeDb> | undefined };
const get = () => (conn.current ??= makeDb());

@Global()
@Module({
  providers: [{ provide: DB, useFactory: () => get().db }, { provide: SQL, useFactory: () => get().sql }],
  exports: [DB, SQL],
})
export class DbModule implements OnApplicationShutdown {
  async onApplicationShutdown() { await conn.current?.sql.end({ timeout: 5 }); conn.current = undefined; }
}
