import { expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { householdSeed } from "../src/schema";

test("migrations can run twice and allow one manually seeded address", async () => {
  const client = new PGlite();
  try {
    const db = drizzle({ client });
    const options = { migrationsFolder: `${import.meta.dir}/../drizzle` };
    await migrate(db, options);
    const seed = (email: string, singleton = true) =>
      db.insert(householdSeed).values({ email, singleton }).execute();
    await expect(seed(" ")).rejects.toThrow();
    await seed("root@example.test");
    await migrate(db, options);
    await expect(seed("other@example.test")).rejects.toThrow();
    await expect(seed("other@example.test", false)).rejects.toThrow();
    expect(await db.select().from(householdSeed)).toEqual([
      { singleton: true, email: "root@example.test" },
    ]);
  } finally {
    await client.close();
  }
}, 30000);
