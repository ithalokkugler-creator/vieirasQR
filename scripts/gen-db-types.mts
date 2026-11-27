// Gera src/lib/database.types.ts a partir das migrações, sem Docker (PGlite).
// Uso: npm run db:types
// Com Docker, o comando oficial substitui este: npx supabase gen types typescript --local
import { writeFileSync } from "node:fs";
import { createDb } from "../supabase/tests/helpers/db.ts";
import { generateTypes } from "../supabase/tests/helpers/generate-types.ts";

const OUTPUT = new URL("../src/lib/database.types.ts", import.meta.url);

const db = await createDb({ seed: false });
try {
  const content = await generateTypes(db.pg);
  writeFileSync(OUTPUT, content, "utf8");
  console.log(`Tipos gerados em src/lib/database.types.ts (${content.split("\n").length} linhas).`);
} finally {
  await db.close();
}
