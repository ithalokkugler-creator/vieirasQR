import { describe, expect, it } from "vitest";
import {
  configuracoesParaEdicao,
  fraseDaVirada,
  horaDaVirada,
  lerMinutos,
  mesmaConfiguracao,
  opcoesDeVirada,
  validarConfiguracoes,
  validarNovaConta,
  type ConfiguracoesDoBar,
  type ConfiguracoesEmEdicao,
} from "./formularios";
import { MENSAGENS_DONOS } from "./mensagens";

describe("validarNovaConta", () => {
  it("aceita e arruma nome (espaços) e e-mail (minúsculas, sem espaços nas pontas)", () => {
    const r = validarNovaConta({
      nome: "  Ana   Souza ",
      email: " Ana@Vieiras.TEST ",
      papel: "staff",
    });
    expect(r).toEqual({
      ok: true,
      valores: { nome: "Ana Souza", email: "ana@vieiras.test", papel: "staff" },
    });
  });

  it("recusa nome vazio ou longo, com a frase de cada caso", () => {
    expect(validarNovaConta({ nome: "   ", email: "a@b.co", papel: "staff" })).toEqual({
      ok: false,
      erros: { nome: MENSAGENS_DONOS.nomeVazio },
    });
    const longo = validarNovaConta({ nome: "x".repeat(61), email: "a@b.co", papel: "staff" });
    expect(longo).toEqual({ ok: false, erros: { nome: MENSAGENS_DONOS.nomeLongo } });
    expect(validarNovaConta({ nome: "x".repeat(60), email: "a@b.co", papel: "owner" }).ok).toBe(
      true,
    );
  });

  it("recusa e-mail que não é e-mail", () => {
    for (const email of [
      "",
      "ana",
      "ana@",
      "@vieiras.test",
      "ana vieiras@x.co",
      "a@b",
      "a".repeat(260) + "@x.co",
    ]) {
      const r = validarNovaConta({ nome: "Ana", email, papel: "staff" });
      expect(r, email).toEqual({ ok: false, erros: { email: MENSAGENS_DONOS.emailInvalido } });
    }
  });

  it("recusa papel fora da lista e junta todos os erros", () => {
    const r = validarNovaConta({
      nome: "",
      email: "x",
      papel: "gerente" as unknown as "staff",
    });
    expect(r).toEqual({
      ok: false,
      erros: {
        nome: MENSAGENS_DONOS.nomeVazio,
        email: MENSAGENS_DONOS.emailInvalido,
        papel: MENSAGENS_DONOS.papelInvalido,
      },
    });
  });
});

const BAR: ConfiguracoesDoBar = {
  nome: "Vieiras",
  virada: "05:00",
  atencaoSegundos: 180,
  atrasoSegundos: 360,
  modoSimples: false,
};
const edicao = (parte: Partial<ConfiguracoesEmEdicao> = {}): ConfiguracoesEmEdicao => ({
  ...configuracoesParaEdicao(BAR),
  ...parte,
});

describe("configurações: minutos na tela, segundos no banco", () => {
  it("o banco vira texto em minutos e volta em segundos", () => {
    expect(configuracoesParaEdicao(BAR)).toEqual({
      nome: "Vieiras",
      virada: "05:00",
      atencaoMinutos: "3",
      atrasoMinutos: "6",
      modoSimples: false,
    });
    const r = validarConfiguracoes(edicao({ atencaoMinutos: "4", atrasoMinutos: "10" }));
    expect(r).toEqual({
      ok: true,
      valores: {
        nome: "Vieiras",
        virada: "05:00",
        atencaoSegundos: 240,
        atrasoSegundos: 600,
        modoSimples: false,
      },
    });
  });

  it("lerMinutos aceita só inteiros de 1 a 4 dígitos", () => {
    expect(lerMinutos(" 12 ")).toBe(12);
    for (const t of ["", "1,5", "-3", "abc", "12345", "3 min"]) expect(lerMinutos(t), t).toBeNull();
  });

  it("atrasado precisa ser MAIOR que atenção", () => {
    expect(validarConfiguracoes(edicao({ atencaoMinutos: "5", atrasoMinutos: "5" }))).toEqual({
      ok: false,
      erros: { atraso: MENSAGENS_DONOS.atrasoMenorQueAtencao },
    });
    expect(validarConfiguracoes(edicao({ atencaoMinutos: "6", atrasoMinutos: "5" })).ok).toBe(
      false,
    );
    expect(validarConfiguracoes(edicao({ atencaoMinutos: "5", atrasoMinutos: "6" })).ok).toBe(true);
  });

  it("confere os limites (atenção 1 a 60, atraso 1 a 120) e números", () => {
    const erro = (parte: Partial<ConfiguracoesEmEdicao>) => {
      const r = validarConfiguracoes(edicao(parte));
      return r.ok ? null : r.erros;
    };
    expect(erro({ atencaoMinutos: "0", atrasoMinutos: "6" })?.atencao).toBe(
      MENSAGENS_DONOS.atencaoInvalida,
    );
    expect(erro({ atencaoMinutos: "61", atrasoMinutos: "100" })?.atencao).toBe(
      MENSAGENS_DONOS.atencaoInvalida,
    );
    expect(erro({ atrasoMinutos: "121" })?.atraso).toBe(MENSAGENS_DONOS.atrasoInvalido);
    expect(erro({ atrasoMinutos: "0" })?.atraso).toBe(MENSAGENS_DONOS.atrasoInvalido);
    expect(erro({ atencaoMinutos: "" })?.atencao).toBe(MENSAGENS_DONOS.numeroInvalido);
    expect(erro({ atrasoMinutos: "1,5" })?.atraso).toBe(MENSAGENS_DONOS.numeroInvalido);
    expect(validarConfiguracoes(edicao({ atencaoMinutos: "60", atrasoMinutos: "120" })).ok).toBe(
      true,
    );
    expect(validarConfiguracoes(edicao({ atencaoMinutos: "1", atrasoMinutos: "2" })).ok).toBe(true);
  });

  it("nome do bar: 1 a 60 caracteres, sem espaços nas pontas", () => {
    expect(validarConfiguracoes(edicao({ nome: "   " }))).toEqual({
      ok: false,
      erros: { nome: MENSAGENS_DONOS.nomeDoBarVazio },
    });
    expect(validarConfiguracoes(edicao({ nome: "x".repeat(61) })).ok).toBe(false);
    const r = validarConfiguracoes(edicao({ nome: "  Bar  do   Vieira " }));
    expect(r.ok && r.valores.nome).toBe("Bar do Vieira");
  });

  it("virada do dia: de 00:00 a 12:00, no formato HH:MM", () => {
    for (const ok of ["00:00", "05:00", "12:00", "03:30"]) {
      expect(validarConfiguracoes(edicao({ virada: ok })).ok, ok).toBe(true);
    }
    for (const ruim of ["", "5:00", "12:01", "13:00", "24:00", "05:60", "cinco"]) {
      const r = validarConfiguracoes(edicao({ virada: ruim }));
      expect(r.ok, ruim).toBe(false);
      expect(!r.ok && r.erros.virada, ruim).toBe(MENSAGENS_DONOS.viradaInvalida);
    }
  });

  it("junta todos os erros de uma vez", () => {
    const r = validarConfiguracoes({
      nome: "",
      virada: "20:00",
      atencaoMinutos: "x",
      atrasoMinutos: "",
      modoSimples: true,
    });
    expect(r.ok).toBe(false);
    expect(!r.ok && Object.keys(r.erros).sort()).toEqual(["atencao", "atraso", "nome", "virada"]);
  });

  it("mesmaConfiguracao compara com o que está salvo (a hora vem como HH:MM:SS do Postgres)", () => {
    const igual = validarConfiguracoes(edicao());
    expect(igual.ok && mesmaConfiguracao(BAR, igual.valores)).toBe(true);
    expect(igual.ok && mesmaConfiguracao({ ...BAR, virada: "05:00:00" }, igual.valores)).toBe(true);
    const outra = validarConfiguracoes(edicao({ modoSimples: true }));
    expect(outra.ok && mesmaConfiguracao(BAR, outra.valores)).toBe(false);
  });

  it("as horas oferecidas vão de 00:00 a 12:00 e incluem a que já está gravada", () => {
    expect(opcoesDeVirada("05:00")).toHaveLength(13);
    expect(opcoesDeVirada("05:00")[0]).toBe("00:00");
    expect(opcoesDeVirada("05:00").at(-1)).toBe("12:00");
    expect(opcoesDeVirada("05:30:00")).toContain("05:30");
    expect(opcoesDeVirada("05:30:00")).toHaveLength(14);
  });

  it("horaDaVirada e a frase do exemplo", () => {
    expect(horaDaVirada("05:00:00")).toBe("05:00");
    expect(fraseDaVirada("05:00")).toContain("até as 05:00 contam como o dia anterior");
    expect(fraseDaVirada("00:00")).toContain("meia-noite");
  });
});
