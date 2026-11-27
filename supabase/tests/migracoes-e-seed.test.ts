import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, migrationFiles, SEED_PATH, type TestDb } from "./helpers/db";
import { BALCAO_ID, DONO_ID, VIEIRAS_ID } from "./helpers/fixtures";

let db: TestDb;

beforeAll(async () => {
  // createDb já aplica shim + todas as migrações + seed; se qualquer coisa falhar, o teste todo falha.
  db = await createDb();
});
afterAll(async () => {
  await db?.close();
});

const count = async (sql: string) => Number((await db.admin.first<{ n: number }>(sql))!.n);

describe("migrações", () => {
  it("existem 25 migrações, em ordem de timestamp, e todas aplicam sem erro", () => {
    const names = migrationFiles().map((f) => path.basename(f));
    expect(names).toEqual([...names].sort());
    expect(names.map((n) => n.replace(/^\d{14}_/, "").replace(".sql", ""))).toEqual([
      "extensoes_e_helpers",
      "tabelas",
      "rls_e_permissoes",
      "auditoria",
      "pedidos_esquema",
      "pedidos_apoio",
      "pedidos_funcoes",
      "cardapio_publico",
      "ordering_state_fuso",
      "balcao_esquema",
      "balcao_nucleo_pedido",
      "balcao_funcoes",
      "balcao_leitura_painel",
      "balcao_tempo_real",
      "balcao_tarefas_agendadas",
      "balcao_aviso_configuracoes",
      "gestao_esquema",
      "gestao_fotos_storage",
      "gestao_cardapio",
      "gestao_mesas_funcionamento",
      "donos_estatisticas",
      "donos_equipe_configuracoes",
      "delegacao_e_presenca_dono",
      "fichas_por_celular",
      "comanda_cliente_faltas_e_estatisticas",
    ]);
    expect(names.every((n) => /^\d{14}_[a-z0-9_]+\.sql$/.test(n))).toBe(true);
  });

  it("cria as 14 tabelas do modelo, todas com RLS ligado", async () => {
    const tables = await db.admin.rows<{ relname: string; relrowsecurity: boolean }>(`
      select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' order by c.relname`);
    expect(tables.map((t) => t.relname)).toEqual([
      "audit_log",
      "categories",
      "floor_areas",
      "floor_elements",
      "missing_item_reports",
      "order_items",
      "orders",
      "products",
      "profiles",
      "restaurants",
      "service_calls",
      "session_tabs",
      "table_sessions",
      "tables",
    ]);
    expect(tables.filter((t) => !t.relrowsecurity)).toEqual([]);
  });

  it("toda tabela, exceto restaurants, tem restaurant_id; todas têm id uuid e created_at", async () => {
    const cols = await db.admin.rows<{
      table_name: string;
      column_name: string;
      data_type: string;
    }>(`
      select table_name, column_name, data_type from information_schema.columns
      where table_schema = 'public' and column_name in ('restaurant_id', 'id', 'created_at')`);
    const tables = new Set(cols.map((c) => c.table_name));
    for (const t of tables) {
      const names = cols.filter((c) => c.table_name === t).map((c) => c.column_name);
      expect(names, t).toContain("id");
      expect(names, t).toContain("created_at");
      if (t !== "restaurants") expect(names, t).toContain("restaurant_id");
    }
    expect(cols.filter((c) => c.column_name === "id").every((c) => c.data_type === "uuid")).toBe(
      true,
    );
  });

  it("anon não tem nenhum privilégio em nenhuma tabela nem função das áreas public e private", async () => {
    const tablePrivileges = await db.admin.rows<{ relname: string; priv: string }>(`
      select c.relname, p.priv
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger')) p(priv)
      where n.nspname = 'public' and c.relkind = 'r' and has_table_privilege('anon', c.oid, p.priv)`);
    expect(tablePrivileges).toEqual([]);

    const functions = await db.admin.rows<{ nspname: string; proname: string }>(`
      select n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'private') and has_function_privilege('anon', p.oid, 'execute')`);
    expect(functions).toEqual([]);
  });

  it("o schema private não é visível para anon", async () => {
    const row = await db.admin.first<{ ok: boolean }>(
      "select has_schema_privilege('anon', 'private', 'usage') as ok",
    );
    expect(row!.ok).toBe(false);
  });

  it("toda função de public e private tem search_path vazio", async () => {
    const loose = await db.admin.rows<{ proname: string }>(`
      select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'private')
        and not (coalesce(p.proconfig, '{}') @> array['search_path=""'])`);
    expect(loose).toEqual([]);
  });

  it("os índices pedidos na seção 12.1 existem", async () => {
    const idx = (
      await db.admin.rows<{ indexdef: string }>(
        "select indexdef from pg_indexes where schemaname = 'public'",
      )
    ).map((r) => r.indexdef);
    const has = (fragment: string) =>
      expect(
        idx.some((d) => d.includes(fragment)),
        fragment,
      ).toBe(true);
    has("ON public.orders USING btree (restaurant_id, status)");
    has("ON public.orders USING btree (restaurant_id, created_at)");
    has("ON public.order_items USING btree (order_id)");
    has("ON public.order_items USING btree (product_id)");
  });
});

describe("seed", () => {
  it("cria o restaurante Vieiras no fuso de São Paulo com virada às 05:00", async () => {
    const r = await db.admin.first<{ id: string; name: string; timezone: string; cutoff: string }>(
      "select id, name, timezone, business_day_cutoff::text as cutoff from public.restaurants",
    );
    expect(r).toEqual({
      id: VIEIRAS_ID,
      name: "Vieiras",
      timezone: "America/Sao_Paulo",
      cutoff: "05:00:00",
    });
  });

  it("deixa o painel vivo obrigatório (require_live_panel = true) e sem batimento", async () => {
    const r = await db.admin.first<{
      require_live_panel: boolean;
      panel_last_seen_at: string | null;
    }>("select require_live_panel, panel_last_seen_at from public.restaurants");
    expect(r).toEqual({ require_live_panel: true, panel_last_seen_at: null });
  });

  it("cria 11 categorias e as 24 bebidas do Apêndice B, sem foto", async () => {
    expect(await count("select count(*) n from public.categories")).toBe(11);
    expect(await count("select count(*) n from public.products")).toBe(24);
    expect(
      await count(
        `select count(*) n from public.products
         where image_thumb_path is not null or image_full_path is not null
            or image_credit is not null or image_source_url is not null`,
      ),
    ).toBe(0);
  });

  it("preços em centavos, múltiplos de R$ 0,50, dentro das faixas do Apêndice B", async () => {
    const ranges: Record<string, [number, number]> = {
      "Brahma 600 ml": [12, 16],
      "Antarctica Original 600 ml": [13, 17],
      "Heineken long neck": [11, 16],
      "Skol lata 269 ml": [6, 9],
      "Heineken 0.0 lata 350 ml": [9, 13],
      "Chope 300 ml": [9, 14],
      "Chope 500 ml": [14, 20],
      "Caipirinha de limão": [15, 30],
      Caipivodka: [18, 32],
      "Gin tônica": [22, 38],
      Cachaça: [6, 12],
      Vodka: [10, 18],
      "Whisky nacional": [12, 20],
      "Vinho tinto, taça": [18, 35],
      "Vinho branco, taça": [18, 35],
      "Coca-Cola lata 350 ml": [6, 9],
      "Coca-Cola 2 L": [14, 20],
      "Guaraná Antarctica lata": [6, 9],
      "Suco de laranja natural": [9, 15],
      "Água sem gás": [4, 7],
      "Água com gás": [5, 8],
      "Café espresso": [5, 9],
      "Red Bull 250 ml": [14, 20],
      "Água de coco ou chá gelado": [8, 14],
    };
    const products = await db.admin.rows<{ name: string; price_cents: number }>(
      "select name, price_cents from public.products",
    );
    expect(products.map((p) => p.name).sort()).toEqual(Object.keys(ranges).sort());
    for (const p of products) {
      const [min, max] = ranges[p.name];
      expect(p.price_cents % 50, `${p.name} múltiplo de 50`).toBe(0);
      expect(p.price_cents, `${p.name} dentro da faixa`).toBeGreaterThanOrEqual(min * 100);
      expect(p.price_cents, `${p.name} dentro da faixa`).toBeLessThanOrEqual(max * 100);
      // meio da faixa, arredondado para R$ 0,50
      expect(
        Math.abs(p.price_cents - ((min + max) / 2) * 100),
        `${p.name} perto do meio`,
      ).toBeLessThanOrEqual(25);
    }
  });

  it("marca corretamente o que tem álcool e tem alguns destaques", async () => {
    const alcoholic = await db.admin.rows<{ name: string }>(
      "select name from public.products where is_alcoholic order by name",
    );
    const names = alcoholic.map((p) => p.name);
    expect(names).toContain("Brahma 600 ml");
    expect(names).toContain("Caipirinha de limão");
    expect(names).toContain("Vinho tinto, taça");
    expect(names).not.toContain("Heineken 0.0 lata 350 ml");
    expect(names).not.toContain("Coca-Cola lata 350 ml");
    expect(names).not.toContain("Red Bull 250 ml");
    expect(names).toHaveLength(14);

    const featured = await count("select count(*) n from public.products where is_featured");
    expect(featured).toBeGreaterThanOrEqual(3);
    expect(featured).toBeLessThanOrEqual(6);
  });

  it("monta a planta: uma área 1000x700 com balcão, entrada, banheiros, cozinha e 14 mesas", async () => {
    const areas = await db.admin.rows<{ name: string; width: number; height: number }>(
      "select name, width, height from public.floor_areas",
    );
    expect(areas).toEqual([{ name: "Salão", width: 1000, height: 700 }]);

    const kinds = await db.admin.rows<{ kind: string }>(
      "select kind::text from public.floor_elements order by kind",
    );
    expect(kinds.map((k) => k.kind)).toEqual(["counter", "entrance", "kitchen", "restroom"]);

    const tables = await db.admin.rows<{ number: number; shape: string }>(
      "select number, shape::text from public.tables order by number",
    );
    expect(tables.map((t) => t.number)).toEqual(Array.from({ length: 14 }, (_, i) => i + 1));
    expect(new Set(tables.map((t) => t.shape))).toEqual(new Set(["round", "square", "rect"]));
  });

  it("as coordenadas ficam dentro da área e nada se sobrepõe", async () => {
    type Box = { label: string; x: number; y: number; w: number; h: number };
    const boxes = await db.admin.rows<Box>(`
      select 'mesa ' || number as label, x, y, w, h from public.tables
      union all
      select kind::text, x, y, w, h from public.floor_elements`);
    expect(boxes).toHaveLength(18);
    for (const b of boxes) {
      expect(b.x, b.label).toBeGreaterThanOrEqual(0);
      expect(b.y, b.label).toBeGreaterThanOrEqual(0);
      expect(b.x + b.w, b.label).toBeLessThanOrEqual(1000);
      expect(b.y + b.h, b.label).toBeLessThanOrEqual(700);
    }
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
        expect(overlap, `${a.label} x ${b.label}`).toBe(false);
      }
    }
  });

  it("cada mesa nasce com um qr_token próprio", async () => {
    const tokens = await db.admin.rows<{ qr_token: string }>("select qr_token from public.tables");
    expect(new Set(tokens.map((t) => t.qr_token)).size).toBe(14);
  });

  it("cria dono e funcionário no Auth, com identidade de e-mail e perfil", async () => {
    const users = await db.admin.rows<{
      email: string;
      role: string;
      provider: string;
      papel: string;
      ativo: boolean;
    }>(`
      select u.email, u.role, i.provider, p.role::text as papel, p.active as ativo
      from auth.users u
      join auth.identities i on i.user_id = u.id
      join public.profiles p on p.id = u.id
      order by u.email`);
    expect(users).toEqual([
      {
        email: "balcao@vieiras.test",
        role: "authenticated",
        provider: "email",
        papel: "staff",
        ativo: true,
      },
      {
        email: "dono@vieiras.test",
        role: "authenticated",
        provider: "email",
        papel: "owner",
        ativo: true,
      },
    ]);
    const ids = await db.admin.rows<{ id: string }>("select id from public.profiles order by id");
    expect(ids.map((r) => r.id)).toEqual([DONO_ID, BALCAO_ID]);
  });

  it("a senha de cada conta confere com o hash gravado (crypt)", async () => {
    const seed = readFileSync(SEED_PATH, "utf8");
    for (const email of ["dono@vieiras.test", "balcao@vieiras.test"]) {
      const match = new RegExp(`'${email.replace(".", "\\.")}',\\s*'([^']+)'`).exec(seed);
      expect(match, `senha de ${email} no seed`).not.toBeNull();
      const ok = await db.admin.first<{ ok: boolean; wrong: boolean }>(
        `select encrypted_password = extensions.crypt($2, encrypted_password) as ok,
                encrypted_password = extensions.crypt('senha-errada', encrypted_password) as wrong
         from auth.users where email = $1`,
        [email, match![1]],
      );
      expect(ok, email).toEqual({ ok: true, wrong: false });
    }
  });

  it("o seed deixa a auditoria vazia", async () => {
    expect(await count("select count(*) n from public.audit_log")).toBe(0);
  });
});
