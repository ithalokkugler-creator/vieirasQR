import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Enums, TablesInsert } from "@/lib/database.types";
import { createDb, type TestDb } from "./helpers/db";
import { generateTypes } from "./helpers/generate-types";

const TYPES_FILE = new URL("../../src/lib/database.types.ts", import.meta.url);

let db: TestDb;
let generated: string;

beforeAll(async () => {
  db = await createDb({ seed: false });
  generated = await generateTypes(db.pg);
}, 120_000);
afterAll(async () => {
  await db?.close();
});

describe("src/lib/database.types.ts", () => {
  it("está em dia com as migrações (se falhar, rode: npm run db:types)", () => {
    const current = readFileSync(TYPES_FILE, "utf8").replace(/\r\n/g, "\n");
    expect(current).toBe(generated);
  });

  it("cobre todas as tabelas, enums e a função pública do banco", () => {
    for (const table of [
      "audit_log",
      "categories",
      "floor_areas",
      "floor_elements",
      "order_items",
      "orders",
      "products",
      "profiles",
      "restaurants",
      "service_calls",
      "table_sessions",
      "tables",
    ]) {
      expect(generated).toContain(`      ${table}: {\n        Row: {`);
    }
    expect(generated).toContain('order_status:\n        | "pending"');
    expect(generated).toContain("business_day: {");
    expect(generated).toContain("export const Constants");
  });

  it("marca como opcionais no Insert os campos com valor padrão e como nulos os opcionais", () => {
    const insert = /products: \{\s+Row: \{[\s\S]*?\}\s+Insert: \{([\s\S]*?)\}\s+Update:/.exec(
      generated,
    )![1];
    expect(insert).toContain("price_cents: number\n"); // obrigatório
    expect(insert).toContain("is_available?: boolean"); // tem default
    expect(insert).toContain("description?: string | null"); // aceita nulo
    expect(insert).toContain("id?: string");
  });

  it("os tipos exportados são utilizáveis (conferido pelo typecheck)", () => {
    const status: Enums<"order_status"> = "pending";
    const product: TablesInsert<"products"> = {
      restaurant_id: "x",
      category_id: "y",
      name: "Chope",
      price_cents: 1000,
    };
    expect([status, product.price_cents]).toEqual(["pending", 1000]);
  });
});
