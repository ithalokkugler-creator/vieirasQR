import { writeFileSync } from "node:fs";
import { devices, type Browser, type Page } from "@playwright/test";
import jsQR from "jsqr";
import { expect } from "./base";
import { pedidoNoCelular } from "./gestao-apoio";

/**
 * As histórias do checkpoint 3 da etapa 4, compartilhadas pela PRÉVIA (sem Docker, e2e/previa.spec.ts) e
 * pelo Supabase local com Docker (e2e/gestao.spec.ts), para as duas provas serem as mesmas:
 *
 *   - aviso no cardápio (G5): o funcionário edita, liga e desliga, e o celular acompanha;
 *   - funcionamento (G5, dono): "Aceitar pedidos pelo celular" e o horário por dia da semana;
 *   - mesas (G3, dono): nova mesa, lugares, novo QR (o antigo vira "Não reconhecemos este código"),
 *     desativar, e a recusa clara quando há pedido aberto;
 *   - impressão (G4 e "Imprimir cardápio"): tamanhos reais em milímetros, QR que decodifica para o
 *     endereço da mesa, preto no branco, PDF de verdade.
 *
 * Cada história recebe a página do balcão/dono JÁ com o turno iniciado e a casca do balcão aberta.
 */

type Capturar = (page: Page, nome: string) => Promise<unknown>;
const semCaptura: Capturar = async () => {};

const barra = (page: Page) => page.getByRole("navigation", { name: "Principal" });

export async function celularNovo(browser: Browser, base: string) {
  const contexto = await browser.newContext({
    ...devices["Pixel 7"],
    baseURL: base,
    locale: "pt-BR",
  });
  return { contexto, telefone: await contexto.newPage() };
}

/** Abre o cardápio da mesa no celular e espera ele ficar vivo (hidratado). */
export async function abrirCardapioNoCelular(telefone: Page, mesaUrl: string) {
  await telefone.goto(mesaUrl);
  await telefone
    .locator('[data-tela="cardapio"][data-hidratado="true"]')
    .waitFor({ state: "attached" });
}

/** Vai a uma tela do dono pelo menu "Mais" (a casca do balcão e o turno seguem vivos). */
export async function irPeloMais(dono: Page, item: "Mesas e QR" | "Funcionamento") {
  await dono.getByTestId("abrir-mais").click();
  await dono.getByTestId("menu-mais").getByRole("link", { name: item }).click();
}

const DIAS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

// ---------------------------------------------------------------------------------------
// Aviso no cardápio (todo funcionário)
// ---------------------------------------------------------------------------------------
export async function historiaDoAviso(opcoes: {
  /** Funcionário com o turno iniciado. */
  page: Page;
  browser: Browser;
  base: string;
  mesaUrl: string;
  capturar?: Capturar;
}) {
  const { page, browser, base, mesaUrl } = opcoes;
  const capturar = opcoes.capturar ?? semCaptura;
  const TEXTO = "Happy hour até 19h";

  await barra(page).getByRole("link", { name: "Cardápio" }).click();
  await expect(page.getByTestId("tela-cardapio")).toBeVisible();
  const bloco = page.getByTestId("bloco-do-aviso");
  await page.getByTestId("abrir-aviso").click();
  const campo = page.getByTestId("campo-aviso");
  const estado = page.getByTestId("estado-do-aviso");
  const salvar = page.getByTestId("salvar-aviso");
  const interruptor = page.getByTestId("interruptor-aviso");

  // começa limpo
  await expect(page.getByTestId("resumo-do-aviso")).toHaveText("Nenhum aviso.");
  await expect(salvar).toBeDisabled();
  await expect(interruptor).toHaveAttribute("aria-checked", "false");

  // ligar sem texto: o banco recusa, em frase simples
  await interruptor.click();
  await expect(interruptor).toHaveAttribute("aria-checked", "true");
  await salvar.click();
  await expect(estado).toHaveText("Escreva o aviso antes de ligar.");

  // contador e limite de 80 caracteres
  await campo.fill("x".repeat(81));
  await expect(page.getByTestId("contador-do-aviso")).toHaveText("81 de 80");
  await salvar.click();
  await expect(estado).toHaveText("O aviso aceita até 80 caracteres.");
  await campo.fill(TEXTO);
  await expect(page.getByTestId("contador-do-aviso")).toHaveText(`${[...TEXTO].length} de 80`);
  await expect(estado).toHaveText("Ainda não salvo.");

  // salvar ligado: o celular mostra o aviso no topo, assim que o servidor grava
  const { contexto, telefone } = await celularNovo(browser, base);
  try {
    await abrirCardapioNoCelular(telefone, mesaUrl);
    await expect(telefone.getByText(TEXTO)).toHaveCount(0);

    await salvar.click();
    await expect(estado).toHaveText("Aviso ligado no cardápio.");
    await expect(page.getByTestId("resumo-do-aviso")).toHaveText(`Mostrando: “${TEXTO}”`);
    await expect(salvar).toBeDisabled();
    await capturar(page, "g1-aviso");
    await abrirCardapioNoCelular(telefone, mesaUrl);
    await expect(telefone.getByText(TEXTO)).toBeVisible();
    // o aviso fica ANTES da lista de bebidas (no topo do cardápio)
    const aviso = await telefone.getByText(TEXTO).boundingBox();
    const primeiraBebida = await telefone.locator("article").first().boundingBox();
    expect(aviso!.y).toBeLessThan(primeiraBebida!.y);

    // esconder: o texto fica guardado, o cliente deixa de ver
    await interruptor.click();
    await expect(interruptor).toHaveAttribute("aria-checked", "false");
    await salvar.click();
    await expect(estado).toHaveText("Aviso salvo, mas escondido do cardápio.");
    await expect(page.getByTestId("resumo-do-aviso")).toHaveText(`Escondido: “${TEXTO}”`);
    await abrirCardapioNoCelular(telefone, mesaUrl);
    await expect(telefone.getByText(TEXTO)).toHaveCount(0);

    // o texto continua no campo (o balcão não perde o que escreveu) e desligar de vez limpa tudo
    await expect(campo).toHaveValue(TEXTO);
    await campo.fill("");
    await salvar.click();
    await expect(estado).toHaveText("Aviso desligado.");
    await expect(page.getByTestId("resumo-do-aviso")).toHaveText("Nenhum aviso.");
  } finally {
    await contexto.close().catch(() => {});
  }
  await expect(bloco).toBeVisible();
}

// ---------------------------------------------------------------------------------------
// Funcionamento (dono)
// ---------------------------------------------------------------------------------------
export async function historiaDoFuncionamento(opcoes: {
  /** Dono com o turno iniciado (o cardápio aceita pedidos agora). */
  dono: Page;
  browser: Browser;
  base: string;
  mesaUrl: string;
  capturar?: Capturar;
}) {
  const { dono, browser, base, mesaUrl } = opcoes;
  const capturar = opcoes.capturar ?? semCaptura;

  await irPeloMais(dono, "Funcionamento");
  await expect(dono.getByTestId("tela-funcionamento")).toBeVisible();
  const estadoAgora = dono.getByTestId("estado-do-cardapio");
  const aceitar = dono.getByTestId("interruptor-aceitar-pedidos");
  const { contexto, telefone } = await celularNovo(browser, base);

  try {
    // ---- aceitando agora -------------------------------------------------------------------
    await expect(estadoAgora).toHaveAttribute("data-aceitando", "true", { timeout: 20_000 });
    await expect(estadoAgora).toHaveText("Agora o cardápio está aceitando pedidos.");
    await expect(aceitar).toHaveAttribute("aria-checked", "true");
    await abrirCardapioNoCelular(telefone, mesaUrl);
    await expect(telefone.getByTestId("pedidos-fechados")).toHaveCount(0);

    // ---- desligar "Aceitar pedidos pelo celular": pede confirmação em frase simples ----------
    await aceitar.click();
    const confirma = dono.getByTestId("confirmar-desligar-pedidos");
    await expect(confirma).toBeVisible();
    await expect(confirma).toContainText(
      "Os clientes vão ver: No momento, peça direto com o atendente.",
    );
    await capturar(dono, "funcionamento-confirmar");
    await dono.getByTestId("confirmar-desligar-pedidos-voltar").click();
    await expect(confirma).toBeHidden();
    await expect(aceitar).toHaveAttribute("aria-checked", "true"); // voltar não muda nada
    await abrirCardapioNoCelular(telefone, mesaUrl);
    await expect(telefone.getByTestId("pedidos-fechados")).toHaveCount(0);

    await aceitar.click();
    await dono.getByTestId("confirmar-desligar-pedidos-confirmar").click();
    await expect(dono.getByTestId("estado-aceitar-pedidos")).toHaveText(
      "Pedidos pelo celular desligados.",
    );
    await expect(aceitar).toHaveAttribute("aria-checked", "false");
    await expect(aceitar).toContainText("Desligado");
    await expect(estadoAgora).toHaveAttribute("data-aceitando", "false", { timeout: 20_000 });
    await expect(estadoAgora).toContainText(
      "fechado porque: “Aceitar pedidos pelo celular” está desligado.",
    );
    await capturar(dono, "funcionamento-desligado");
    await abrirCardapioNoCelular(telefone, mesaUrl);
    await expect(telefone.getByTestId("pedidos-fechados")).toHaveText(
      "No momento, peça direto com o atendente.",
    );

    // ---- ligar de volta (sem confirmação) ---------------------------------------------------
    await aceitar.click();
    await expect(dono.getByTestId("estado-aceitar-pedidos")).toHaveText(
      "Pedidos pelo celular ligados.",
    );
    await expect(aceitar).toHaveAttribute("aria-checked", "true");
    await expect(estadoAgora).toHaveAttribute("data-aceitando", "true", { timeout: 20_000 });
    await abrirCardapioNoCelular(telefone, mesaUrl);
    await expect(telefone.getByTestId("pedidos-fechados")).toHaveCount(0);

    // ---- horário por dia da semana ------------------------------------------------------------
    await dono.getByTestId("horario-horarios").check();
    const lista = dono.getByTestId("dias-da-semana");
    await expect(lista.locator("li[data-testid^='dia-']")).toHaveCount(7);
    const hoje = (await lista
      .locator("li[data-testid^='dia-']", { hasText: "hoje" })
      .getAttribute("data-testid"))!.replace("dia-", "") as (typeof DIAS)[number];
    expect(DIAS).toContain(hoje);
    const salvar = dono.getByTestId("salvar-horario");
    const estadoHorario = dono.getByTestId("estado-do-horario");
    await expect(salvar).toBeEnabled();

    // hora igual: erro ao lado do dia, em frase simples
    await dono.getByTestId("abre-tue-0").fill("18:00");
    await dono.getByTestId("fecha-tue-0").fill("18:00");
    await salvar.click();
    await expect(dono.getByTestId("erro-tue")).toHaveText(
      "A hora de abrir e a de fechar não podem ser iguais.",
    );
    await expect(estadoHorario).toHaveText("Confira os horários marcados em vermelho.");
    await dono.getByTestId("fecha-tue-0").fill("23:00");
    await expect(dono.getByTestId("erro-tue")).toHaveCount(0);

    // até 3 faixas por dia
    const maisTue = dono.getByTestId("mais-tue");
    await maisTue.click();
    await maisTue.click();
    await expect(dono.getByTestId("fecha-tue-2")).toBeVisible();
    await expect(maisTue).toHaveCount(0); // chegou em 3: o botão some
    await dono.getByTestId("tirar-tue-2").click();
    await dono.getByTestId("tirar-tue-1").click();
    await expect(dono.getByTestId("fecha-tue-1")).toHaveCount(0);

    // todos os dias fechados: o banco pede ao menos um (e diz como parar os pedidos)
    for (const dia of DIAS) await dono.getByTestId(`fechar-${dia}`).click();
    await expect(dono.getByTestId("fechado-mon")).toHaveText("Fechado neste dia");
    await salvar.click();
    await expect(dono.getByTestId("erro-geral-horario")).toHaveText(
      "Marque pelo menos um dia aberto. Para parar os pedidos, desligue “Aceitar pedidos pelo celular”.",
    );
    // abrir um dia e copiar para todos
    await dono.getByTestId("abrir-mon").click();
    await dono.getByTestId("abre-mon-0").fill("18:00");
    await dono.getByTestId("fecha-mon-0").fill("23:00");
    await dono.getByTestId("copiar-mon").click();
    for (const dia of DIAS) {
      await expect(dono.getByTestId(`abre-${dia}-0`)).toHaveValue("18:00");
      await expect(dono.getByTestId(`fecha-${dia}-0`)).toHaveValue("23:00");
    }

    // hoje fechado: o cardápio fecha "fora do horário" e o celular diz quando abre
    await dono.getByTestId(`fechar-${hoje}`).click();
    await salvar.click();
    await expect(estadoHorario).toHaveText("Horário salvo.");
    await expect(estadoAgora).toHaveAttribute("data-aceitando", "false", { timeout: 20_000 });
    await expect(estadoAgora).toHaveText(
      "Agora o cardápio está fechado porque: está fora do horário (abre amanhã às 18h).",
    );
    await capturar(dono, "funcionamento-horario");
    await abrirCardapioNoCelular(telefone, mesaUrl);
    await expect(telefone.getByTestId("pedidos-fechados")).toHaveText(
      "Pedidos pelo celular abrem amanhã às 18h",
    );

    // o que foi salvo continua depois de recarregar a página (dono entra direto, sem S0)
    await dono.reload();
    await expect(dono.getByTestId("iniciar-turno")).toHaveCount(0);
    await expect(dono.getByTestId("tela-funcionamento")).toBeVisible();
    await expect(dono.getByTestId("horario-horarios")).toBeChecked();
    await expect(dono.getByTestId(`fechado-${hoje}`)).toBeVisible();
    await expect(dono.getByTestId("salvar-horario")).toBeDisabled(); // nada mudou desde o salvo

    // sem restrição de horário: o cardápio volta a aceitar pedidos
    await dono.getByTestId("horario-livre").check();
    await dono.getByTestId("salvar-horario").click();
    await expect(dono.getByTestId("estado-do-horario")).toHaveText(
      "Sem restrição de horário. O cardápio aceita pedidos o dia todo.",
    );
    await expect(dono.getByTestId("estado-do-cardapio")).toHaveAttribute("data-aceitando", "true", {
      timeout: 20_000,
    });
    await abrirCardapioNoCelular(telefone, mesaUrl);
    await expect(telefone.getByTestId("pedidos-fechados")).toHaveCount(0);
  } finally {
    await contexto.close().catch(() => {});
  }
}

// ---------------------------------------------------------------------------------------
// Mesas (dono)
// ---------------------------------------------------------------------------------------
export type RelatoDasMesas = { numeroNovo: number };

/** O caminho (/m/<token>) do QR de uma mesa, lido da página de impressão (que o dono vê). */
export async function caminhoDoQr(dono: Page, numero: number): Promise<string> {
  const pagina = await dono.context().newPage();
  try {
    await pagina.goto(`/gestao/mesas/qr?mesa=${numero}`);
    const svg = pagina.getByTestId("qr-da-mesa");
    await expect(svg).toHaveCount(1);
    const endereco = (await svg.getAttribute("data-endereco"))!;
    return new URL(endereco).pathname;
  } finally {
    await pagina.close();
  }
}

export async function historiaDasMesas(opcoes: {
  /** Dono com o turno iniciado. */
  dono: Page;
  browser: Browser;
  base: string;
  capturar?: Capturar;
  /** Quantas mesas o restaurante tem antes (as 14 da semente). */
  mesasAntes: number;
}): Promise<RelatoDasMesas> {
  const { dono, browser, base, mesasAntes } = opcoes;
  const capturar = opcoes.capturar ?? semCaptura;

  await irPeloMais(dono, "Mesas e QR");
  await expect(dono.getByTestId("tela-mesas-da-gestao")).toBeVisible();
  const linhas = dono.getByTestId("linha-da-mesa");
  await expect(linhas).toHaveCount(mesasAntes);
  await expect(dono.getByTestId("gestao-resumo")).toHaveText(
    `${mesasAntes} mesas, ${mesasAntes} ativas.`,
  );
  await expect(dono.getByTestId("planta-editor-espaco")).toHaveText(
    "Aqui terá o editor da planta 2D do salão",
  );
  const estado = dono.getByTestId("estado-das-mesas");
  await capturar(dono, "mesas");

  // ---- + Nova mesa: o próximo número livre -------------------------------------------------
  const numeros = await linhas.evaluateAll((els) =>
    els.map((e) => Number(e.getAttribute("data-mesa"))),
  );
  let novo = 1;
  while (numeros.includes(novo)) novo += 1;
  await dono.getByTestId("nova-mesa").click();
  await expect(estado).toContainText(`Mesa ${novo} criada.`);
  await expect(linhas).toHaveCount(mesasAntes + 1);
  const linha = dono.locator(`[data-testid="linha-da-mesa"][data-mesa="${novo}"]`);
  await expect(linha).toContainText("4 lugares");
  await expect(linha.getByTestId("situacao-da-mesa")).toHaveText("Ativa");

  // ---- editar lugares ------------------------------------------------------------------------
  await linha.getByTestId("editar-lugares").click();
  const folha = dono.getByTestId("folha-de-lugares");
  await expect(folha).toBeVisible();
  await folha.getByTestId("campo-lugares").fill("0");
  await folha.getByTestId("salvar-lugares").click();
  await expect(folha.getByTestId("erro-lugares")).toHaveText(
    "A mesa precisa ter de 1 a 30 lugares.",
  );
  await folha.getByTestId("campo-lugares").fill("6");
  await folha.getByTestId("salvar-lugares").click();
  await expect(folha).toBeHidden();
  await expect(estado).toHaveText(`Mesa ${novo}: 6 lugares.`);
  await expect(linha.getByTestId("lugares-da-mesa")).toHaveText("6 lugares");

  // ---- o QR da mesa nova abre o cardápio; "Gerar novo QR" invalida o antigo ----------------------
  const { contexto, telefone } = await celularNovo(browser, base);
  try {
    const antigo = await caminhoDoQr(dono, novo);
    await telefone.goto(antigo);
    await expect(telefone.getByText(`MESA ${novo}`, { exact: true })).toBeVisible();

    await linha.getByTestId("gerar-novo-qr").click();
    const confirma = dono.getByTestId("confirmar-novo-qr");
    await expect(confirma).toBeVisible();
    await expect(confirma).toContainText(`Gerar um novo QR code para a Mesa ${novo}?`);
    await expect(confirma).toContainText("O QR code impresso desta mesa vai parar de funcionar.");
    await capturar(dono, "mesas-novo-qr");
    await dono.getByTestId("confirmar-novo-qr-voltar").click();
    await expect(confirma).toBeHidden();
    expect(await caminhoDoQr(dono, novo)).toBe(antigo); // voltar não troca nada
    await telefone.goto(antigo);
    await expect(telefone.getByText(`MESA ${novo}`, { exact: true })).toBeVisible();

    await linha.getByTestId("gerar-novo-qr").click();
    await dono.getByTestId("confirmar-novo-qr-confirmar").click();
    await expect(estado).toContainText(
      `Novo QR code da Mesa ${novo}. O QR code impresso antes parou de funcionar.`,
    );
    const atual = await caminhoDoQr(dono, novo);
    expect(atual).not.toBe(antigo);
    await telefone.goto(antigo);
    await expect(telefone.getByText("Não reconhecemos este código")).toBeVisible();
    await telefone.goto(atual);
    await expect(telefone.getByText(`MESA ${novo}`, { exact: true })).toBeVisible();

    // ---- desativar: o QR deixa de valer; ativar: volta --------------------------------------------
    await linha.getByTestId("alternar-mesa").click();
    await expect(estado).toHaveText(`Mesa ${novo} desativada.`);
    await expect(linha.getByTestId("situacao-da-mesa")).toHaveText("Desativada");
    await expect(dono.getByTestId("gestao-resumo")).toHaveText(
      `${mesasAntes + 1} mesas, ${mesasAntes} ativas.`,
    );
    await telefone.goto(atual);
    await expect(telefone.getByText("Não reconhecemos este código")).toBeVisible();
    await linha.getByTestId("alternar-mesa").click();
    await expect(estado).toHaveText(`Mesa ${novo} ativada.`);
    await telefone.goto(atual);
    await expect(telefone.getByText(`MESA ${novo}`, { exact: true })).toBeVisible();

    // ---- pedido aberto: o banco recusa desativar, em frase clara ----------------------------------
    await pedidoNoCelular(telefone, atual, await primeiraBebida(telefone, atual));
    await linha.getByTestId("alternar-mesa").click();
    await expect(estado).toHaveText(
      "Esta mesa ainda tem 1 pedido em aberto. Termine o pedido antes de desativar.",
    );
    await expect(linha.getByTestId("situacao-da-mesa")).toHaveText("Ativa");
    await capturar(dono, "mesas-recusa");
  } finally {
    await contexto.close().catch(() => {});
  }
  return { numeroNovo: novo };
}

/** O nome da primeira bebida disponível do cardápio aberto no celular. */
async function primeiraBebida(telefone: Page, mesaUrl: string): Promise<string> {
  await abrirCardapioNoCelular(telefone, mesaUrl);
  const botao = telefone.getByRole("button", { name: /^Adicionar (?!uma unidade)/ }).first();
  const nome = (await botao.getAttribute("aria-label"))!.replace(/^Adicionar /, "");
  return nome;
}

// ---------------------------------------------------------------------------------------
// Impressão: QR e cardápio
// ---------------------------------------------------------------------------------------
const MM = 96 / 25.4; // pixels CSS por milímetro

/** Lê o QR de um elemento (captura de tela do navegador, como a câmera veria) e devolve o texto. */
async function decodificarQrDaTela(
  page: Page,
  svg: ReturnType<Page["locator"]>,
): Promise<string | null> {
  const png = await svg.screenshot({ type: "png" });
  const pixels = await page.evaluate(async (base64) => {
    const imagem = new Image();
    imagem.src = `data:image/png;base64,${base64}`;
    await imagem.decode();
    const canvas = document.createElement("canvas");
    canvas.width = imagem.naturalWidth;
    canvas.height = imagem.naturalHeight;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(imagem, 0, 0);
    const dados = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return { largura: canvas.width, altura: canvas.height, dados: Array.from(dados.data) };
  }, png.toString("base64"));
  const lido = jsQR(Uint8ClampedArray.from(pixels.dados), pixels.largura, pixels.altura, {
    inversionAttempts: "dontInvert",
  });
  return lido?.data ?? null;
}

/** Páginas e tamanho de página (em pontos) de um PDF gerado pelo Chromium. */
export function lerPdf(pdf: Buffer): {
  paginas: number;
  caixas: { largura: number; altura: number }[];
} {
  const texto = pdf.toString("latin1");
  const caixas = [...texto.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)].map(
    (m) => ({ largura: Number(m[1]), altura: Number(m[2]) }),
  );
  const paginas = (texto.match(/\/Type\s*\/Page(?![a-zA-Z])/g) ?? []).length;
  return { paginas, caixas };
}

const PT_POR_MM = 72 / 25.4;

export async function historiaDaImpressaoDeQr(opcoes: {
  /** Dono (a página sai da casca do balcão: é uma folha). */
  dono: Page;
  /** Nome do restaurante, como aparece na plaquinha. */
  restaurante: string;
  /** Endereço COMPLETO do cardápio de uma mesa, como o banco o conhece. */
  enderecoEsperado: (numero: number) => Promise<string | null>;
  /** Quantas mesas ativas devem sair. */
  mesasAtivas: number;
  /** Texto do aviso de domínio, se NEXT_PUBLIC_SITE_URL não estiver configurada neste ambiente. */
  avisoDeDominio: string | null;
  capturar?: Capturar;
  /** Onde salvar o PDF de exemplo (opcional). */
  pdfDeExemplo?: string;
}) {
  const { dono, restaurante, mesasAtivas } = opcoes;
  const capturar = opcoes.capturar ?? semCaptura;

  await dono.goto("/gestao/mesas/qr");
  // fora da casca do balcão: sem tela de turno, sem barra
  await expect(dono.getByTestId("tela-turno")).toHaveCount(0);
  await expect(dono.getByTestId("barra-balcao")).toHaveCount(0);
  const folhas = dono.getByTestId("folha-do-qr");
  await expect(folhas).toHaveCount(mesasAtivas);
  if (opcoes.avisoDeDominio) {
    await expect(dono.getByTestId("aviso-do-dominio")).toHaveText(opcoes.avisoDeDominio);
  } else {
    await expect(dono.getByTestId("aviso-do-dominio")).toHaveCount(0);
  }

  // ---- uma mesa só, pelo seletor ou pelo endereço -----------------------------------------------
  await dono.getByTestId("quais-mesas").selectOption("3");
  await expect(folhas).toHaveCount(1);
  await expect(folhas.first()).toContainText("MESA 3");
  await dono.goto("/gestao/mesas/qr?mesa=5");
  await expect(folhas).toHaveCount(1);
  await expect(dono.getByTestId("quais-mesas")).toHaveValue("5");
  await dono.getByTestId("quais-mesas").selectOption("todas");
  await expect(folhas).toHaveCount(mesasAtivas);

  // ---- conteúdo da seção 14.1 na plaquinha A6 -----------------------------------------------------
  const primeira = folhas.first();
  await expect(primeira).toContainText(restaurante);
  await expect(primeira).toContainText("Peça sua bebida pelo celular");
  await expect(primeira).toContainText("1. Abra a câmera do celular");
  await expect(primeira).toContainText("2. Aponte para o quadrado");
  await expect(primeira).toContainText("3. Toque no link que aparece");
  await expect(primeira).toContainText(/MESA \d+/);
  await expect(primeira).toContainText("Não conseguiu? Chame um atendente.");

  // Wi-Fi: só em texto, nunca um segundo QR
  await expect(dono.getByTestId("texto-wifi")).toHaveCount(0);
  await dono.getByTestId("wifi-nome").fill("Vieiras Clientes");
  await dono.getByTestId("wifi-senha").fill("cerveja123");
  await expect(dono.getByTestId("texto-wifi")).toHaveCount(mesasAtivas);
  await expect(dono.getByTestId("texto-wifi").first()).toHaveText(
    "Wi-Fi: Vieiras Clientes · Senha: cerveja123",
  );
  await expect(primeira.getByTestId("qr-da-mesa")).toHaveCount(1);
  await capturar(dono, "qr-tela");

  // ---- impressão: preto no branco, mesmo com a tela em tema escuro ------------------------------
  await dono.emulateMedia({ media: "print", colorScheme: "dark" });
  await expect(dono.getByTestId("imprimir")).toBeHidden(); // os controles não saem no papel
  expect(await dono.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(
    "rgb(255, 255, 255)",
  );
  const modulos: number[] = [];
  for (let i = 0; i < mesasAtivas; i += 1) {
    const folha = folhas.nth(i);
    const numero = Number(await folha.getAttribute("data-mesa"));
    const caixa = (await folha.boundingBox())!;
    // tamanho real em milímetros: A6 = 105 x 148 mm
    expect(caixa.width / MM, `largura da folha da mesa ${numero}`).toBeCloseTo(105, 0);
    expect(caixa.height / MM, `altura da folha da mesa ${numero}`).toBeCloseTo(148, 0);
    // nada cortado: o conteúdo cabe na folha (o CSS esconde o que passar, então conferimos a medida)
    const cabe = await folha.evaluate((el) => {
      const raiz = el.getBoundingClientRect();
      return {
        rolagem: el.scrollHeight - el.clientHeight,
        passa: [...el.querySelectorAll("*")].some((filho) => {
          const r = filho.getBoundingClientRect();
          return (
            r.bottom > raiz.bottom + 0.5 || r.right > raiz.right + 0.5 || r.left < raiz.left - 0.5
          );
        }),
        cor: getComputedStyle(el).color,
        fundo: getComputedStyle(el).backgroundColor,
      };
    });
    expect(cabe.rolagem, `a folha da mesa ${numero} tem conteúdo a mais`).toBeLessThanOrEqual(1);
    expect(cabe.passa, `algo passa da folha da mesa ${numero}`).toBe(false);
    expect(cabe.cor).toBe("rgb(0, 0, 0)");
    expect(cabe.fundo).toBe("rgb(255, 255, 255)");

    // o QR: símbolo de pelo menos 5 cm (sem a margem de 4 módulos)
    const svg = folha.getByTestId("qr-da-mesa");
    const n = Number(await svg.getAttribute("data-modulos"));
    modulos.push(n);
    const lado = (await svg.boundingBox())!;
    expect(
      (lado.width / MM) * (n / (n + 8)),
      `símbolo do QR da mesa ${numero} (mm)`,
    ).toBeGreaterThanOrEqual(49.9);
    expect(lado.height).toBeCloseTo(lado.width, 1);
  }

  // o QR de TODAS as mesas decodifica para o endereço gravado na própria folha, e as mesas que o
  // ambiente sabe dizer o endereço (as 3 primeiras da prévia) batem com o endereço do banco
  for (let indice = 0; indice < mesasAtivas; indice += 1) {
    const folha = folhas.nth(indice);
    const numero = Number(await folha.getAttribute("data-mesa"));
    const svg = folha.getByTestId("qr-da-mesa");
    const lido = await decodificarQrDaTela(dono, svg);
    expect(lido, `QR da mesa ${numero}`).toBe(await svg.getAttribute("data-endereco"));
    const esperado = await opcoes.enderecoEsperado(numero);
    if (esperado) expect(lido, `QR da mesa ${numero} x banco`).toBe(esperado);
  }
  await capturar(dono, "qr-impressao-a6");

  // PDF da plaquinha A6: uma página por mesa, 105 x 148 mm
  const pdfA6 = await dono.pdf({ preferCSSPageSize: true, printBackground: true });
  const a6 = lerPdf(pdfA6);
  expect(a6.paginas).toBe(mesasAtivas);
  expect(a6.caixas.length).toBeGreaterThan(0);
  for (const c of a6.caixas) {
    expect(c.largura).toBeCloseTo(105 * PT_POR_MM, 0);
    expect(c.altura).toBeCloseTo(148 * PT_POR_MM, 0);
  }
  if (opcoes.pdfDeExemplo) writeFileSync(opcoes.pdfDeExemplo, pdfA6);

  // ---- etiqueta 7 x 7 cm -----------------------------------------------------------------------
  await dono.emulateMedia({ media: "screen", colorScheme: "light" });
  await dono.getByTestId("modelo-etiqueta").check();
  await dono.emulateMedia({ media: "print", colorScheme: "light" });
  for (let i = 0; i < mesasAtivas; i += 1) {
    const folha = folhas.nth(i);
    const numero = Number(await folha.getAttribute("data-mesa"));
    await expect(folha).toHaveAttribute("data-modelo", "etiqueta");
    const caixa = (await folha.boundingBox())!;
    expect(caixa.width / MM, `largura da etiqueta ${numero}`).toBeCloseTo(70, 0);
    expect(caixa.height / MM, `altura da etiqueta ${numero}`).toBeCloseTo(70, 0);
    const cabe = await folha.evaluate((el) => {
      const raiz = el.getBoundingClientRect();
      return {
        rolagem: el.scrollHeight - el.clientHeight,
        passa: [...el.querySelectorAll("*")].some((filho) => {
          const r = filho.getBoundingClientRect();
          return (
            r.bottom > raiz.bottom + 0.5 || r.right > raiz.right + 0.5 || r.left < raiz.left - 0.5
          );
        }),
      };
    });
    expect(cabe.rolagem, `a etiqueta ${numero} tem conteúdo a mais`).toBeLessThanOrEqual(1);
    expect(cabe.passa, `algo passa da etiqueta ${numero}`).toBe(false);
    const svg = folha.getByTestId("qr-da-mesa");
    const n = Number(await svg.getAttribute("data-modulos"));
    const lado = (await svg.boundingBox())!;
    expect(lado.width / MM).toBeCloseTo(50, 0); // o desenho inteiro (com a margem) tem 5 cm
    expect((lado.width / MM) * (n / (n + 8))).toBeGreaterThanOrEqual(38); // símbolo perto de 4 cm
  }
  const lidoEtiqueta = await decodificarQrDaTela(dono, folhas.first().getByTestId("qr-da-mesa"));
  expect(lidoEtiqueta).toBe(
    await opcoes.enderecoEsperado(Number(await folhas.first().getAttribute("data-mesa"))),
  );
  await expect(folhas.first()).toContainText("MESA");
  await expect(folhas.first()).toContainText("Wi-Fi: Vieiras Clientes");
  await capturar(dono, "qr-impressao-etiqueta");

  const pdfEtiqueta = await dono.pdf({ preferCSSPageSize: true, printBackground: true });
  const et = lerPdf(pdfEtiqueta);
  expect(et.paginas).toBe(mesasAtivas);
  for (const c of et.caixas) {
    expect(c.largura).toBeCloseTo(70 * PT_POR_MM, 0);
    expect(c.altura).toBeCloseTo(70 * PT_POR_MM, 0);
  }
  await dono.emulateMedia({ media: null, colorScheme: null });
}

export async function historiaDoCardapioImpresso(opcoes: {
  /** Funcionário ou dono (a página sai da casca do balcão). */
  page: Page;
  restaurante: string;
  /** Quantas bebidas o cadastro tem (sem as arquivadas). */
  bebidas: number;
  /** Quantas bebidas estão esgotadas agora (a folha de "hoje" as marca). */
  esgotadas: number;
  capturar?: Capturar;
}) {
  const { page, restaurante } = opcoes;
  const capturar = opcoes.capturar ?? semCaptura;

  await page.goto("/gestao/cardapio/imprimir");
  await expect(page.getByTestId("tela-turno")).toHaveCount(0);
  const folha = page.getByTestId("cardapio-impresso");
  await expect(folha).toBeVisible();
  await expect(page.getByTestId("cardapio-restaurante")).toHaveText(restaurante);
  const hoje = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date());
  await expect(page.getByTestId("cardapio-data")).toHaveText(`Atualizado em ${hoje}`);
  await expect(page.getByTestId("bebida-impressa")).toHaveCount(opcoes.bebidas);
  expect(await page.getByTestId("categoria-impressa").count()).toBeGreaterThan(3);
  // preço e nome vêm do cadastro: a mesma linha do celular
  await expect(folha).toContainText(/R\$\s14,00/);
  await expect(folha).toContainText("para maiores de 18 anos");
  await expect(folha.locator(".vqr-marca", { hasText: "+18" }).first()).toBeVisible();
  await expect(folha).toContainText("Venda de bebida alcoólica proibida para menores de 18 anos.");
  // por padrão as esgotadas não são marcadas; "marcar" é uma opção da cópia de hoje
  await expect(folha.getByText("ESGOTADO")).toHaveCount(0);
  await capturar(page, "cardapio-impresso-tela");

  // preto no branco, com a tela em tema escuro, e em A4
  await page.emulateMedia({ media: "print", colorScheme: "dark" });
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(
    "rgb(255, 255, 255)",
  );
  const cores = await page.evaluate(() => {
    const fora: string[] = [];
    for (const el of document.querySelectorAll(
      "[data-testid='cardapio-impresso'], [data-testid='cardapio-impresso'] *",
    )) {
      const e = getComputedStyle(el);
      const cor = e.color;
      if (cor !== "rgb(0, 0, 0)") fora.push(`${el.tagName} cor ${cor}`);
      const fundo = e.backgroundColor;
      if (fundo !== "rgba(0, 0, 0, 0)" && fundo !== "rgb(255, 255, 255)")
        fora.push(`${el.tagName} fundo ${fundo}`);
    }
    return fora;
  });
  expect(cores, "tudo preto no branco").toEqual([]);
  await expect(page.getByTestId("imprimir")).toBeHidden();
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  const { paginas, caixas } = lerPdf(pdf);
  expect(paginas).toBeGreaterThanOrEqual(1);
  expect(paginas).toBeLessThanOrEqual(3);
  for (const c of caixas) {
    expect(c.largura).toBeCloseTo(210 * PT_POR_MM, 0);
    expect(c.altura).toBeCloseTo(297 * PT_POR_MM, 0);
  }
  await capturar(page, "cardapio-impresso-papel");
  await page.emulateMedia({ media: null, colorScheme: null });

  // cópia "de hoje": marca as esgotadas (precisa ter uma esgotada; o teste esgota uma antes)
  await page.getByTestId("alternar-esgotadas").click();
  await expect(page).toHaveURL(/esgotadas=marcar$/);
  await expect(page.getByTestId("alternar-esgotadas")).toHaveText(
    "Não marcar as bebidas esgotadas",
  );
  await expect(folha.locator(".vqr-marca", { hasText: "ESGOTADO" })).toHaveCount(opcoes.esgotadas);
  await expect(page.getByTestId("bebida-impressa")).toHaveCount(opcoes.bebidas); // nenhuma sai da folha
  await capturar(page, "cardapio-impresso-esgotadas");
}
