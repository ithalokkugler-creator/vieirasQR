import { createRequire } from "node:module";
import { join } from "node:path";
import { type Browser, type Locator, type Page } from "@playwright/test";
import { expect } from "./base";
import { semRolagemHorizontal, textosSemContraste } from "./apoio";
import { celularNovo, irPeloMais } from "./gestao-cp3-apoio";
import { pedidoNoCelular } from "./gestao-apoio";
import { pngDeTeste } from "./png";

/**
 * As histórias do checkpoint 4 da etapa 4, compartilhadas pela PRÉVIA (sem Docker, e2e/previa.spec.ts) e
 * pelo Supabase local com Docker (e2e/gestao.spec.ts):
 *
 *   - barra do topo em UMA linha a 1280 x 720 e a 1366 x 768, para funcionário e dono, no pior caso do
 *     dia a dia (pedido novo na fila, pedidos pausados) e na barra simples do /dono;
 *   - acessibilidade e temas das telas novas (S0 com "Só editar", faixa do modo edição, G1, aviso, G2,
 *     Funcionamento, Mesas, as duas folhas de impressão): axe-core (que já está instalado, junto do
 *     eslint-plugin-jsx-a11y que o eslint-config-next traz; não é dependência direta do projeto, então
 *     sem ele o teste só pula a parte do axe), contraste de todo texto, contraste dos controles (3:1),
 *     foco visível e ordem do Tab, texto cortado e rolagem para o lado, e o zoom de 200% na G2.
 */

type Capturar = (page: Page, nome: string) => Promise<unknown>;
const semCaptura: Capturar = async () => {};

const barra = (page: Page) => page.getByRole("navigation", { name: "Principal" });

export const TAMANHOS_DE_TELA = [
  { largura: 1280, altura: 720 },
  { largura: 1366, altura: 768 },
] as const;

// ---------------------------------------------------------------------------------------
// Barra do topo em uma linha
// ---------------------------------------------------------------------------------------

/**
 * A barra tem UMA linha: todos os controles visíveis começam na mesma altura e a barra tem a altura
 * de uma linha de botões (48 px + folga), não de duas.
 */
export async function barraEmUmaLinha(barraDoTopo: Locator, rotulo: string) {
  const medidas = await barraDoTopo.evaluate((el) => {
    const centros: number[] = [];
    const alvos = [...el.querySelectorAll("a, button, [data-testid='estado-conexao'], time")];
    for (const alvo of alvos) {
      const caixa = alvo.getBoundingClientRect();
      if (caixa.width > 0 && caixa.height > 0)
        centros.push(Math.round(caixa.top + caixa.height / 2));
    }
    const caixa = el.getBoundingClientRect();
    return {
      altura: Math.round(caixa.height),
      // uma linha = todos os centros na mesma altura (a hora é mais baixa que os botões)
      desvio: Math.max(...centros) - Math.min(...centros),
      direita: Math.max(...alvos.map((a) => Math.round(a.getBoundingClientRect().right))),
      janela: window.innerWidth,
    };
  });
  expect(medidas.desvio, `${rotulo}: controles em mais de uma linha`).toBeLessThanOrEqual(4);
  // uma linha de botões de 48 px com a folga e a borda: 66 a 74 px (duas linhas dariam 120 ou mais)
  expect(medidas.altura, `${rotulo}: altura da barra`).toBeLessThanOrEqual(80);
  expect(medidas.direita, `${rotulo}: algo passou da borda da janela`).toBeLessThanOrEqual(
    medidas.janela,
  );
  return medidas;
}

async function barraNosDoisTamanhos(page: Page, rotulo: string, capturar: Capturar, nome: string) {
  for (const { largura, altura } of TAMANHOS_DE_TELA) {
    await page.setViewportSize({ width: largura, height: altura });
    await barraEmUmaLinha(page.getByTestId("barra-balcao"), `${rotulo} a ${largura}x${altura}`);
    await capturar(page, `${nome}-${largura}`);
  }
}

/** Garante ordem visual da esquerda para a direita na barra do topo (nav -> relógio -> controles -> conexão/tema/sair). */
async function ordemVisualDaBarra(page: Page, comSom: boolean) {
  const barraTopo = page.getByTestId("barra-balcao");
  const posicoes = await barraTopo.evaluate((el, esperarSom) => {
    const xDe = (seletor: string) => {
      const alvo = el.querySelector(seletor);
      if (!alvo) return null;
      const caixa = alvo.getBoundingClientRect();
      return caixa.width > 0 ? caixa.left : null;
    };
    return {
      nav: xDe("nav"),
      relogio: xDe("time"),
      esgotados: xDe("[data-testid='abrir-esgotados']"),
      pausa: xDe("[data-testid='abrir-pausa'], [data-testid='retomar-pedidos']"),
      som: esperarSom ? xDe("[data-testid='abrir-som']") : undefined,
      conexao: xDe("[data-testid='estado-conexao']"),
      tema: xDe("[data-testid='tema-alternar']"),
      sair: xDe("form button[type='submit']"),
    };
  }, comSom);
  const lista = [
    posicoes.nav,
    posicoes.relogio,
    posicoes.esgotados,
    posicoes.pausa,
    ...(comSom ? [posicoes.som] : []),
    posicoes.conexao,
    posicoes.tema,
    posicoes.sair,
  ];
  expect(lista.every((v) => typeof v === "number")).toBe(true);
  for (let i = 1; i < lista.length; i++) {
    expect(lista[i]!).toBeGreaterThan(lista[i - 1]!);
  }
}

export async function historiaDaBarraEmUmaLinha(opcoes: {
  /** Funcionário com o turno iniciado (sem delegação de cardápio). */
  funcionario: Page;
  /** Dono (entra direto na casca, com ou sem atendimento como balcão). */
  dono: Page;
  browser: Browser;
  base: string;
  mesaUrl: string;
  /** Nome exato de uma bebida disponível (a do pedido que enche a barra). */
  bebida: string;
  capturar?: Capturar;
}) {
  const { funcionario, dono, browser, base, mesaUrl, bebida } = opcoes;
  const capturar = opcoes.capturar ?? semCaptura;

  // ---- dia calmo: só o trabalho do dia a dia na barra; o que é do dono fica no "Mais" -------------
  await barraNosDoisTamanhos(funcionario, "funcionário", capturar, "barra-funcionario");
  await barraNosDoisTamanhos(dono, "dono", capturar, "barra-dono");
  await expect(barra(funcionario).getByRole("link")).toHaveText(["Pedidos", "Mesas", "Histórico"]);
  await expect(barra(dono).getByRole("link")).toHaveText([
    "Pedidos",
    "Mesas",
    "Cardápio",
    "Histórico",
  ]);
  await expect(funcionario.getByTestId("abrir-mais")).toHaveCount(0);
  await expect(funcionario.getByTestId("abrir-som")).toBeVisible();
  await ordemVisualDaBarra(funcionario, true);
  const donoJaAtendendo = (await dono.getByTestId("abrir-som").count()) > 0;
  await ordemVisualDaBarra(dono, donoJaAtendendo);

  // o "Mais" do dono: tudo o que é dele, e todos os itens são links normais (nada de "em breve")
  await dono.getByTestId("abrir-mais").click();
  const menu = dono.getByTestId("menu-mais");
  await expect(menu.getByRole("link")).toHaveText([
    "Estatísticas",
    "Mesas e QR",
    "Funcionamento",
    "Equipe",
    "Configurações",
  ]);
  await expect(menu.getByTestId("item-em-breve")).toHaveCount(0);
  await expect(dono.getByTestId("abrir-mais")).toHaveAttribute("aria-expanded", "true");
  await capturar(dono, "barra-dono-mais");
  // aberto, o menu não empurra nada: a barra continua com uma linha
  expect((await dono.getByTestId("barra-balcao").boundingBox())!.height).toBeLessThanOrEqual(80);
  await dono.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(dono.getByTestId("abrir-mais")).toBeFocused();

  // ---- pior caso do dia a dia: pedido novo (selo no "Pedidos") e pedidos pausados ----------------
  let assumiuAqui = false;
  if (!donoJaAtendendo) {
    await barra(dono)
      .getByRole("link", { name: /^Pedidos/ })
      .click();
    await dono.getByTestId("abrir-assumir-balcao").click();
    await expect(dono.getByTestId("folha-assumir-balcao")).toBeVisible();
    await dono.getByTestId("confirmar-assumir-balcao").click();
    await expect(dono.getByTestId("abrir-som")).toBeVisible();
    assumiuAqui = true;
    await ordemVisualDaBarra(dono, true);
  }

  const { contexto, telefone } = await celularNovo(browser, base);
  try {
    await pedidoNoCelular(telefone, mesaUrl, bebida);
    for (const [rotulo, page] of [
      ["funcionário", funcionario],
      ["dono", dono],
    ] as const) {
      await expect(page.getByTestId("contador-pedidos")).toHaveText("1", { timeout: 20_000 });
      // o nome do item ("Pedidos 1 novo") começa pelo texto que se vê, e o axe não acha nada na barra com o selo
      await expect(barra(page).getByRole("link", { name: /^Pedidos 1 novo$/ })).toBeVisible();
      await semViolacoesDoAxe(
        page,
        `${rotulo} com pedido novo na barra`,
        "[data-testid=barra-balcao]",
      );
      await barraNosDoisTamanhos(
        page,
        `${rotulo} com pedido novo`,
        capturar,
        `barra-${rotulo}-pedido`,
      );
    }

    // o pior caso de todos: pedido novo + pedidos pausados ("Retomar") + som em silêncio ("Som · 5 min")
    await dono.getByTestId("abrir-pausa").click();
    await dono.getByTestId("pausar-10").click();
    await expect(dono.getByTestId("retomar-pedidos")).toBeVisible();
    try {
      await barraNosDoisTamanhos(dono, "dono com pedidos pausados", capturar, "barra-dono-pausado");
      await dono.getByTestId("abrir-som").click();
      await dono.getByTestId("silenciar-5").click();
      await expect(dono.getByTestId("estado-som")).toContainText("volta em 5 min");
      try {
        await barraNosDoisTamanhos(
          dono,
          "dono com pedido novo, pausa e som em silêncio",
          capturar,
          "barra-dono-pior-caso",
        );
      } finally {
        await dono.getByTestId("abrir-som").click();
        await dono.getByTestId("voltar-som").click();
        await expect(dono.getByTestId("estado-som")).toHaveText("Som ligado");
      }
    } finally {
      await dono.getByTestId("retomar-pedidos").click();
      await expect(dono.getByTestId("abrir-pausa")).toBeVisible();
    }
  } finally {
    await contexto.close();
    if (assumiuAqui) {
      await dono.getByTestId("parar-de-atender").click();
      await expect(dono.getByTestId("abrir-som")).toHaveCount(0);
    }
  }

  // ---- a barra simples do /dono (fora da casca do balcão) também é uma linha ----------------------
  await dono.setViewportSize({ width: 1280, height: 720 });
  await dono.goto("/dono");
  const cabecalho = dono.locator("header").first();
  await expect(cabecalho.getByRole("button", { name: "Mais" })).toBeVisible();
  for (const { largura, altura } of TAMANHOS_DE_TELA) {
    await dono.setViewportSize({ width: largura, height: altura });
    await barraEmUmaLinha(cabecalho, `/dono a ${largura}x${altura}`);
  }
  await cabecalho.getByRole("button", { name: "Mais" }).click();
  await expect(dono.getByTestId("menu-mais").getByRole("link")).toHaveText([
    "Estatísticas",
    "Mesas e QR",
    "Funcionamento",
    "Equipe",
    "Configurações",
  ]);
  await expect(
    dono.getByTestId("menu-mais").getByRole("link", { name: "Estatísticas" }),
  ).toHaveAttribute("aria-current", "page");
}

// ---------------------------------------------------------------------------------------
// Acessibilidade e temas das telas novas
// ---------------------------------------------------------------------------------------

function caminhoDoAxe(): string | null {
  try {
    return createRequire(join(process.cwd(), "package.json")).resolve("axe-core/axe.min.js");
  } catch {
    return null;
  }
}

let avisouSemAxe = false;

/** Roda o axe-core na página (WCAG 2.0, 2.1 e 2.2 A e AA, mais as boas práticas) e exige zero violações. */
/** `so` limita a checagem a um pedaço da página (o seletor); sem ele vale a página inteira. */
export async function semViolacoesDoAxe(page: Page, rotulo: string, so?: string) {
  const caminho = caminhoDoAxe();
  if (!caminho) {
    if (!avisouSemAxe) console.warn("[a11y] axe-core não encontrado: parte do axe pulada.");
    avisouSemAxe = true;
    return;
  }
  if (!(await page.evaluate(() => "axe" in window))) await page.addScriptTag({ path: caminho });
  const violacoes = await page.evaluate(async (seletor) => {
    const axe = (
      window as unknown as {
        axe: {
          run: (
            c: Document | Element,
            o: object,
          ) => Promise<{
            violations: { id: string; help: string; nodes: { target: unknown[] }[] }[];
          }>;
        };
      }
    ).axe;
    const resultado = await axe.run((seletor && document.querySelector(seletor)) || document, {
      runOnly: {
        type: "tag",
        values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"],
      },
    });
    return resultado.violations.map((v) => ({
      regra: v.id,
      ajuda: v.help,
      onde: v.nodes.slice(0, 3).map((n) => n.target.join(" ")),
    }));
  }, so);
  expect(violacoes, `axe em "${rotulo}"`).toEqual([]);
}

/** Texto que o CSS corta de fato (overflow escondido com o conteúdo maior que a caixa). */
export async function textoCortado(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const cortados: string[] = [];
    for (const el of document.body.querySelectorAll("*")) {
      const estilo = getComputedStyle(el);
      const caixa = el.getBoundingClientRect();
      if (caixa.width < 2 || caixa.height < 2 || estilo.display === "none") continue;
      if (el.closest("[inert], [aria-hidden='true'], .sr-only")) continue;
      const escondeX = ["hidden", "clip"].includes(estilo.overflowX);
      const temTexto = [...el.childNodes].some(
        (n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim() !== "",
      );
      if (!temTexto) continue;
      if (escondeX && el.scrollWidth > el.clientWidth + 1) {
        cortados.push(`${el.tagName.toLowerCase()}: ${(el.textContent ?? "").trim().slice(0, 40)}`);
      }
      if (estilo.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1) {
        cortados.push(`reticências em ${(el.textContent ?? "").trim().slice(0, 40)}`);
      }
    }
    return cortados;
  });
}

/** Razão de contraste (WCAG) entre duas cores de uma parte do elemento e o fundo que aparece atrás. */
export async function razaoDeContraste(
  alvo: Locator,
  parte: "texto" | "borda-da-trilha" | "bolinha-na-trilha" | "trilha-no-fundo",
): Promise<number> {
  return alvo.evaluate((el, qual) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const rgba = (css: string): number[] => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = "#000";
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      return [d[0], d[1], d[2], d[3] / 255];
    };
    const sobre = (cima: number[], baixo: number[]) => {
      const a = cima[3] + baixo[3] * (1 - cima[3]);
      const mix = (i: number) =>
        (cima[i] * cima[3] + baixo[i] * baixo[3] * (1 - cima[3])) / (a || 1);
      return [mix(0), mix(1), mix(2), a];
    };
    const fundoDe = (no: Element | null): number[] => {
      const camadas: number[][] = [];
      for (let n = no; n; n = n.parentElement) {
        const c = rgba(getComputedStyle(n).backgroundColor);
        if (c[3] > 0) camadas.push(c);
        if (c[3] === 1) break;
      }
      let fundo = rgba(getComputedStyle(document.body).backgroundColor);
      if (fundo[3] < 1) fundo = sobre(fundo, [255, 255, 255, 1]);
      for (const camada of camadas.reverse()) fundo = sobre(camada, fundo);
      return fundo;
    };
    const luz = (c: number[]) => {
      const f = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
    };
    const razao = (a: number[], b: number[]) => {
      const [x, y] = [luz(a), luz(b)];
      return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    };

    if (qual === "texto") {
      const fundo = fundoDe(el);
      return razao(sobre(rgba(getComputedStyle(el).color), fundo), fundo);
    }
    // o interruptor: <button> > span[aria-hidden] (trilha) > span (bolinha)
    const trilha = el.querySelector("span[aria-hidden='true']") as HTMLElement;
    const bolinha = trilha.firstElementChild as HTMLElement;
    const atras = fundoDe(el); // o que aparece atrás do interruptor
    const preenchimento = sobre(rgba(getComputedStyle(trilha).backgroundColor), atras);
    if (qual === "borda-da-trilha") {
      return razao(sobre(rgba(getComputedStyle(trilha).borderTopColor), atras), atras);
    }
    if (qual === "trilha-no-fundo") return razao(preenchimento, atras);
    return razao(
      sobre(rgba(getComputedStyle(bolinha).backgroundColor), preenchimento),
      preenchimento,
    );
  }, parte);
}

/**
 * Troca o tema do sistema e espera as transições de cor acabarem: medir contraste no meio de uma
 * transição de 150 ms daria cores que ninguém vê (falso erro).
 */
async function trocarDeTema(page: Page, esquema: "light" | "dark") {
  await page.emulateMedia({ colorScheme: esquema });
  await esperarAnimacoes(page);
}

/** Espera as transições e entradas (painel que desliza) acabarem; as animações sem fim não contam. */
async function esperarAnimacoes(page: Page) {
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity),
  );
}

/** Um conjunto de verificações automáticas da tela aberta, com o nome da tela na mensagem de erro. */
async function auditar(page: Page, rotulo: string) {
  await semViolacoesDoAxe(page, rotulo);
  expect(await textosSemContraste(page), `contraste de texto em "${rotulo}"`).toEqual([]);
  expect(await textoCortado(page), `texto cortado em "${rotulo}"`).toEqual([]);
  await semRolagemHorizontal(page);
}

type Parada = {
  nome: string;
  contorno: string;
  largura: number;
  naJanela: boolean;
  ordemPositiva: boolean;
};

/** Percorre a tela com o Tab, a partir do primeiro link da barra, e anota cada parada. */
export async function percorrerComTab(page: Page, maximo = 90): Promise<Parada[]> {
  await barra(page).getByRole("link").first().focus();
  const paradas: Parada[] = [];
  for (let i = 0; i < maximo; i++) {
    await page.keyboard.press("Tab");
    const parada = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      const estilo = getComputedStyle(el);
      const caixa = el.getBoundingClientRect();
      const nome = (el.getAttribute("aria-label") ?? el.textContent ?? "")
        .trim()
        .replace(/\s+/g, " ");
      return {
        nome: nome.slice(0, 60),
        contorno: estilo.outlineStyle,
        largura: Number.parseFloat(estilo.outlineWidth),
        naJanela:
          caixa.top >= 0 &&
          caixa.left >= 0 &&
          caixa.bottom <= innerHeight &&
          caixa.right <= innerWidth,
        ordemPositiva: Number(el.getAttribute("tabindex") ?? 0) > 0,
        corpo: el === document.body,
        // o botão do Next em `next dev` (só existe na prévia, não no build de produção)
        ferramentaDoNext: el.tagName === "NEXTJS-PORTAL",
      };
    });
    if (parada.ferramentaDoNext) continue;
    if (parada.corpo || /^Pedidos/.test(parada.nome)) break; // deu a volta
    paradas.push(parada);
  }
  return paradas;
}

export async function historiaDaAcessibilidade(opcoes: {
  /** Dono logado, já dentro da casca do balcão (sem S0) na tela Cardápio. */
  dono: Page;
  /** Funcionário parado na S0 ("Iniciar turno") para auditar a S0 também (opcional). */
  funcionarioS0?: Page;
  capturar?: Capturar;
}) {
  const { dono, funcionarioS0 } = opcoes;
  const capturar = opcoes.capturar ?? semCaptura;
  await dono.setViewportSize({ width: 1280, height: 720 });

  // ---- S0 do funcionário (opcional) --------------------------------------------------------------
  if (funcionarioS0) {
    await funcionarioS0.setViewportSize({ width: 1280, height: 720 });
    await expect(funcionarioS0.getByTestId("iniciar-turno")).toBeVisible();
    for (const esquema of ["light", "dark"] as const) {
      await trocarDeTema(funcionarioS0, esquema);
      await auditar(funcionarioS0, `S0 (${esquema})`);
      await capturar(funcionarioS0, `a11y-s0-${esquema}`);
    }
    const iniciar = funcionarioS0.getByTestId("iniciar-turno");
    for (
      let i = 0;
      i < 20 && !(await iniciar.evaluate((el) => el === document.activeElement));
      i++
    ) {
      await funcionarioS0.keyboard.press("Tab");
    }
    await expect(iniciar).toBeFocused();
    expect(await iniciar.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
    await funcionarioS0.emulateMedia({ colorScheme: null });
  }

  // ---- Dono entra direto na G1 (sem S0) ---------------------------------------------------------
  await expect(dono.getByTestId("iniciar-turno")).toHaveCount(0);
  if (!new URL(dono.url()).pathname.startsWith("/gestao/cardapio")) {
    await barra(dono).getByRole("link", { name: "Cardápio" }).click();
  }
  await expect(dono.getByTestId("tela-cardapio")).toBeVisible();

  // ---- ordem do Tab e foco visível na G1 (uma vez só: não muda com o tema) -------------------------
  const paradas = await percorrerComTab(dono);
  const nomes = paradas.map((p) => p.nome);
  const donoAtendendo = (await dono.getByTestId("abrir-som").count()) > 0;
  const primeiras = [
    /^Mesas/,
    /^Cardápio/,
    /^Histórico/,
    /^Mais/,
    /^Esgotados/,
    /^Pausar/,
    ...(donoAtendendo ? [/^Som/] : []),
    /^Tema/,
    /^Sair/,
  ];
  primeiras.forEach((padrao, i) => expect(nomes[i], `parada ${i + 1} do Tab`).toMatch(padrao));
  const inicioConteudo = primeiras.length;
  // depois: faixa (quando visível), categorias (esquerda), aviso, impressão, e lista de bebidas (direita)
  const posicao = (padrao: RegExp) => nomes.findIndex((n) => padrao.test(n));
  expect(posicao(/^\+ Nova categoria/)).toBeGreaterThanOrEqual(inicioConteudo);
  expect(posicao(/^AVISO NO CARDÁPIO/)).toBeGreaterThan(posicao(/^\+ Nova categoria/));
  expect(posicao(/^Imprimir cardápio/)).toBeGreaterThan(posicao(/^AVISO NO CARDÁPIO/));
  expect(posicao(/^\+ Nova bebida/)).toBeGreaterThan(posicao(/^Imprimir cardápio/));
  expect(posicao(/^Disponível: /)).toBeGreaterThan(posicao(/^\+ Nova bebida/));
  for (const parada of paradas) {
    expect(parada.contorno, `foco visível em "${parada.nome}"`).toBe("solid");
    expect(parada.largura, `espessura do foco em "${parada.nome}"`).toBeGreaterThanOrEqual(2);
    expect(parada.naJanela, `"${parada.nome}" fora da janela quando recebe o foco`).toBe(true);
    expect(parada.ordemPositiva, `tabindex positivo em "${parada.nome}"`).toBe(false);
  }

  // ---- cada tela, em claro e em escuro ---------------------------------------------------------------
  for (const esquema of ["light", "dark"] as const) {
    await trocarDeTema(dono, esquema);
    const rotulo = (tela: string) => `${tela} (${esquema})`;

    // G1 (com faixa de balcão offline quando não há turno ativo)
    await barra(dono).getByRole("link", { name: "Cardápio" }).click();
    await expect(dono.getByTestId("tela-cardapio")).toBeVisible();
    const faixaOffline = dono.getByTestId("faixa-balcao-offline");
    if ((await faixaOffline.count()) > 0 && (await faixaOffline.isVisible())) {
      expect(
        await razaoDeContraste(faixaOffline.locator("span").first(), "texto"),
        "texto da faixa balcão offline",
      ).toBeGreaterThanOrEqual(4.5);
    }
    await auditar(dono, rotulo("G1"));
    await capturar(dono, `a11y-g1-${esquema}`);

    // selo "sem foto" (laranja) e interruptor ligado: contraste do texto e dos controles (3:1)
    const selo = dono.getByTestId("selo-sem-foto").first();
    await expect(selo).toBeVisible();
    expect(await razaoDeContraste(selo, "texto"), 'selo "sem foto"').toBeGreaterThanOrEqual(4.5);
    const interruptor = dono.getByTestId("interruptor-disponivel").first();
    await expect(interruptor).toHaveAttribute("aria-checked", "true");
    expect(await razaoDeContraste(interruptor, "texto"), "Disponível").toBeGreaterThanOrEqual(4.5);
    expect(
      await razaoDeContraste(interruptor, "trilha-no-fundo"),
      "trilha ligada",
    ).toBeGreaterThanOrEqual(3);
    expect(
      await razaoDeContraste(interruptor, "bolinha-na-trilha"),
      "bolinha ligada",
    ).toBeGreaterThanOrEqual(3);

    // ESGOTADO: palavra vermelha, trilha neutra com borda e bolinha a 3:1 (e volta ao normal no fim)
    await interruptor.click();
    await expect(interruptor).toHaveAttribute("aria-checked", "false");
    await expect(dono.getByTestId("estado-da-linha").first()).toHaveText("Salvo");
    await expect(interruptor).toContainText("ESGOTADO");
    expect(await razaoDeContraste(interruptor, "texto"), "palavra ESGOTADO").toBeGreaterThanOrEqual(
      4.5,
    );
    expect(
      await razaoDeContraste(interruptor, "borda-da-trilha"),
      "borda da trilha desligada",
    ).toBeGreaterThanOrEqual(3);
    expect(
      await razaoDeContraste(interruptor, "bolinha-na-trilha"),
      "bolinha desligada",
    ).toBeGreaterThanOrEqual(3);
    await expect(dono.getByTestId("abrir-esgotados")).toHaveAccessibleName("Esgotados 1");
    await auditar(dono, rotulo("G1 com uma bebida ESGOTADA"));
    await capturar(dono, `a11y-g1-esgotado-${esquema}`);
    await interruptor.click();
    await expect(interruptor).toHaveAttribute("aria-checked", "true");
    await expect(dono.getByTestId("estado-da-linha").first()).toHaveText("Salvo");

    // aviso aberto
    await dono.getByTestId("abrir-aviso").click();
    await expect(dono.getByTestId("campo-aviso")).toBeVisible();
    await auditar(dono, rotulo("G1 com o aviso aberto"));
    await capturar(dono, `a11y-aviso-${esquema}`);
    await dono.getByTestId("abrir-aviso").click();

    // folha "Nova categoria"
    await dono.getByTestId("nova-categoria").click();
    await expect(dono.getByTestId("folha-categoria")).toBeVisible();
    await auditar(dono, rotulo("folha Nova categoria"));
    await dono.keyboard.press("Escape");
    await expect(dono.getByTestId("folha-categoria")).toBeHidden();

    // G2: bebida existente, e bebida nova com os erros dos campos
    await dono.getByTestId("editar-bebida").first().click();
    await expect(dono.getByTestId("editor-bebida")).toBeVisible();
    await auditar(dono, rotulo("G2 editar bebida"));
    await capturar(dono, `a11y-g2-${esquema}`);
    await dono.keyboard.press("Escape");
    await expect(dono.getByTestId("editor-bebida")).toBeHidden();
    await dono.getByTestId("nova-bebida").click();
    await expect(dono.getByTestId("editor-bebida")).toBeVisible();
    await dono.getByTestId("salvar-bebida").click();
    await expect(dono.getByTestId("editor-bebida").getByRole("alert").first()).toBeVisible();
    await auditar(dono, rotulo("G2 nova bebida com erros"));

    // a foto: o recorte aberto, a foto pronta e a pergunta "Sair sem salvar?" (nada é gravado)
    await dono
      .getByTestId("escolher-foto")
      .setInputFiles({ name: "cerveja.png", mimeType: "image/png", buffer: pngDeTeste() });
    await expect(dono.getByTestId("recorte-canvas")).toBeVisible();
    await auditar(dono, rotulo("G2 com o recorte da foto"));
    await capturar(dono, `a11y-g2-recorte-${esquema}`);
    await dono.getByTestId("usar-esta-foto").click();
    await expect(dono.getByTestId("foto-pronta")).toBeVisible();
    await auditar(dono, rotulo("G2 com a foto pronta"));
    await dono.getByTestId("editor-bebida").getByRole("button", { name: "Cancelar" }).click();
    await expect(dono.getByTestId("confirmar-saida")).toBeVisible();
    await auditar(dono, rotulo("folha Sair sem salvar?"));
    await dono.getByTestId("confirmar-saida-confirmar").click();
    await expect(dono.getByTestId("editor-bebida")).toBeHidden();

    // "Ver como o cliente vê"
    await dono.getByTestId("ver-como-cliente").click();
    await expect(dono.getByTestId("folha-como-o-cliente-ve")).toBeVisible();
    await expect(
      dono.frameLocator('[data-testid="moldura-iframe"]').locator("article").first(),
    ).toBeVisible({ timeout: 30_000 });
    await auditar(dono, rotulo("folha Como o cliente vê"));
    await dono
      .getByTestId("folha-como-o-cliente-ve")
      .getByRole("button", { name: "Fechar" })
      .click();
    await expect(dono.getByTestId("folha-como-o-cliente-ve")).toBeHidden();

    // Funcionamento (pelo Mais), com a grade dos horários
    await irPeloMais(dono, "Funcionamento");
    await expect(dono.getByTestId("tela-funcionamento")).toBeVisible();
    await auditar(dono, rotulo("Funcionamento"));
    const livre = dono.getByTestId("horario-livre");
    const modoInicial = await livre.isChecked();
    await dono.getByTestId("horario-horarios").check();
    await expect(dono.getByTestId("dias-da-semana")).toBeVisible();
    await auditar(dono, rotulo("Funcionamento com os horários por dia"));
    await capturar(dono, `a11y-funcionamento-${esquema}`);
    if (modoInicial) await livre.check(); // volta ao que estava (nada foi salvo)

    // Mesas, com a confirmação do novo QR
    await irPeloMais(dono, "Mesas e QR");
    await expect(dono.getByTestId("tela-mesas-da-gestao")).toBeVisible();
    await auditar(dono, rotulo("Mesas"));
    await capturar(dono, `a11y-mesas-${esquema}`);
    await dono.getByTestId("gerar-novo-qr").first().click();
    await expect(dono.getByTestId("confirmar-novo-qr")).toBeVisible();
    await auditar(dono, rotulo("Mesas, confirmação do novo QR"));
    await dono.getByTestId("confirmar-novo-qr-voltar").click();
    await expect(dono.getByTestId("confirmar-novo-qr")).toBeHidden();
  }

  // ---- a G2 com zoom de 200% (1280 x 720 de tela = 640 x 360 de página) -----------------------------
  await trocarDeTema(dono, "light");
  await barra(dono).getByRole("link", { name: "Cardápio" }).click();
  await expect(dono.getByTestId("tela-cardapio")).toBeVisible();
  await dono.getByTestId("editar-bebida").first().click();
  const editor = dono.getByTestId("editor-bebida");
  await expect(editor).toBeVisible();
  await dono.setViewportSize({ width: 640, height: 360 });
  await esperarAnimacoes(dono);
  await semRolagemHorizontal(dono);
  expect(await textoCortado(dono), "texto cortado na G2 a 200%").toEqual([]);
  const corpoDoEditor = await editor.evaluate((el) => {
    const rolavel = [...el.querySelectorAll("*")].find((e) => {
      const estilo = getComputedStyle(e);
      return /(auto|scroll)/.test(estilo.overflowY) && e.scrollHeight > e.clientHeight;
    });
    const caixa = el.getBoundingClientRect();
    return {
      rola: Boolean(rolavel),
      esquerda: caixa.left,
      direita: caixa.right,
      largura: innerWidth,
    };
  });
  expect(corpoDoEditor.rola, "o corpo do editor rola quando falta altura").toBe(true);
  expect(corpoDoEditor.esquerda).toBeGreaterThanOrEqual(0);
  expect(corpoDoEditor.direita).toBeLessThanOrEqual(corpoDoEditor.largura);
  // Salvar e Cancelar continuam à vista (rodapé fixo) e funcionam por teclado
  for (const nome of ["Salvar", "Cancelar", "Apagar bebida"]) {
    const botao = editor.getByRole("button", { name: nome });
    await botao.scrollIntoViewIfNeeded();
    await expect(botao).toBeInViewport({ ratio: 1 });
  }
  await capturar(dono, "a11y-g2-zoom-200");
  await dono.setViewportSize({ width: 1280, height: 720 });
  await dono.keyboard.press("Escape");
  await expect(editor).toBeHidden();
  await dono.emulateMedia({ colorScheme: null });
}

/** As duas folhas de impressão (fora da casca do balcão), em claro e escuro: a tela é a da pré-visualização. */
export async function historiaDaAcessibilidadeDasFolhas(dono: Page) {
  await dono.setViewportSize({ width: 1280, height: 720 });
  for (const esquema of ["light", "dark"] as const) {
    await trocarDeTema(dono, esquema);
    await dono.goto("/gestao/mesas/qr");
    await expect(dono.getByTestId("folha-do-qr").first()).toBeVisible();
    await semViolacoesDoAxe(dono, `folha de QR (${esquema})`);
    await dono.goto("/gestao/cardapio/imprimir");
    await expect(dono.getByTestId("cardapio-impresso")).toBeVisible();
    await semViolacoesDoAxe(dono, `cardápio impresso (${esquema})`);
  }
  await dono.emulateMedia({ colorScheme: null });
}
