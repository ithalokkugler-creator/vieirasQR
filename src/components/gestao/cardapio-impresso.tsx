import { buttonClasses } from "@/components/ui/button";
import { AVISO_DE_ALCOOL, type CardapioImpresso } from "@/lib/gestao/cardapio-impresso";
import { BotaoImprimir } from "./barra-de-impressao";

/**
 * Cardápio impresso (/gestao/cardapio/imprimir), página A4 que vale como o cardápio físico exigido por
 * vários estados e municípios (seção 15.1): nome do restaurante, categorias, nomes, descrições curtas
 * e preços, "+18" nas bebidas com álcool e a data de atualização. Sempre montado do cadastro, o mesmo
 * que alimenta o celular. Legível em preto e branco: texto preto sobre branco, nenhuma informação só
 * em cor (o "+18" e o "ESGOTADO" são palavras dentro de uma caixa com borda).
 *
 * Componente de servidor (não manda JavaScript ao navegador); só o botão de imprimir é cliente.
 */
export function CardapioImpressoPagina({
  cardapio,
  hrefMarcar,
}: {
  cardapio: CardapioImpresso;
  /** Endereço da mesma página com (ou sem) as esgotadas marcadas. */
  hrefMarcar: { href: string; marcando: boolean };
}) {
  return (
    <main className="vqr-impressao min-h-dvh bg-surface-2">
      <style>{ESTILO_DO_CARDAPIO}</style>

      <div className="vqr-controles border-b-2 border-line bg-page px-4 py-4 text-fg">
        <div className="mx-auto flex max-w-[210mm] flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-table text-fg">Imprimir cardápio</h1>
            <p className="text-desc text-muted">
              Feito agora a partir do cadastro: sempre igual ao cardápio do celular. Tamanho A4. Na
              janela de impressão, desligue “Cabeçalhos e rodapés”.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <a href="/gestao/cardapio" className={buttonClasses({ variant: "secondary" })}>
              Voltar ao cardápio
            </a>
            <BotaoImprimir />
          </div>
          <p className="w-full text-body text-fg">
            <a
              href={hrefMarcar.href}
              data-testid="alternar-esgotadas"
              className="font-bold text-primary underline"
            >
              {hrefMarcar.marcando
                ? "Não marcar as bebidas esgotadas"
                : "Marcar as bebidas esgotadas agora (só para a cópia de hoje)"}
            </a>
            <span className="ml-2 text-desc text-muted">
              {hrefMarcar.marcando
                ? "As que acabaram agora saem com a marca ESGOTADO."
                : "Hoje, as que acabaram aparecem como as outras: o papel dura mais que o estoque."}
            </span>
          </p>
        </div>
      </div>

      <div className="px-4 py-6">
        <article className="vqr-a4" data-testid="cardapio-impresso">
          <header className="vqr-cabecalho">
            <p className="vqr-restaurante" data-testid="cardapio-restaurante">
              {cardapio.restaurante}
            </p>
            <h2 className="vqr-titulo">Cardápio de bebidas</h2>
            <p className="vqr-data" data-testid="cardapio-data">
              Atualizado em {cardapio.atualizadoEm}
            </p>
          </header>

          {cardapio.categorias.length === 0 ? (
            <p className="vqr-vazio">O cardápio ainda não tem bebidas.</p>
          ) : (
            <div className="vqr-colunas">
              {cardapio.categorias.map((categoria) => (
                <section
                  key={categoria.id}
                  className="vqr-categoria"
                  data-testid="categoria-impressa"
                >
                  <h3 className="vqr-categoria-nome">
                    {categoria.nome}
                    {categoria.avisoDeIdade ? (
                      <small className="vqr-idade">para maiores de 18 anos</small>
                    ) : null}
                  </h3>
                  <ul className="vqr-lista">
                    {categoria.bebidas.map((bebida) => (
                      <li key={bebida.id} className="vqr-bebida" data-testid="bebida-impressa">
                        <div className="vqr-linha">
                          <span className="vqr-bebida-nome">
                            {bebida.nome}
                            {bebida.contemAlcool ? <span className="vqr-marca">+18</span> : null}
                            {bebida.esgotada ? <span className="vqr-marca">ESGOTADO</span> : null}
                          </span>
                          <span className="vqr-preco">{bebida.preco}</span>
                        </div>
                        {bebida.descricao ? (
                          <p className="vqr-descricao">{bebida.descricao}</p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}

          <footer className="vqr-rodape">
            {cardapio.temAlcool ? <p>{AVISO_DE_ALCOOL}</p> : null}
            {cardapio.linhaDaTaxa ? <p>{cardapio.linhaDaTaxa}</p> : null}
          </footer>
        </article>
      </div>
    </main>
  );
}

/** Cores fixas (#000 sobre #fff): a folha sai preto no branco mesmo com a tela em tema escuro. */
const ESTILO_DO_CARDAPIO = `
.vqr-a4 {
  box-sizing: border-box;
  width: 210mm;
  max-width: 100%;
  min-height: 297mm;
  margin: 0 auto;
  padding: 14mm 14mm 12mm;
  background: #ffffff;
  color: #000000;
  font-family: var(--font-sans);
  font-size: 11pt;
  line-height: 1.3;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
.vqr-a4 p, .vqr-a4 h2, .vqr-a4 h3, .vqr-a4 ul { margin: 0; }
.vqr-a4 ul { padding: 0; list-style: none; }
.vqr-cabecalho { text-align: center; padding-bottom: 5mm; margin-bottom: 6mm; border-bottom: 0.5mm solid #000000; }
.vqr-restaurante { font-size: 24pt; font-weight: 800; letter-spacing: 0.14em; text-transform: uppercase; line-height: 1.1; }
.vqr-titulo { font-size: 13pt; font-weight: 700; margin-top: 1.5mm !important; }
.vqr-data { font-size: 10pt; margin-top: 1mm !important; }
.vqr-colunas { column-count: 2; column-gap: 10mm; }
.vqr-categoria { break-inside: avoid; margin-bottom: 6mm; }
.vqr-categoria-nome { font-size: 13pt; font-weight: 800; text-transform: uppercase; letter-spacing: 0.04em; padding-bottom: 1mm; margin-bottom: 2mm !important; border-bottom: 0.35mm solid #000000; break-after: avoid; }
.vqr-idade { display: block; font-size: 9pt; font-weight: 400; text-transform: none; letter-spacing: 0; }
.vqr-bebida { break-inside: avoid; padding: 1mm 0; }
.vqr-linha { display: flex; align-items: baseline; justify-content: space-between; gap: 3mm; }
.vqr-bebida-nome { font-weight: 700; font-size: 11pt; }
.vqr-preco { font-weight: 800; font-size: 11pt; white-space: nowrap; font-variant-numeric: tabular-nums; }
.vqr-descricao { font-size: 9.5pt; margin-top: 0.3mm !important; }
.vqr-marca { display: inline-block; margin-left: 1.5mm; padding: 0 1mm; border: 0.3mm solid #000000; font-size: 8pt; font-weight: 800; line-height: 1.3; vertical-align: 0.1em; }
.vqr-rodape { margin-top: 6mm; padding-top: 3mm; border-top: 0.35mm solid #000000; font-size: 9.5pt; }
.vqr-rodape p + p { margin-top: 1mm !important; }
.vqr-vazio { text-align: center; padding: 20mm 0; }

/* A margem fica na própria página (@page), não no artigo: assim a 2ª página também ganha margem. */
@page { size: A4; margin: 14mm 14mm 12mm; }
@media print {
  html, body { background: #ffffff !important; margin: 0 !important; padding: 0 !important; }
  .vqr-impressao { background: #ffffff !important; min-height: 0 !important; }
  .vqr-impressao > div { padding: 0 !important; }
  .vqr-controles { display: none !important; }
  .vqr-a4 { width: auto; max-width: none; min-height: 0; margin: 0; padding: 0; }
}
`;
