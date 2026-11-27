import { describe, expect, it } from "vitest";
import { activeHref, maisItemsFor, navItemsFor } from "./painel-nav";

describe("navItemsFor", () => {
  it("para o dono (e padrão), mostra o trabalho do dia a dia com Cardápio", () => {
    expect(navItemsFor().map((i) => i.label)).toEqual([
      "Pedidos",
      "Mesas",
      "Cardápio",
      "Histórico",
    ]);
    expect(
      navItemsFor("owner", { canManageMenu: false, canManageTablesQr: false }).map((i) => i.label),
    ).toEqual(["Pedidos", "Mesas", "Cardápio", "Histórico"]);
  });

  it("os quatro itens da barra do dono têm página", () => {
    expect(navItemsFor("owner").map((i) => [i.href, i.available])).toEqual([
      ["/balcao", true],
      ["/balcao/mesas", true],
      ["/gestao/cardapio", true],
      ["/balcao/historico", true],
    ]);
  });

  it("funcionário sem delegação vê apenas Pedidos, Mesas e Histórico", () => {
    expect(navItemsFor("staff").map((i) => [i.label, i.href, i.available])).toEqual([
      ["Pedidos", "/balcao", true],
      ["Mesas", "/balcao/mesas", true],
      ["Histórico", "/balcao/historico", true],
    ]);
  });

  it("funcionário com delegações vê Cardápio e/ou Mesas e QR dinamicamente", () => {
    expect(navItemsFor("staff", { canManageMenu: true }).map((i) => i.label)).toEqual([
      "Pedidos",
      "Mesas",
      "Cardápio",
      "Histórico",
    ]);
    expect(
      navItemsFor("staff", { canManageTablesQr: true }).map((i) => [i.label, i.href, i.available]),
    ).toEqual([
      ["Pedidos", "/balcao", true],
      ["Mesas", "/balcao/mesas", true],
      ["Histórico", "/balcao/historico", true],
      ["Mesas e QR", "/gestao/mesas", true],
    ]);
    expect(
      navItemsFor("staff", { canManageMenu: true, canManageTablesQr: true }).map((i) => i.label),
    ).toEqual(["Pedidos", "Mesas", "Cardápio", "Histórico", "Mesas e QR"]);
  });
});

describe("maisItemsFor", () => {
  it("o funcionário não tem o menu Mais", () => {
    expect(maisItemsFor("staff")).toEqual([]);
  });

  it('o dono leva ao Mais tudo o que é dele, e todos os itens têm página (nenhum "em breve")', () => {
    expect(maisItemsFor("owner").map((i) => [i.label, i.href, i.available])).toEqual([
      ["Estatísticas", "/dono", true],
      ["Mesas e QR", "/gestao/mesas", true],
      ["Funcionamento", "/gestao/funcionamento", true],
      ["Equipe", "/dono/equipe", true],
      ["Configurações", "/dono/configuracoes", true],
    ]);
  });

  it("nada que a barra mostra se repete no Mais", () => {
    const naBarra = new Set(navItemsFor().map((i) => i.href));
    for (const item of maisItemsFor("owner")) expect(naBarra.has(item.href)).toBe(false);
  });
});

describe("activeHref", () => {
  const items = [...navItemsFor(), ...maisItemsFor("owner")];

  it("escolhe o prefixo mais longo", () => {
    expect(activeHref("/balcao", items)).toBe("/balcao");
    expect(activeHref("/balcao/mesas", items)).toBe("/balcao/mesas");
    expect(activeHref("/balcao/mesas/12", items)).toBe("/balcao/mesas");
    expect(activeHref("/dono", items)).toBe("/dono");
    expect(activeHref("/dono/equipe", items)).toBe("/dono/equipe");
    expect(activeHref("/dono/configuracoes", items)).toBe("/dono/configuracoes");
    expect(activeHref("/gestao/cardapio", items)).toBe("/gestao/cardapio");
    expect(activeHref("/gestao/mesas/qr", items)).toBe("/gestao/mesas");
  });

  it("não confunde prefixos parecidos e devolve nulo se nada combina", () => {
    expect(activeHref("/balcaozinho", items)).toBeNull();
    expect(activeHref("/outra", items)).toBeNull();
  });

  it("marca Mesas e QR na barra do funcionário delegado", () => {
    const staffItems = navItemsFor("staff", { canManageTablesQr: true });
    expect(activeHref("/gestao/mesas", staffItems)).toBe("/gestao/mesas");
    expect(activeHref("/gestao/mesas/qr", staffItems)).toBe("/gestao/mesas");
  });
});
