"use client";

import { useId, useMemo, useState } from "react";
import { buttonClasses } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import {
  MARGEM_EM_MODULOS,
  medidasDoQr,
  MODELOS_DE_IMPRESSAO,
  type ModeloDeImpressao,
} from "@/lib/gestao/impressao-qr";

/**
 * G4, Imprimir QR codes (/gestao/mesas/qr, só dono). Sem biblioteca de PDF: a página É a folha, e o
 * navegador imprime ou salva em PDF ("Imprimir" > "Salvar como PDF"). Dois modelos, um QR por mesa,
 * cada mesa em uma página do tamanho do modelo (`@page` em milímetros):
 *   - plaquinha A6 (105 × 148 mm), para o display de acrílico: o conteúdo inteiro da seção 14.1;
 *   - etiqueta 7 × 7 cm: o mesmo, sem os 3 passos (não cabem ao lado de um QR de 5 cm).
 * O QR (preto sobre branco, margem de 4 módulos, correção nível Q) chega pronto do servidor, como o
 * caminho de um SVG. Nome e senha do Wi-Fi dos clientes são opcionais, só desta página (não ficam
 * salvos) e saem em texto embaixo, nunca em um segundo QR.
 *
 * Na impressão tudo é preto no branco, qualquer que seja o tema da tela: as cores da folha são fixas.
 */

export type QrDaMesa = {
  numero: number;
  /** Módulos de cada lado do símbolo, sem a margem. */
  modulos: number;
  /** Caminho do SVG (já com a margem de 4 módulos no deslocamento). */
  caminho: string;
  /** O endereço que o QR carrega (também fica no desenho, para conferência). */
  endereco: string;
};

export function ImpressaoQr({
  restaurante,
  mesas,
  mesaInicial,
  avisoDoDominio,
}: {
  restaurante: string;
  mesas: QrDaMesa[];
  /** Número da mesa vinda do endereço (`?mesa=`): só ela aparece de início. */
  mesaInicial: number | null;
  /** Atenção sobre o endereço do QR (nulo quando o domínio está certo). */
  avisoDoDominio: string | null;
}) {
  const id = useId();
  const [modelo, setModelo] = useState<ModeloDeImpressao>("a6");
  const [escolha, setEscolha] = useState<string>(
    mesaInicial !== null && mesas.some((m) => m.numero === mesaInicial)
      ? String(mesaInicial)
      : "todas",
  );
  const [wifiNome, setWifiNome] = useState("");
  const [wifiSenha, setWifiSenha] = useState("");

  const visiveis = useMemo(
    () => (escolha === "todas" ? mesas : mesas.filter((m) => String(m.numero) === escolha)),
    [escolha, mesas],
  );
  const { larguraMm, alturaMm } = MODELOS_DE_IMPRESSAO[modelo];

  return (
    <main className="vqr-impressao min-h-dvh bg-surface-2 lg:flex lg:items-start">
      <style>{estiloDaImpressao(larguraMm, alturaMm)}</style>

      <div className="vqr-controles border-b-2 border-line bg-page px-4 py-4 text-fg lg:sticky lg:top-0 lg:h-dvh lg:w-[27rem] lg:shrink-0 lg:overflow-y-auto lg:border-r-2 lg:border-b-0">
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-table text-fg">Imprimir QR codes</h1>
            <div className="flex flex-wrap gap-3">
              <a href="/gestao/mesas" className={buttonClasses({ variant: "secondary" })}>
                Voltar às mesas
              </a>
              <button
                type="button"
                data-testid="imprimir"
                onClick={() => window.print()}
                disabled={visiveis.length === 0}
                className={buttonClasses({})}
              >
                Imprimir ou salvar em PDF
              </button>
            </div>
          </div>

          {avisoDoDominio ? (
            <p
              role="alert"
              data-testid="aviso-do-dominio"
              className="rounded-control border-2 border-transparent bg-warning px-4 py-3 text-item text-on-warning"
            >
              {avisoDoDominio}
            </p>
          ) : null}

          <div className="grid gap-4">
            <fieldset className="space-y-1">
              <legend className="text-body font-bold text-fg">Modelo</legend>
              {(Object.keys(MODELOS_DE_IMPRESSAO) as ModeloDeImpressao[]).map((chave) => (
                <label
                  key={chave}
                  className="flex min-h-btn cursor-pointer items-center gap-3 text-body text-fg"
                >
                  <input
                    type="radio"
                    name={`${id}-modelo`}
                    data-testid={`modelo-${chave}`}
                    checked={modelo === chave}
                    onChange={() => setModelo(chave)}
                    className="size-6 accent-[var(--primary)]"
                  />
                  {MODELOS_DE_IMPRESSAO[chave].rotulo}
                </label>
              ))}
            </fieldset>

            <div className="space-y-3">
              <div className="space-y-1">
                <label htmlFor={`${id}-mesas`} className="block text-body font-bold text-fg">
                  Quais mesas
                </label>
                <select
                  id={`${id}-mesas`}
                  data-testid="quais-mesas"
                  value={escolha}
                  onChange={(e) => setEscolha(e.target.value)}
                  className="block min-h-btn w-full rounded-control border-2 border-line-strong bg-surface px-3 text-body text-fg"
                >
                  <option value="todas">Todas as mesas ativas ({mesas.length})</option>
                  {mesas.map((m) => (
                    <option key={m.numero} value={m.numero}>
                      Só a Mesa {m.numero}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid gap-3">
                <div className="space-y-1">
                  <label htmlFor={`${id}-wifi`} className="block text-body font-bold text-fg">
                    Wi-Fi dos clientes (opcional)
                  </label>
                  <input
                    id={`${id}-wifi`}
                    data-testid="wifi-nome"
                    value={wifiNome}
                    onChange={(e) => setWifiNome(e.target.value)}
                    placeholder="Nome da rede"
                    autoComplete="off"
                    maxLength={60}
                    className="block min-h-btn w-full rounded-control border-2 border-line-strong bg-surface px-3 text-body text-fg placeholder:text-muted"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor={`${id}-senha`} className="block text-body font-bold text-fg">
                    Senha do Wi-Fi
                  </label>
                  <input
                    id={`${id}-senha`}
                    data-testid="wifi-senha"
                    value={wifiSenha}
                    onChange={(e) => setWifiSenha(e.target.value)}
                    placeholder="Senha"
                    autoComplete="off"
                    maxLength={63}
                    className="block min-h-btn w-full rounded-control border-2 border-line-strong bg-surface px-3 text-body text-fg placeholder:text-muted"
                  />
                </div>
              </div>
            </div>
          </div>

          <p className="text-desc text-muted">
            Na janela de impressão, deixe as margens em “Nenhuma”, desligue “Cabeçalhos e rodapés” e
            use o tamanho de papel do modelo. Para salvar em PDF, escolha “Salvar como PDF”. Teste o
            QR com 3 celulares diferentes, a 30 cm, na luz do salão, antes de imprimir tudo.
          </p>
        </div>
      </div>

      {visiveis.length === 0 ? (
        <p className="vqr-controles min-w-0 flex-1 px-4 py-8 text-center text-body text-muted">
          Nenhuma mesa ativa para imprimir.
        </p>
      ) : (
        <div className="vqr-folhas flex min-w-0 flex-1 flex-wrap justify-center gap-6 px-4 py-6">
          {visiveis.map((mesa) => (
            <FolhaDoQr
              key={mesa.numero}
              modelo={modelo}
              restaurante={restaurante}
              mesa={mesa}
              wifiNome={wifiNome.trim()}
              wifiSenha={wifiSenha.trim()}
            />
          ))}
        </div>
      )}
    </main>
  );
}

/** Uma mesa, uma página: o QR e o texto do modelo escolhido. */
function FolhaDoQr({
  modelo,
  restaurante,
  mesa,
  wifiNome,
  wifiSenha,
}: {
  modelo: ModeloDeImpressao;
  restaurante: string;
  mesa: QrDaMesa;
  wifiNome: string;
  wifiSenha: string;
}) {
  const medidas = medidasDoQr(modelo, mesa.modulos);
  const lado = mesa.modulos + 2 * MARGEM_EM_MODULOS;

  return (
    <section
      className={cn("vqr-folha", modelo === "a6" ? "vqr-a6" : "vqr-etiqueta")}
      data-testid="folha-do-qr"
      data-mesa={mesa.numero}
      data-modelo={modelo}
      aria-label={`QR code da Mesa ${mesa.numero}`}
    >
      {modelo === "a6" ? (
        <>
          <p className="vqr-nome">{restaurante}</p>
          <p className="vqr-chamada">Peça sua bebida pelo celular</p>
          <Desenho mesa={mesa} lado={lado} caixaMm={medidas.caixaMm} />
          <ol className="vqr-passos">
            <li>1. Abra a câmera do celular</li>
            <li>2. Aponte para o quadrado</li>
            <li>3. Toque no link que aparece</li>
          </ol>
          <p className="vqr-mesa">MESA {mesa.numero}</p>
          <p className="vqr-ajuda">Não conseguiu? Chame um atendente.</p>
          {wifiNome ? <Wifi nome={wifiNome} senha={wifiSenha} /> : null}
        </>
      ) : (
        <>
          <div className="vqr-topo">
            <p className="vqr-nome">{restaurante}</p>
            <p className="vqr-mesa">MESA {mesa.numero}</p>
          </div>
          <p className="vqr-chamada">Peça sua bebida pelo celular</p>
          <Desenho mesa={mesa} lado={lado} caixaMm={medidas.caixaMm} />
          <p className="vqr-ajuda">Não conseguiu? Chame um atendente.</p>
          {wifiNome ? <Wifi nome={wifiNome} senha={wifiSenha} /> : null}
        </>
      )}
    </section>
  );
}

function Wifi({ nome, senha }: { nome: string; senha: string }) {
  return (
    <p className="vqr-wifi" data-testid="texto-wifi">
      Wi-Fi: <strong>{nome}</strong>
      {senha ? (
        <>
          {" · "}Senha: <strong>{senha}</strong>
        </>
      ) : null}
    </p>
  );
}

function Desenho({ mesa, lado, caixaMm }: { mesa: QrDaMesa; lado: number; caixaMm: number }) {
  return (
    <svg
      role="img"
      aria-label={`QR code da Mesa ${mesa.numero}`}
      data-testid="qr-da-mesa"
      data-endereco={mesa.endereco}
      data-modulos={mesa.modulos}
      viewBox={`0 0 ${lado} ${lado}`}
      shapeRendering="crispEdges"
      className="vqr-qr"
      style={{ width: `${caixaMm}mm`, height: `${caixaMm}mm` }}
    >
      <rect width={lado} height={lado} fill="#ffffff" />
      <path d={mesa.caminho} fill="#000000" />
    </svg>
  );
}

/**
 * O CSS da folha. Em milímetros de verdade (a folha impressa tem o tamanho do modelo). As cores são fixas
 * (#000 sobre #fff) para a impressão sair preto no branco mesmo com a tela em tema escuro.
 */
function estiloDaImpressao(larguraMm: number, alturaMm: number): string {
  return `
.vqr-folha {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  background: #ffffff;
  color: #000000;
  overflow: hidden;
  text-align: center;
  border: 0.3mm solid #000000;
  font-family: var(--font-sans);
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
.vqr-folha p, .vqr-folha ol { margin: 0; }
.vqr-folha ol { padding: 0; list-style: none; }
.vqr-qr { display: block; flex: none; background: #ffffff; }
.vqr-a6 { width: 105mm; height: 148mm; padding: 5mm 6mm 4mm; justify-content: space-between; }
.vqr-a6 .vqr-nome { font-size: 20pt; font-weight: 800; letter-spacing: 0.12em; text-transform: uppercase; line-height: 1.1; }
.vqr-a6 .vqr-chamada { font-size: 14pt; font-weight: 700; line-height: 1.15; }
.vqr-a6 .vqr-passos { font-size: 11pt; line-height: 1.35; text-align: left; }
.vqr-a6 .vqr-mesa { font-size: 28pt; font-weight: 800; line-height: 1; letter-spacing: 0.04em; }
.vqr-a6 .vqr-ajuda { font-size: 11pt; font-weight: 700; line-height: 1.2; }
.vqr-a6 .vqr-wifi { font-size: 10pt; line-height: 1.2; overflow-wrap: anywhere; }
.vqr-etiqueta { width: 70mm; height: 70mm; padding: 1.8mm 2.5mm 1.6mm; justify-content: space-between; }
.vqr-etiqueta .vqr-topo { display: flex; width: 100%; align-items: baseline; justify-content: space-between; gap: 2mm; }
.vqr-etiqueta .vqr-nome { font-size: 9pt; font-weight: 800; letter-spacing: 0.1em; text-transform: uppercase; line-height: 1.1; text-align: left; }
.vqr-etiqueta .vqr-mesa { font-size: 15pt; font-weight: 800; line-height: 1; white-space: nowrap; }
.vqr-etiqueta .vqr-chamada { font-size: 8pt; font-weight: 700; line-height: 1.1; }
.vqr-etiqueta .vqr-ajuda { font-size: 6.5pt; font-weight: 700; line-height: 1.1; }
.vqr-etiqueta .vqr-wifi { font-size: 6pt; line-height: 1.1; overflow-wrap: anywhere; }

@page { size: ${larguraMm}mm ${alturaMm}mm; margin: 0; }
@media print {
  html, body { background: #ffffff !important; margin: 0 !important; padding: 0 !important; }
  .vqr-impressao { background: #ffffff !important; min-height: 0 !important; }
  .vqr-controles { display: none !important; }
  .vqr-folhas { display: block !important; max-width: none !important; margin: 0 !important; padding: 0 !important; }
  .vqr-folha { margin: 0 !important; break-after: page; page-break-after: always; break-inside: avoid; }
  .vqr-folha:last-child { break-after: auto; page-break-after: auto; }
}
`;
}
