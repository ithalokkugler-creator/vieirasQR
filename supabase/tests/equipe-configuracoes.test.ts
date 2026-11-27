import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Session, type TestDb } from "./helpers/db";
import {
  BALCAO_ID,
  createSecondRestaurant,
  DONO_ID,
  OUTRO_DONO_ID,
  OUTRO_FUNC_ID,
  OUTRO_ID,
  VIEIRAS_ID,
} from "./helpers/fixtures";

/**
 * Equipe e configurações (etapa 5, CP2): list_team, get_team_member, create_team_member,
 * set_team_member_role, set_team_member_active e update_restaurant_settings. Quem pode: o dono ativo do
 * restaurante. Funcionário (somente_dono), conta desativada (sem_permissao), dono de OUTRO restaurante
 * (nao_encontrado ao mexer em conta alheia), anon e service_role (sem permissão de executar) também são
 * testados, assim como o "nunca fica sem dono ativo" e o que uma conta desativada deixa de poder fazer.
 */

type Res = { ok: boolean; code?: string; [key: string]: unknown };
type Membro = {
  id: string;
  full_name: string;
  email: string | null;
  role: "owner" | "staff";
  active: boolean;
  is_me: boolean;
};
type Message = { topic: string; event: string; payload: Record<string, unknown> };

let db: TestDb;

beforeAll(async () => {
  db = await createDb();
  await createSecondRestaurant(db.admin);
  await db.admin.exec("update public.restaurants set require_live_panel = false");
}, 120_000);
afterAll(async () => {
  await db?.close();
});

async function become(s: Session, who: string) {
  await s.exec("reset role");
  await s.rows("select set_config('request.jwt.claims', '', true)");
  if (who === "postgres") return;
  if (who === "anon" || who === "service_role") {
    await s.exec(`set local role ${who}`);
    await s.rows("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ role: who }),
    ]);
    return;
  }
  await s.exec("set local role authenticated");
  await s.rows("select set_config('request.jwt.claims', $1, true)", [
    JSON.stringify({ sub: who, role: "authenticated" }),
  ]);
}
async function call(s: Session, who: string, sql: string, params: unknown[] = []): Promise<Res> {
  await become(s, who);
  return (await s.first<{ r: Res }>(`select ${sql} as r`, params))!.r;
}

/** Cria o usuário do Auth como o servidor faria (com a chave secret): só a conta, sem perfil. */
async function usuarioDoAuth(s: Session, email: string, criadoHa = "0 minutes"): Promise<string> {
  await become(s, "postgres");
  const id = randomUUID();
  await s.exec(`
    insert into auth.users (id, aud, role, email, created_at)
    values ('${id}', 'authenticated', 'authenticated', '${email}', now() - interval '${criadoHa}')
  `);
  return id;
}
const novoMembro = (s: Session, who: string, id: string, nome: string, papel = "staff") =>
  call(s, who, "public.create_team_member($1, $2, $3::public.user_role)", [id, nome, papel]);

const salvar = (
  s: Session,
  who: string,
  v: {
    nome?: string | null;
    virada?: string | null;
    atencao?: number | null;
    atraso?: number | null;
    simples?: boolean | null;
  } = {},
) =>
  call(s, who, "public.update_restaurant_settings($1, $2, $3, $4, $5)", [
    v.nome === undefined ? "Vieiras" : v.nome,
    v.virada === undefined ? "05:00" : v.virada,
    v.atencao === undefined ? 180 : v.atencao,
    v.atraso === undefined ? 360 : v.atraso,
    v.simples === undefined ? false : v.simples,
  ]);

// ------------------------------------------------------------------------------------------
describe("list_team", () => {
  it("o dono vê as contas do restaurante, com e-mail, papel e situação, donos primeiro", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const r = await call(s, DONO_ID, "public.list_team()");
      expect(r.ok).toBe(true);
      const membros = r.members as Membro[];
      expect(membros.map((m) => [m.email, m.role, m.active, m.is_me])).toEqual([
        ["dono@vieiras.test", "owner", true, true],
        ["balcao@vieiras.test", "staff", true, false],
      ]);
      expect(membros[0].full_name).toBe("Dono Vieiras");
    });
  });

  it("não mostra contas de outro restaurante", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const r = await call(s, OUTRO_DONO_ID, "public.list_team()");
      expect((r.members as Membro[]).map((m) => m.id).sort()).toEqual(
        [OUTRO_DONO_ID, OUTRO_FUNC_ID].sort(),
      );
    });
  });

  it("funcionário: somente_dono. Desativado: sem_permissao. anon e service_role: sem permissão de executar", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      expect(await call(s, BALCAO_ID, "public.list_team()")).toEqual({
        ok: false,
        code: "somente_dono",
      });
      await become(s, "postgres");
      await s.exec(`update public.profiles set active = false where id = '${DONO_ID}'`);
      expect(await call(s, DONO_ID, "public.list_team()")).toEqual({
        ok: false,
        code: "sem_permissao",
      });
      for (const quem of ["anon", "service_role"]) {
        await become(s, quem);
        const erro = await s.fails("select public.list_team()");
        expect(erro.code, quem).toBe("42501");
      }
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("create_team_member", () => {
  it("o dono cria o perfil de uma conta nova do Auth (funcionário ou dono) e a auditoria registra quem", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const id = await usuarioDoAuth(s, "ana@vieiras.test");
      const r = await novoMembro(s, DONO_ID, id, "  Ana Souza  ");
      expect(r).toEqual({ ok: true, id, full_name: "Ana Souza", role: "staff" });

      await become(s, "postgres");
      const perfil = await s.first<{ restaurant_id: string; role: string; active: boolean }>(
        "select restaurant_id, role, active from public.profiles where id = $1",
        [id],
      );
      expect(perfil).toEqual({ restaurant_id: VIEIRAS_ID, role: "staff", active: true });
      const auditoria = await s.first<{ user_id: string; action: string }>(
        "select user_id, action from public.audit_log where entity = 'profiles' and entity_id = $1",
        [id],
      );
      expect(auditoria).toEqual({ user_id: DONO_ID, action: "insert" });

      const outro = await usuarioDoAuth(s, "paulo@vieiras.test");
      expect((await novoMembro(s, DONO_ID, outro, "Paulo", "owner")).role).toBe("owner");
    });
  });

  it("valida o nome e o papel", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const id = await usuarioDoAuth(s, "v@vieiras.test");
      expect((await novoMembro(s, DONO_ID, id, "   ")).code).toBe("nome_vazio");
      expect((await novoMembro(s, DONO_ID, id, "x".repeat(61))).code).toBe("nome_longo");
      expect((await novoMembro(s, DONO_ID, id, "x".repeat(60))).ok).toBe(true);
      const outro = await usuarioDoAuth(s, "w@vieiras.test");
      expect(
        (await call(s, DONO_ID, "public.create_team_member($1, 'Zé', null)", [outro])).code,
      ).toBe("papel_invalido");
      expect((await call(s, DONO_ID, "public.create_team_member(null, 'Zé', 'staff')")).code).toBe(
        "parametros_ausentes",
      );
    });
  });

  it("só aceita usuário do Auth recente e sem perfil (não adota conta qualquer)", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const velho = await usuarioDoAuth(s, "velho@vieiras.test", "2 days");
      expect((await novoMembro(s, DONO_ID, velho, "Velho")).code).toBe("usuario_invalido");
      // quem já tem perfil (do próprio restaurante ou de outro) e quem nem existe
      expect((await novoMembro(s, DONO_ID, BALCAO_ID, "Balcão")).code).toBe("usuario_invalido");
      expect((await novoMembro(s, DONO_ID, OUTRO_DONO_ID, "Outro")).code).toBe("usuario_invalido");
      expect((await novoMembro(s, DONO_ID, randomUUID(), "Fantasma")).code).toBe(
        "usuario_invalido",
      );
      // e o mesmo usuário não ganha dois perfis
      const novo = await usuarioDoAuth(s, "dois@vieiras.test");
      expect((await novoMembro(s, DONO_ID, novo, "Dois")).ok).toBe(true);
      expect((await novoMembro(s, DONO_ID, novo, "Dois")).code).toBe("usuario_invalido");
    });
  });

  it("funcionário, desativado, anon e service_role não criam; o dono de outro restaurante cria só no dele", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const id = await usuarioDoAuth(s, "x@vieiras.test");
      expect((await novoMembro(s, BALCAO_ID, id, "X")).code).toBe("somente_dono");
      await become(s, "postgres");
      await s.exec(`update public.profiles set active = false where id = '${DONO_ID}'`);
      expect((await novoMembro(s, DONO_ID, id, "X")).code).toBe("sem_permissao");
      for (const quem of ["anon", "service_role"]) {
        await become(s, quem);
        const erro = await s.fails(
          "select public.create_team_member($1, 'X', 'staff'::public.user_role)",
          [id],
        );
        expect(erro.code, quem).toBe("42501");
      }
      // o dono do OUTRO restaurante cria, mas o perfil nasce no restaurante DELE
      expect((await novoMembro(s, OUTRO_DONO_ID, id, "Do outro")).ok).toBe(true);
      await become(s, "postgres");
      expect(
        (await s.first<{ restaurant_id: string }>(
          "select restaurant_id from public.profiles where id = $1",
          [id],
        ))!.restaurant_id,
      ).toBe(OUTRO_ID);
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("papel e situação", () => {
  it("o dono muda o papel e desativa/reativa; repetir o mesmo valor não muda nada", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      let r = await call(s, DONO_ID, "public.set_team_member_role($1, 'owner')", [BALCAO_ID]);
      expect(r).toMatchObject({ ok: true, changed: true, role: "owner", active: true });
      r = await call(s, DONO_ID, "public.set_team_member_role($1, 'owner')", [BALCAO_ID]);
      expect(r).toMatchObject({ ok: true, changed: false });
      r = await call(s, DONO_ID, "public.set_team_member_role($1, 'staff')", [BALCAO_ID]);
      expect(r).toMatchObject({ ok: true, changed: true, role: "staff" });

      r = await call(s, DONO_ID, "public.set_team_member_active($1, false)", [BALCAO_ID]);
      expect(r).toMatchObject({ ok: true, changed: true, active: false });
      r = await call(s, DONO_ID, "public.set_team_member_active($1, false)", [BALCAO_ID]);
      expect(r).toMatchObject({ ok: true, changed: false });
      r = await call(s, DONO_ID, "public.set_team_member_active($1, true)", [BALCAO_ID]);
      expect(r).toMatchObject({ ok: true, changed: true, active: true });

      await become(s, "postgres");
      const log = await s.rows<{ user_id: string }>(
        "select user_id from public.audit_log where entity = 'profiles' and entity_id = $1",
        [BALCAO_ID],
      );
      expect(log.length).toBe(4);
      expect(new Set(log.map((l) => l.user_id))).toEqual(new Set([DONO_ID]));
    });
  });

  it("o dono não rebaixa nem desativa a si mesmo; sendo o único dono ativo, a recusa é ultimo_dono", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      expect(await call(s, DONO_ID, "public.set_team_member_role($1, 'staff')", [DONO_ID])).toEqual(
        {
          ok: false,
          code: "ultimo_dono",
        },
      );
      expect(await call(s, DONO_ID, "public.set_team_member_active($1, false)", [DONO_ID])).toEqual(
        {
          ok: false,
          code: "ultimo_dono",
        },
      );

      // com outro dono ativo, continua não podendo a si mesmo (e a conta do outro dono pode ser mexida)
      await call(s, DONO_ID, "public.set_team_member_role($1, 'owner')", [BALCAO_ID]);
      expect(await call(s, DONO_ID, "public.set_team_member_role($1, 'staff')", [DONO_ID])).toEqual(
        {
          ok: false,
          code: "proprio_papel",
        },
      );
      expect(await call(s, DONO_ID, "public.set_team_member_active($1, false)", [DONO_ID])).toEqual(
        {
          ok: false,
          code: "proprio_status",
        },
      );
      await become(s, "postgres");
      expect(
        (await s.first<{ role: string; active: boolean }>(
          "select role, active from public.profiles where id = $1",
          [DONO_ID],
        ))!,
      ).toEqual({ role: "owner", active: true });
    });
  });

  it("o restaurante nunca fica sem dono ativo: o último dono ativo não sai, e o desativado volta", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      // dois donos (o Balcão promovido); um desativa o outro: sobra um só, que fica protegido
      await call(s, DONO_ID, "public.set_team_member_role($1, 'owner')", [BALCAO_ID]);
      expect(
        (await call(s, DONO_ID, "public.set_team_member_active($1, false)", [BALCAO_ID])).ok,
      ).toBe(true);
      expect(
        (await call(s, DONO_ID, "public.set_team_member_active($1, false)", [DONO_ID])).code,
      ).toBe("ultimo_dono");
      // o dono desativado não consegue mais agir (nem se rebaixar nem desativar o outro)
      expect(
        (await call(s, BALCAO_ID, "public.set_team_member_active($1, false)", [DONO_ID])).code,
      ).toBe("sem_permissao");
      // o dono reativa o outro
      expect(
        (await call(s, DONO_ID, "public.set_team_member_active($1, true)", [BALCAO_ID])).ok,
      ).toBe(true);
      // agora são dois e um pode rebaixar o outro, mas não os dois ao mesmo tempo:
      expect(
        (await call(s, BALCAO_ID, "public.set_team_member_role($1, 'staff')", [DONO_ID])).ok,
      ).toBe(true);
      expect(
        (await call(s, DONO_ID, "public.set_team_member_role($1, 'staff')", [BALCAO_ID])).code,
      ).toBe("somente_dono");
      await become(s, "postgres");
      const donosAtivos = await s.first<{ n: number }>(
        "select count(*)::int as n from public.profiles where restaurant_id = $1 and role = 'owner' and active",
        [VIEIRAS_ID],
      );
      expect(donosAtivos!.n).toBe(1);
    });
  });

  it("outro restaurante, funcionário, desativado, anon e service_role: nada acontece", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      // o dono do outro restaurante não alcança contas do Vieiras (nem descobre se existem)
      expect(
        await call(s, OUTRO_DONO_ID, "public.set_team_member_active($1, false)", [BALCAO_ID]),
      ).toEqual({ ok: false, code: "nao_encontrado" });
      expect(
        await call(s, OUTRO_DONO_ID, "public.set_team_member_role($1, 'owner')", [BALCAO_ID]),
      ).toEqual({ ok: false, code: "nao_encontrado" });
      expect(await call(s, DONO_ID, "public.get_team_member($1)", [OUTRO_FUNC_ID])).toEqual({
        ok: false,
        code: "nao_encontrado",
      });
      expect(
        await call(s, DONO_ID, "public.set_team_member_active($1, false)", [randomUUID()]),
      ).toEqual({ ok: false, code: "nao_encontrado" });
      // funcionário
      expect(
        await call(s, BALCAO_ID, "public.set_team_member_role($1, 'owner')", [BALCAO_ID]),
      ).toEqual({ ok: false, code: "somente_dono" });
      expect(await call(s, BALCAO_ID, "public.get_team_member($1)", [DONO_ID])).toEqual({
        ok: false,
        code: "somente_dono",
      });
      // anon e service_role
      for (const quem of ["anon", "service_role"]) {
        await become(s, quem);
        expect(
          (await s.fails("select public.set_team_member_active($1, false)", [BALCAO_ID])).code,
          quem,
        ).toBe("42501");
        expect(
          (await s.fails("select public.set_team_member_role($1, 'owner')", [BALCAO_ID])).code,
          quem,
        ).toBe("42501");
        expect((await s.fails("select public.get_team_member($1)", [BALCAO_ID])).code, quem).toBe(
          "42501",
        );
      }
      // nada mudou
      await become(s, "postgres");
      expect(
        await s.rows("select id from public.profiles where restaurant_id = $1 and active", [
          VIEIRAS_ID,
        ]),
      ).toHaveLength(2);
    });
  });

  it("get_team_member confere que a conta é do restaurante de quem pergunta", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      expect(await call(s, DONO_ID, "public.get_team_member($1)", [BALCAO_ID])).toEqual({
        ok: true,
        id: BALCAO_ID,
        full_name: "Balcão",
        active: true,
      });
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("conta desativada", () => {
  it("deixa de poder tudo: funções da gestão, estatísticas, painel e leitura de pedidos e perfis", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      await call(s, DONO_ID, "public.set_team_member_active($1, false)", [BALCAO_ID]);

      expect((await call(s, BALCAO_ID, "public.set_notice('Oi', true)")).code).toBe(
        "sem_permissao",
      );
      expect(
        (
          await call(
            s,
            BALCAO_ID,
            "public.set_product_available((select id from public.products where restaurant_id = $1 limit 1), false)",
            [VIEIRAS_ID],
          )
        ).code,
      ).toBe("sem_permissao");
      expect((await call(s, BALCAO_ID, "public.get_panel_snapshot()")).code).toBe("sem_permissao");
      expect(
        (await call(s, BALCAO_ID, "public.stats_report('2026-11-01', '2026-11-02')")).code,
      ).toBe("sem_permissao");
      expect((await call(s, BALCAO_ID, "public.list_team()")).code).toBe("sem_permissao");
      expect((await salvar(s, BALCAO_ID)).code).toBe("sem_permissao");

      // a RLS também: nem o próprio perfil, nem o restaurante, nem pedidos aparecem mais
      await become(s, BALCAO_ID);
      expect(await s.rows("select id from public.profiles")).toHaveLength(0);
      expect(await s.rows("select id from public.restaurants")).toHaveLength(0);
      expect(await s.rows("select id from public.orders")).toHaveLength(0);
      expect(await s.rows("select id from public.tables")).toHaveLength(0);

      // reativada, tudo volta
      await call(s, DONO_ID, "public.set_team_member_active($1, true)", [BALCAO_ID]);
      expect(
        (
          await call(
            s,
            BALCAO_ID,
            "public.set_product_available((select id from public.products where restaurant_id = $1 limit 1), false)",
            [VIEIRAS_ID],
          )
        ).ok,
      ).toBe(true);
      await become(s, BALCAO_ID);
      expect(await s.rows("select id from public.profiles")).toHaveLength(2);
    });
  });
});

// ------------------------------------------------------------------------------------------
describe("update_restaurant_settings", () => {
  it("o dono muda nome, virada, limites e modo simples; a leitura devolve o que ficou", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const r = await salvar(s, DONO_ID, {
        nome: "  Bar do Vieira  ",
        virada: "04:00",
        atencao: 120,
        atraso: 300,
        simples: true,
      });
      expect(r).toEqual({
        ok: true,
        changed: true,
        name: "Bar do Vieira",
        business_day_cutoff: "04:00",
        warn_after_s: 120,
        late_after_s: 300,
        simple_mode: true,
      });
      await become(s, "postgres");
      const linha = await s.first<Record<string, unknown>>(
        `select name, to_char(business_day_cutoff, 'HH24:MI') as cutoff, warn_after_s, late_after_s, simple_mode
           from public.restaurants where id = $1`,
        [VIEIRAS_ID],
      );
      expect(linha).toEqual({
        name: "Bar do Vieira",
        cutoff: "04:00",
        warn_after_s: 120,
        late_after_s: 300,
        simple_mode: true,
      });
      // a auditoria guarda quem mudou
      const log = await s.first<{ user_id: string }>(
        "select user_id from public.audit_log where entity = 'restaurants' and entity_id = $1 order by created_at desc, id desc limit 1",
        [VIEIRAS_ID],
      );
      expect(log!.user_id).toBe(DONO_ID);
      // salvar os mesmos valores de novo: nada muda
      const igual = await salvar(s, DONO_ID, {
        nome: "Bar do Vieira",
        virada: "04:00",
        atencao: 120,
        atraso: 300,
        simples: true,
      });
      expect(igual).toMatchObject({ ok: true, changed: false });
    });
  });

  it("recusa o que não serve, com um código para cada limite", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const casos: [Parameters<typeof salvar>[2], string][] = [
        [{ nome: "   " }, "nome_vazio"],
        [{ nome: "x".repeat(61) }, "nome_longo"],
        [{ virada: "5:00" }, "virada_invalida"],
        [{ virada: "24:00" }, "virada_invalida"],
        [{ virada: "05:60" }, "virada_invalida"],
        [{ virada: "12:01" }, "virada_invalida"],
        [{ virada: "abc" }, "virada_invalida"],
        [{ atencao: 59, atraso: 400 }, "atencao_invalida"],
        [{ atencao: 3601, atraso: 7000 }, "atencao_invalida"],
        [{ atencao: 180, atraso: 7201 }, "atraso_invalido"],
        [{ atencao: 60, atraso: 59 }, "atraso_invalido"],
        [{ atencao: 300, atraso: 300 }, "atraso_menor_que_atencao"],
        [{ atencao: 300, atraso: 240 }, "atraso_menor_que_atencao"],
        [{ nome: null }, "parametros_ausentes"],
        [{ virada: null }, "parametros_ausentes"],
        [{ atencao: null }, "parametros_ausentes"],
        [{ atraso: null }, "parametros_ausentes"],
        [{ simples: null }, "parametros_ausentes"],
      ];
      for (const [valores, codigo] of casos) {
        expect((await salvar(s, DONO_ID, valores)).code, JSON.stringify(valores)).toBe(codigo);
      }
      // os limites exatos passam
      expect((await salvar(s, DONO_ID, { virada: "00:00", atencao: 60, atraso: 61 })).ok).toBe(
        true,
      );
      expect((await salvar(s, DONO_ID, { virada: "12:00", atencao: 3600, atraso: 7200 })).ok).toBe(
        true,
      );
      expect((await salvar(s, DONO_ID, { nome: "x".repeat(60) })).ok).toBe(true);
    });
  });

  it("funcionário, desativado, anon e service_role não salvam; o dono do outro restaurante só mexe no dele", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      expect((await salvar(s, BALCAO_ID, { nome: "Invasor" })).code).toBe("somente_dono");
      for (const quem of ["anon", "service_role"]) {
        await become(s, quem);
        const erro = await s.fails(
          "select public.update_restaurant_settings('Invasor', '05:00', 180, 360, false)",
        );
        expect(erro.code, quem).toBe("42501");
      }
      await become(s, "postgres");
      await s.exec(`update public.profiles set active = false where id = '${DONO_ID}'`);
      expect((await salvar(s, DONO_ID, { nome: "Invasor" })).code).toBe("sem_permissao");

      const outro = await salvar(s, OUTRO_DONO_ID, { nome: "Outro Bar Novo", simples: true });
      expect(outro).toMatchObject({ ok: true, changed: true, name: "Outro Bar Novo" });
      await become(s, "postgres");
      const nomes = await s.rows<{ id: string; name: string; simple_mode: boolean }>(
        "select id, name, simple_mode from public.restaurants order by name",
      );
      expect(nomes).toEqual([
        { id: OUTRO_ID, name: "Outro Bar Novo", simple_mode: true },
        { id: VIEIRAS_ID, name: "Vieiras", simple_mode: false },
      ]);
    });
  });

  it("avisa os balcões abertos (settings_changed) quando modo simples, limites ou virada mudam, e não quando só o nome muda", async () => {
    await db.as({ role: "postgres" }, async (s) => {
      const enviados = async () => {
        await become(s, "postgres");
        return s.rows<Message>(
          "select topic, event, payload from realtime.messages order by inserted_at, id",
        );
      };
      const limpar = async () => {
        await become(s, "postgres");
        await s.exec("delete from realtime.messages");
      };

      await limpar();
      await salvar(s, DONO_ID, { simples: true });
      let sent = await enviados();
      expect(sent.map((m) => [m.topic, m.event, m.payload.scope])).toEqual([
        [`balcao:${VIEIRAS_ID}`, "settings_changed", "restaurant"],
      ]);

      await limpar();
      await salvar(s, DONO_ID, { simples: true, atencao: 100, atraso: 200 });
      expect((await enviados()).map((m) => m.event)).toEqual(["settings_changed"]);

      await limpar();
      await salvar(s, DONO_ID, { simples: true, atencao: 100, atraso: 200, virada: "03:00" });
      expect((await enviados()).map((m) => m.event)).toEqual(["settings_changed"]);

      await limpar();
      await salvar(s, DONO_ID, {
        nome: "Só o nome mudou",
        simples: true,
        atencao: 100,
        atraso: 200,
        virada: "03:00",
      });
      sent = await enviados();
      expect(sent).toEqual([]);

      // e o retrato do painel já traz os novos valores
      const retrato = await call(s, BALCAO_ID, "public.get_panel_snapshot()");
      expect(retrato.restaurant).toMatchObject({
        simple_mode: true,
        warn_after_s: 100,
        late_after_s: 200,
      });
    });
  });
});
