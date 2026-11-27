import type { PGlite } from "@electric-sql/pglite";

/**
 * Gera src/lib/database.types.ts no formato do `supabase gen types typescript`
 * (Database > public > Tables > Row/Insert/Update/Relationships, Views, Functions, Enums,
 * CompositeTypes, mais os tipos auxiliares e Constants), lendo o catálogo do Postgres.
 *
 * Serve enquanto não há Docker. Com Docker, `npx supabase gen types typescript --local` o
 * substitui (veja o README). Diferenças conhecidas em relação ao comando oficial: não emite o
 * bloco __InternalSupabase (versão do PostgREST) e a ordem das colunas é alfabética.
 */

type ColumnRow = {
  table_name: string;
  column_name: string;
  type_name: string;
  type_kind: string; // b = base, e = enum, d = domain
  type_category: string; // A = array
  elem_name: string | null;
  not_null: boolean;
  has_default: boolean;
  is_generated: boolean;
};

type FkRow = {
  constraint_name: string;
  table_name: string;
  columns: string[];
  ref_table: string;
  ref_columns: string[];
};

type UniqueRow = { table_name: string; columns: string[] };
type EnumRow = { enum_name: string; label: string };
type FunctionRow = {
  name: string;
  arg_names: string[] | null;
  arg_types: string[];
  arg_defaults: number;
  return_type: string;
  returns_set: boolean;
  return_kind: string;
};

const STRING_TYPES = new Set([
  "text",
  "varchar",
  "bpchar",
  "char",
  "name",
  "citext",
  "uuid",
  "date",
  "time",
  "timetz",
  "timestamp",
  "timestamptz",
  "interval",
  "bytea",
  "inet",
  "cidr",
  "macaddr",
]);
const NUMBER_TYPES = new Set([
  "int2",
  "int4",
  "int8",
  "float4",
  "float8",
  "numeric",
  "oid",
  "money",
]);

const FORMAT_TYPE_ALIASES: Record<string, string> = {
  "timestamp with time zone": "timestamptz",
  "timestamp without time zone": "timestamp",
  "time without time zone": "time",
  "time with time zone": "timetz",
  "character varying": "varchar",
  character: "bpchar",
  integer: "int4",
  bigint: "int8",
  smallint: "int2",
  boolean: "bool",
  "double precision": "float8",
  real: "float4",
};

function tsType(typeName: string, kind: string, enums: Set<string>): string {
  if (kind === "e" || enums.has(typeName)) return `Database["public"]["Enums"]["${typeName}"]`;
  if (typeName === "bool") return "boolean";
  if (typeName === "json" || typeName === "jsonb") return "Json";
  if (NUMBER_TYPES.has(typeName)) return "number";
  if (STRING_TYPES.has(typeName)) return "string";
  if (typeName === "void") return "undefined";
  return "unknown";
}

function columnType(col: ColumnRow, enums: Set<string>): string {
  if (col.type_category === "A" && col.elem_name) {
    return `${tsType(col.elem_name, "b", enums)}[]`;
  }
  return tsType(col.type_name, col.type_kind, enums);
}

function indent(lines: string[], spaces: number): string {
  const pad = " ".repeat(spaces);
  return lines
    .flatMap((l) => l.split("\n"))
    .map((l) => (l.length ? pad + l : l))
    .join("\n");
}

export async function generateTypes(pg: PGlite): Promise<string> {
  const columns = (
    await pg.query<ColumnRow>(`
      select cl.relname as table_name, a.attname as column_name, t.typname as type_name,
             t.typtype::text as type_kind, t.typcategory::text as type_category,
             et.typname as elem_name, a.attnotnull as not_null,
             (a.atthasdef or a.attidentity <> '') as has_default,
             a.attgenerated <> '' as is_generated
      from pg_attribute a
      join pg_class cl on cl.oid = a.attrelid
      join pg_namespace n on n.oid = cl.relnamespace
      join pg_type t on t.oid = a.atttypid
      left join pg_type et on et.oid = t.typelem and t.typcategory = 'A'
      where n.nspname = 'public' and cl.relkind in ('r', 'p') and a.attnum > 0 and not a.attisdropped
      order by cl.relname, a.attname
    `)
  ).rows;

  const fks = (
    await pg.query<FkRow>(`
      select con.conname as constraint_name, cl.relname as table_name,
             array(select a.attname from unnest(con.conkey) with ordinality k(attnum, ord)
                   join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.attnum
                   order by k.ord) as columns,
             rcl.relname as ref_table,
             array(select a.attname from unnest(con.confkey) with ordinality k(attnum, ord)
                   join pg_attribute a on a.attrelid = con.confrelid and a.attnum = k.attnum
                   order by k.ord) as ref_columns
      from pg_constraint con
      join pg_class cl on cl.oid = con.conrelid
      join pg_namespace n on n.oid = cl.relnamespace
      join pg_class rcl on rcl.oid = con.confrelid
      join pg_namespace rn on rn.oid = rcl.relnamespace
      where con.contype = 'f' and n.nspname = 'public' and rn.nspname = 'public'
      order by cl.relname, con.conname
    `)
  ).rows;

  const uniques = (
    await pg.query<UniqueRow>(`
      select cl.relname as table_name,
             array(select a.attname from unnest(con.conkey) with ordinality k(attnum, ord)
                   join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.attnum
                   order by k.ord) as columns
      from pg_constraint con
      join pg_class cl on cl.oid = con.conrelid
      join pg_namespace n on n.oid = cl.relnamespace
      where con.contype in ('p', 'u') and n.nspname = 'public'
    `)
  ).rows;

  const enumRows = (
    await pg.query<EnumRow>(`
      select t.typname as enum_name, e.enumlabel as label
      from pg_enum e
      join pg_type t on t.oid = e.enumtypid
      join pg_namespace n on n.oid = t.typnamespace
      where n.nspname = 'public'
      order by t.typname, e.enumsortorder
    `)
  ).rows;

  const functions = (
    await pg.query<FunctionRow>(`
      select p.proname as name,
             p.proargnames as arg_names,
             array(select format_type(oid, null) from unnest(p.proargtypes::oid[]) as oid)::text[] as arg_types,
             p.pronargdefaults as arg_defaults,
             rt.typname as return_type,
             p.proretset as returns_set,
             rt.typtype::text as return_kind
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      join pg_type rt on rt.oid = p.prorettype
      where n.nspname = 'public' and p.prokind = 'f'
        and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
      order by p.proname, p.oid
    `)
  ).rows;

  const enums = new Map<string, string[]>();
  for (const row of enumRows) {
    enums.set(row.enum_name, [...(enums.get(row.enum_name) ?? []), row.label]);
  }
  const enumNames = new Set(enums.keys());

  const tableNames = [...new Set(columns.map((c) => c.table_name))].sort();

  // ---- Tables
  const tableBlocks = tableNames.map((table) => {
    const cols = columns.filter((c) => c.table_name === table);
    const row = cols.map(
      (c) => `${c.column_name}: ${columnType(c, enumNames)}${c.not_null ? "" : " | null"}`,
    );
    const insert = cols.map((c) => {
      if (c.is_generated) return `${c.column_name}?: never`;
      const optional = c.has_default || !c.not_null;
      return `${c.column_name}${optional ? "?" : ""}: ${columnType(c, enumNames)}${c.not_null ? "" : " | null"}`;
    });
    const update = cols.map((c) => {
      if (c.is_generated) return `${c.column_name}?: never`;
      return `${c.column_name}?: ${columnType(c, enumNames)}${c.not_null ? "" : " | null"}`;
    });

    const rels = fks
      .filter((f) => f.table_name === table)
      .map((f) => {
        const isOneToOne = uniques.some(
          (u) =>
            u.table_name === table &&
            u.columns.length === f.columns.length &&
            u.columns.every((c, i) => c === f.columns[i]),
        );
        return [
          "{",
          `  foreignKeyName: "${f.constraint_name}"`,
          `  columns: [${f.columns.map((c) => `"${c}"`).join(", ")}]`,
          `  isOneToOne: ${isOneToOne}`,
          `  referencedRelation: "${f.ref_table}"`,
          `  referencedColumns: [${f.ref_columns.map((c) => `"${c}"`).join(", ")}]`,
          "},",
        ];
      });

    const lines = [
      `${table}: {`,
      "  Row: {",
      indent(row, 4),
      "  }",
      "  Insert: {",
      indent(insert, 4),
      "  }",
      "  Update: {",
      indent(update, 4),
      "  }",
      rels.length ? "  Relationships: [" : "  Relationships: []",
      ...(rels.length ? [indent(rels.flat(), 4), "  ]"] : []),
      "}",
    ];
    return lines.join("\n");
  });

  // ---- Functions
  const functionBlocks = functions.map((fn) => {
    const names = fn.arg_names ?? [];
    const args = fn.arg_types.map((typeName, i) => {
      const mapped = tsType(
        FORMAT_TYPE_ALIASES[typeName] ?? typeName.replace(/^public\./, ""),
        "b",
        enumNames,
      );
      const optional = i >= fn.arg_types.length - fn.arg_defaults;
      return `${names[i] ?? `arg${i + 1}`}${optional ? "?" : ""}: ${mapped}`;
    });
    const returnTs = tsType(fn.return_type, fn.return_kind, enumNames);
    return [
      `${fn.name}: {`,
      args.length ? `  Args: { ${args.join("; ")} }` : "  Args: Record<PropertyKey, never>",
      `  Returns: ${fn.returns_set ? `${returnTs}[]` : returnTs}`,
      "}",
    ].join("\n");
  });

  // ---- Enums
  const enumBlocks = [...enums.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, labels]) => [`${name}:`, ...labels.map((l) => `  | "${l}"`)].join("\n"));

  const constantsEnums = [...enums.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, labels]) => `      ${name}: [${labels.map((l) => `"${l}"`).join(", ")}],`);

  const section = (name: string, blocks: string[]) =>
    blocks.length
      ? [`${name}: {`, indent(blocks, 2), "}"].join("\n")
      : `${name}: { [_ in never]: never }`;

  const publicBody = [
    section("Tables", tableBlocks),
    "Views: { [_ in never]: never }",
    section("Functions", functionBlocks),
    section("Enums", enumBlocks),
    "CompositeTypes: { [_ in never]: never }",
  ].join("\n");

  return `${HEADER}
export type Database = {
  public: {
${indent(publicBody.split("\n"), 4)}
  }
}
${FOOTER_BEFORE_CONSTANTS}
export const Constants = {
  public: {
    Enums: {
${constantsEnums.join("\n")}
    },
  },
} as const
`;
}

const HEADER = `/**
 * ARQUIVO GERADO. Não edite à mão.
 * Gerado por \`npm run db:types\` (supabase/tests/helpers/generate-types.ts) a partir das migrações.
 * Com Docker, \`npx supabase gen types typescript --local\` produz o equivalente oficial.
 */

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]
`;

const FOOTER_BEFORE_CONSTANTS = `
type DefaultSchema = Database[Extract<keyof Database, "public">]

export type Tables<
  TableName extends keyof DefaultSchema["Tables"],
> = DefaultSchema["Tables"][TableName]["Row"]

export type TablesInsert<
  TableName extends keyof DefaultSchema["Tables"],
> = DefaultSchema["Tables"][TableName]["Insert"]

export type TablesUpdate<
  TableName extends keyof DefaultSchema["Tables"],
> = DefaultSchema["Tables"][TableName]["Update"]

export type Enums<
  EnumName extends keyof DefaultSchema["Enums"],
> = DefaultSchema["Enums"][EnumName]
`;
