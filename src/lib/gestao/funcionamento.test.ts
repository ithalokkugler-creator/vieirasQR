import { describe, expect, it } from "vitest";
import type { Horario } from "./contratos";
import {
  abrirDia,
  adicionarFaixa,
  AVISO_SEM_DIAS,
  copiarParaTodosOsDias,
  descreverFaixa,
  diaDaSemanaEm,
  erroDaFaixa,
  estadoEmFrase,
  fecharDia,
  horarioParaEdicao,
  mesmoHorario,
  mudarFaixa,
  removerFaixa,
  validarHorario,
  type HorarioEmEdicao,
} from "./funcionamento";

const edicao = (dias: Partial<HorarioEmEdicao["dias"]>): HorarioEmEdicao => ({
  modo: "horarios",
  dias: { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [], ...dias },
});

describe("horarioParaEdicao", () => {
  it("nulo vira 'sem restrição', com um exemplo pronto caso a pessoa escolha horários", () => {
    const e = horarioParaEdicao(null);
    expect(e.modo).toBe("livre");
    expect(e.dias.mon).toEqual([{ open: "18:00", close: "23:00" }]);
  });

  it("um horário de verdade vira horários por dia, e o dia sem chave fica fechado", () => {
    const horario: Horario = {
      fri: [{ open: "18:00", close: "02:00" }],
      sat: [
        { open: "12:00", close: "15:00" },
        { open: "18:00", close: "02:00" },
      ],
    };
    const e = horarioParaEdicao(horario);
    expect(e.modo).toBe("horarios");
    expect(e.dias.mon).toEqual([]);
    expect(e.dias.sat).toHaveLength(2);
    const volta = validarHorario(e);
    expect(volta).toEqual({ ok: true, horario });
  });

  it("mesmoHorario ignora dia fechado e ordem das chaves", () => {
    expect(mesmoHorario(null, null)).toBe(true);
    expect(mesmoHorario(null, {})).toBe(false);
    expect(
      mesmoHorario(
        { mon: [{ open: "18:00", close: "23:00" }], tue: [] },
        {
          mon: [{ open: "18:00", close: "23:00" }],
        },
      ),
    ).toBe(true);
    expect(
      mesmoHorario(
        { mon: [{ open: "18:00", close: "23:00" }] },
        { tue: [{ open: "18:00", close: "23:00" }] },
      ),
    ).toBe(false);
  });
});

describe("validarHorario", () => {
  it("modo livre devolve nulo (sempre aberto)", () => {
    expect(validarHorario({ modo: "livre", dias: edicao({}).dias })).toEqual({
      ok: true,
      horario: null,
    });
  });

  it("monta o formato do banco: dias fechados sem chave e faixas em ordem", () => {
    const r = validarHorario(
      edicao({
        wed: [
          { open: "18:00", close: "23:00" },
          { open: "12:00", close: "15:00" },
        ],
      }),
    );
    expect(r).toEqual({
      ok: true,
      horario: {
        wed: [
          { open: "12:00", close: "15:00" },
          { open: "18:00", close: "23:00" },
        ],
      },
    });
  });

  it("nenhum dia aberto: a frase do banco, com o caminho certo para parar os pedidos", () => {
    const r = validarHorario(edicao({}));
    expect(r).toMatchObject({ ok: false, geral: AVISO_SEM_DIAS });
    expect(AVISO_SEM_DIAS).toContain("Aceitar pedidos pelo celular");
  });

  it("hora vazia, hora igual e faixas que se misturam: erro ao lado do dia", () => {
    const r = validarHorario(
      edicao({
        mon: [{ open: "", close: "23:00" }],
        tue: [{ open: "18:00", close: "18:00" }],
        wed: [
          { open: "12:00", close: "16:00" },
          { open: "15:00", close: "20:00" },
        ],
        thu: [{ open: "18:00", close: "23:00" }],
      }),
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(Object.keys(r.dias).sort()).toEqual(["mon", "tue", "wed"]);
    expect(r.dias.mon).toBe("Coloque a hora de abrir e a de fechar.");
    expect(r.dias.tue).toBe("A hora de abrir e a de fechar não podem ser iguais.");
    expect(r.dias.wed).toContain("se misturam");
    expect(r.geral).toBeNull();
  });

  it("passar da meia-noite vale; a faixa da madrugada do mesmo dia não se mistura com a da noite", () => {
    expect(validarHorario(edicao({ fri: [{ open: "18:00", close: "02:00" }] })).ok).toBe(true);
    expect(
      validarHorario(
        edicao({
          fri: [
            { open: "22:00", close: "03:00" },
            { open: "01:00", close: "02:00" },
          ],
        }),
      ).ok,
    ).toBe(true);
    expect(
      validarHorario(
        edicao({
          fri: [
            { open: "18:00", close: "02:00" },
            { open: "23:00", close: "23:30" },
          ],
        }),
      ).ok,
    ).toBe(false);
  });

  it("mais de 3 faixas no dia não passa", () => {
    const faixas = [
      { open: "08:00", close: "09:00" },
      { open: "10:00", close: "11:00" },
      { open: "12:00", close: "13:00" },
      { open: "14:00", close: "15:00" },
    ];
    const r = validarHorario(edicao({ mon: faixas }));
    expect(r.ok).toBe(false);
  });
});

describe("atalhos de edição", () => {
  const base = edicao({
    mon: [{ open: "18:00", close: "23:00" }],
    tue: [{ open: "12:00", close: "15:00" }],
  }).dias;

  it("copiar para todos os dias usa o dia escolhido, em cópias independentes", () => {
    const copiado = copiarParaTodosOsDias(base, "tue");
    for (const dia of Object.keys(copiado) as (keyof typeof copiado)[]) {
      expect(copiado[dia]).toEqual([{ open: "12:00", close: "15:00" }]);
    }
    copiado.mon[0].open = "09:00";
    expect(copiado.tue[0].open).toBe("12:00");
    expect(base.tue[0].open).toBe("12:00");
  });

  it("fechado neste dia limpa o dia; abrir devolve um exemplo e não mexe em dia já aberto", () => {
    const fechado = fecharDia(base, "mon");
    expect(fechado.mon).toEqual([]);
    expect(fechado.tue).toHaveLength(1);
    expect(abrirDia(fechado, "mon").mon).toEqual([{ open: "18:00", close: "23:00" }]);
    expect(abrirDia(base, "tue")).toBe(base);
  });

  it("até 3 faixas por dia; remover e mudar uma faixa", () => {
    let dias = base;
    dias = adicionarFaixa(dias, "mon");
    dias = adicionarFaixa(dias, "mon");
    expect(dias.mon).toHaveLength(3);
    expect(adicionarFaixa(dias, "mon")).toBe(dias);
    dias = removerFaixa(dias, "mon", 1);
    expect(dias.mon).toHaveLength(2);
    dias = mudarFaixa(dias, "mon", 0, "close", "22:30");
    expect(dias.mon[0]).toEqual({ open: "18:00", close: "22:30" });
  });
});

describe("textos", () => {
  it("descreverFaixa e erroDaFaixa", () => {
    expect(descreverFaixa({ open: "18:00", close: "23:00" })).toBe("18:00 às 23:00");
    expect(descreverFaixa({ open: "18:00", close: "02:00" })).toContain("já no dia seguinte");
    expect(erroDaFaixa({ open: "25:00", close: "02:00" })).not.toBeNull();
    expect(erroDaFaixa({ open: "18:00", close: "02:00" })).toBeNull();
  });

  it("diaDaSemanaEm usa o fuso do restaurante", () => {
    const instante = new Date("2026-11-19T02:30:00Z"); // quinta em UTC, quarta à noite em São Paulo
    expect(diaDaSemanaEm(instante, "America/Sao_Paulo")).toBe("wed");
    expect(diaDaSemanaEm(instante, "UTC")).toBe("thu");
  });
});

describe("estadoEmFrase", () => {
  const agora = new Date("2026-11-18T20:00:00Z");
  const fuso = "America/Sao_Paulo";

  it("aceitando", () => {
    expect(estadoEmFrase({ accepting: true }, fuso, agora)).toEqual({
      aceitando: true,
      frase: "Agora o cardápio está aceitando pedidos.",
    });
  });

  it("cada motivo de fechado diz o porquê", () => {
    const frase = (estado: Parameters<typeof estadoEmFrase>[0]) =>
      estadoEmFrase(estado, fuso, agora)?.frase;
    expect(frase({ accepting: false, reason: "desligado" })).toBe(
      "Agora o cardápio está fechado porque: “Aceitar pedidos pelo celular” está desligado.",
    );
    expect(
      frase({ accepting: false, reason: "pausado", paused_until: "2026-11-18T21:30:00Z" }),
    ).toBe("Agora o cardápio está fechado porque: o balcão pausou os pedidos até 18:30.");
    expect(
      frase({
        accepting: false,
        reason: "fora_do_horario",
        next_open_at: "2026-11-19T21:00:00Z",
        timezone: fuso,
      }),
    ).toBe("Agora o cardápio está fechado porque: está fora do horário (abre amanhã às 18h).");
    expect(frase({ accepting: false, reason: "fora_do_horario" })).toBe(
      "Agora o cardápio está fechado porque: está fora do horário.",
    );
    expect(frase({ accepting: false, reason: "painel_offline" })).toBe(
      "Agora o cardápio está fechado porque: nenhum computador do balcão está com o turno iniciado.",
    );
  });

  it("sem estado ainda: nada a dizer", () => {
    expect(estadoEmFrase(null, fuso, agora)).toBeNull();
    expect(estadoEmFrase(undefined, fuso, agora)).toBeNull();
  });
});
