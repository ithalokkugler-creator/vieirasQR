import { describe, expect, it } from "vitest";
import {
  atalhoDoPeriodo,
  diaDeOperacao,
  diasDe,
  diasDoPeriodo,
  ehDataISO,
  enderecoDoPeriodo,
  lerPeriodoDaUrl,
  minutosDaVirada,
  periodoAnterior,
  periodoDoAtalho,
  rotuloDoPeriodo,
  somarDias,
} from "./periodo";

const SP = "America/Sao_Paulo";

describe("dia de operação (a virada do dia)", () => {
  it("à 1h de sábado ainda é sexta; às 05:00 já é sábado", () => {
    // 01:00 em São Paulo = 04:00 UTC
    expect(diaDeOperacao(new Date("2026-11-14T04:00:00Z"), SP, "05:00")).toBe("2026-11-13");
    expect(diaDeOperacao(new Date("2026-11-14T07:59:00Z"), SP, "05:00")).toBe("2026-11-13"); // 04:59
    expect(diaDeOperacao(new Date("2026-11-14T08:00:00Z"), SP, "05:00")).toBe("2026-11-14"); // 05:00
  });

  it("o fim da noite e o começo da noite do mesmo dia de operação", () => {
    expect(diaDeOperacao(new Date("2026-11-14T23:30:00Z"), SP, "05:00")).toBe("2026-11-14"); // 20:30
  });

  it("00:30 de domingo conta como sábado", () => {
    expect(diaDeOperacao(new Date("2026-11-15T03:30:00Z"), SP, "05:00")).toBe("2026-11-14");
  });

  it("virada à meia-noite: o dia do calendário", () => {
    expect(diaDeOperacao(new Date("2026-11-14T04:00:00Z"), SP, "00:00")).toBe("2026-11-14");
  });

  it("vira o mês e o ano", () => {
    // 02:00 de 1º de janeiro em São Paulo ainda é 31 de dezembro
    expect(diaDeOperacao(new Date("2027-01-01T05:00:00Z"), SP, "05:00")).toBe("2026-12-31");
    expect(diaDeOperacao(new Date("2026-12-01T05:00:00Z"), SP, "05:00")).toBe("2026-11-30");
  });

  it("respeita o fuso (o mesmo instante em outro fuso cai em outro dia)", () => {
    const instante = new Date("2026-11-14T06:00:00Z");
    expect(diaDeOperacao(instante, SP, "05:00")).toBe("2026-11-13"); // 03:00 em SP
    expect(diaDeOperacao(instante, "Europe/Lisbon", "05:00")).toBe("2026-11-14"); // 06:00 em Lisboa
  });

  it("virada com minutos e valor do banco com segundos", () => {
    expect(minutosDaVirada("05:00")).toBe(300);
    expect(minutosDaVirada("05:30:00")).toBe(330);
    expect(minutosDaVirada("lixo")).toBe(0);
    expect(diaDeOperacao(new Date("2026-11-14T08:10:00Z"), SP, "05:30:00")).toBe("2026-11-13"); // 05:10
  });
});

describe("datas", () => {
  it("só aceita datas reais no formato AAAA-MM-DD", () => {
    expect(ehDataISO("2026-11-19")).toBe(true);
    expect(ehDataISO("2024-02-29")).toBe(true);
    expect(ehDataISO("2026-02-29")).toBe(false);
    expect(ehDataISO("2026-13-01")).toBe(false);
    expect(ehDataISO("19/11/2026")).toBe(false);
    expect(ehDataISO("2026-11-19T00:00")).toBe(false);
    expect(ehDataISO(undefined)).toBe(false);
  });

  it("soma dias atravessando mês e ano", () => {
    expect(somarDias("2026-11-19", 1)).toBe("2026-11-20");
    expect(somarDias("2026-12-31", 1)).toBe("2027-01-01");
    expect(somarDias("2026-03-01", -1)).toBe("2026-02-28");
    expect(somarDias("2026-11-19", -6)).toBe("2026-11-13");
  });

  it("conta os dias do período dos dois lados", () => {
    expect(diasDoPeriodo({ de: "2026-11-13", ate: "2026-11-13" })).toBe(1);
    expect(diasDoPeriodo({ de: "2026-11-13", ate: "2026-11-14" })).toBe(2);
    expect(diasDe({ de: "2026-11-30", ate: "2026-12-02" })).toEqual([
      "2026-11-30",
      "2026-12-01",
      "2026-12-02",
    ]);
  });
});

describe("atalhos: Hoje, 7 dias, 30 dias", () => {
  const hoje = "2026-11-19";

  it("hoje é o dia de operação atual", () => {
    expect(periodoDoAtalho("hoje", hoje)).toEqual({ de: "2026-11-19", ate: "2026-11-19" });
  });

  it("7 dias termina hoje e tem 7 dias; 30 dias tem 30", () => {
    expect(periodoDoAtalho("7-dias", hoje)).toEqual({ de: "2026-11-13", ate: "2026-11-19" });
    expect(periodoDoAtalho("30-dias", hoje)).toEqual({ de: "2026-10-21", ate: "2026-11-19" });
    expect(diasDoPeriodo(periodoDoAtalho("7-dias", hoje))).toBe(7);
    expect(diasDoPeriodo(periodoDoAtalho("30-dias", hoje))).toBe(30);
  });

  it("a virada do dia muda o 'hoje': à 1h de sábado, 'Hoje' ainda é sexta", () => {
    const uma = new Date("2026-11-14T04:00:00Z");
    const hojeDeMadrugada = diaDeOperacao(uma, SP, "05:00");
    expect(periodoDoAtalho("hoje", hojeDeMadrugada)).toEqual({
      de: "2026-11-13",
      ate: "2026-11-13",
    });
    expect(periodoDoAtalho("7-dias", hojeDeMadrugada).ate).toBe("2026-11-13");
  });

  it("reconhece qual atalho dá o período, ou 'datas'", () => {
    expect(atalhoDoPeriodo({ de: hoje, ate: hoje }, hoje)).toBe("hoje");
    expect(atalhoDoPeriodo({ de: "2026-11-13", ate: hoje }, hoje)).toBe("7-dias");
    expect(atalhoDoPeriodo({ de: "2026-10-21", ate: hoje }, hoje)).toBe("30-dias");
    expect(atalhoDoPeriodo({ de: "2026-11-01", ate: "2026-11-10" }, hoje)).toBe("datas");
    // 7 dias de ontem não é "7 dias": termina antes de hoje
    expect(atalhoDoPeriodo({ de: "2026-11-12", ate: "2026-11-18" }, hoje)).toBe("datas");
  });
});

describe("período anterior (mesma duração, termina no dia antes)", () => {
  it("um dia: o dia anterior", () => {
    expect(periodoAnterior({ de: "2026-11-19", ate: "2026-11-19" })).toEqual({
      de: "2026-11-18",
      ate: "2026-11-18",
    });
  });

  it("7 dias: os 7 dias anteriores", () => {
    expect(periodoAnterior({ de: "2026-11-13", ate: "2026-11-19" })).toEqual({
      de: "2026-11-06",
      ate: "2026-11-12",
    });
  });

  it("atravessa o mês e o ano, e bate com o que o banco devolve (13 e 14/11 -> 11 e 12/11)", () => {
    expect(periodoAnterior({ de: "2026-11-13", ate: "2026-11-14" })).toEqual({
      de: "2026-11-11",
      ate: "2026-11-12",
    });
    expect(periodoAnterior({ de: "2027-01-01", ate: "2027-01-05" })).toEqual({
      de: "2026-12-27",
      ate: "2026-12-31",
    });
  });
});

describe("período no endereço (?de=...&ate=...)", () => {
  const hoje = "2026-11-19";

  it("sem nada: 7 dias, sem aviso", () => {
    const r = lerPeriodoDaUrl({}, hoje);
    expect(r.periodo).toEqual({ de: "2026-11-13", ate: "2026-11-19" });
    expect(r.atalho).toBe("7-dias");
    expect(r.aviso).toBeNull();
  });

  it("datas escolhidas viram o período e acendem 'Escolher datas'", () => {
    const r = lerPeriodoDaUrl({ de: "2026-11-01", ate: "2026-11-10" }, hoje);
    expect(r).toEqual({
      periodo: { de: "2026-11-01", ate: "2026-11-10" },
      atalho: "datas",
      aviso: null,
    });
  });

  it("as datas de um atalho acendem o atalho (o link 'Hoje' é de=ate=hoje)", () => {
    expect(lerPeriodoDaUrl({ de: hoje, ate: hoje }, hoje).atalho).toBe("hoje");
    expect(lerPeriodoDaUrl({ de: "2026-10-21", ate: hoje }, hoje).atalho).toBe("30-dias");
  });

  it("uma data só vale como um dia só", () => {
    expect(lerPeriodoDaUrl({ de: "2026-11-05" }, hoje).periodo).toEqual({
      de: "2026-11-05",
      ate: "2026-11-05",
    });
    expect(lerPeriodoDaUrl({ ate: "2026-11-05" }, hoje).periodo).toEqual({
      de: "2026-11-05",
      ate: "2026-11-05",
    });
  });

  it("datas que não servem usam os 7 dias e avisam (nunca erro seco)", () => {
    for (const params of [
      { de: "ontem", ate: "hoje" },
      { de: "2026-02-30", ate: "2026-03-01" },
      { de: "2026-11-10", ate: "2026-11-01" }, // ao contrário
      { de: "2026-11-10", ate: "2026-11-25" }, // no futuro
      { de: ["2026-11-10", "x"], ate: "lixo" },
    ]) {
      const r = lerPeriodoDaUrl(params, hoje);
      expect(r.periodo, JSON.stringify(params)).toEqual({ de: "2026-11-13", ate: "2026-11-19" });
      expect(r.aviso, JSON.stringify(params)).toContain("7 dias");
    }
  });

  it("mais de 366 dias é recusado com aviso; 366 passa", () => {
    expect(lerPeriodoDaUrl({ de: "2025-01-01", ate: hoje }, hoje).aviso).toContain("366");
    const r = lerPeriodoDaUrl({ de: "2025-11-19", ate: hoje }, hoje);
    expect(diasDoPeriodo(r.periodo)).toBe(366);
    expect(r.aviso).toBeNull();
  });

  it("monta o endereço e o rótulo", () => {
    expect(enderecoDoPeriodo("/dono", { de: "2026-11-13", ate: "2026-11-19" })).toBe(
      "/dono?de=2026-11-13&ate=2026-11-19",
    );
    expect(rotuloDoPeriodo({ de: hoje, ate: hoje }, hoje)).toBe("Hoje (19/11)");
    expect(rotuloDoPeriodo({ de: "2026-11-05", ate: "2026-11-05" }, hoje)).toBe("05/11");
    expect(rotuloDoPeriodo({ de: "2026-11-13", ate: hoje }, hoje)).toBe("13/11 a 19/11");
  });
});
