import type { LinhaDaPlanilha } from "./contratos";
import { ROTULO_DA_ORIGEM } from "./formato";
import type { Periodo } from "./periodo";

/**
 * A planilha "Baixar planilha (CSV)" do período.
 *
 * ESCOLHA: UMA LINHA POR ITEM VENDIDO (uma bebida de um pedido entregue), não por pedido. Com um item por
 * linha o dono filtra e soma no Excel do jeito que quiser (por bebida, por mesa, por comanda, por ficha
 * ou por hora), e a soma da coluna "Total (R$)" é exatamente "Vendas registradas" da tela. Só pedidos
 * ENTREGUES; nada de teste nem de cancelado. Nome e preço são os gravados no pedido.
 *
 * COLUNAS (13): Dia de operação; Data e hora do pedido; Pedido nº; Mesa; Comanda; Ficha; Origem; Bebida;
 * Categoria; Quantidade; Preço unitário (R$); Total (R$); Tempo até entregar (s).
 * PRIVACIDADE: nunca expõe `client_id` (UUID do aparelho) nem UUID completo. `Comanda` usa o código
 * curto prefixado com `#` (impedindo o Excel de converter códigos como `1234E5` em notação científica),
 * e `Ficha` traz apenas o rótulo legível ("Ficha 1", "Ficha 2 (João)" ou "Balcão").
 *
 * FORMATO para abrir certo no Excel brasileiro: separador ";" (a vírgula é o separador decimal),
 * números com vírgula decimal ("14,00"), quebra de linha CRLF e BOM UTF-8 no começo (sem ele o Excel
 * estraga os acentos). Texto que começa com = + - @ ganha um apóstrofo na frente, para uma planilha
 * não executar como fórmula o que veio de um nome de bebida ou apelido de ficha.
 */

export const SEPARADOR = ";";
export const BOM = "﻿";
const QUEBRA = "\r\n";

export const COLUNAS = [
  "Dia de operação",
  "Data e hora do pedido",
  "Pedido nº",
  "Mesa",
  "Comanda",
  "Ficha",
  "Origem",
  "Bebida",
  "Categoria",
  "Quantidade",
  "Preço unitário (R$)",
  "Total (R$)",
  "Tempo até entregar (s)",
] as const;

/** Centavos como o Excel brasileiro lê: 1400 -> "14,00", 123456 -> "1234,56" (sem ponto de milhar). */
export function centavosParaPlanilha(centavos: number): string {
  const sinal = centavos < 0 ? "-" : "";
  const abs = Math.abs(Math.round(centavos));
  return `${sinal}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, "0")}`;
}

/** Uma célula de texto: protege contra fórmula e aspas, e põe entre aspas quando precisa. */
export function celula(valor: string | number | null | undefined): string {
  if (valor === null || valor === undefined) return "";
  let texto = String(valor);
  if (/^[=+\-@\t\r]/.test(texto) && typeof valor === "string") texto = `'${texto}`;
  if (/[";\r\n]/.test(texto)) texto = `"${texto.replaceAll('"', '""')}"`;
  return texto;
}

/** "2026-11-13 20:00:00" -> "13/11/2026 20:00". */
function dataEHora(local: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/.exec(local);
  return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}` : local;
}

function dataBr(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

/** Prefixo # impede o Excel de converter códigos só numéricos ou "1234E5" em número/notação científica. */
function codigoDaComanda(codigo: string | null | undefined): string {
  if (!codigo) return "";
  return codigo.startsWith("#") ? codigo : `#${codigo}`;
}

/** O arquivo inteiro (com o BOM). */
export function montarCsv(linhas: LinhaDaPlanilha[]): string {
  const corpo = linhas.map((l) =>
    [
      dataBr(l.day),
      dataEHora(l.created_at_local),
      l.order_number,
      l.table_number ?? "",
      codigoDaComanda(l.session_code),
      l.tab_label ?? (l.source === "staff" ? "Balcão" : ""),
      ROTULO_DA_ORIGEM[l.source],
      l.product_name,
      l.category ?? "",
      l.quantity,
      centavosParaPlanilha(l.unit_price_cents),
      centavosParaPlanilha(l.total_cents),
      l.deliver_s ?? "",
    ]
      .map(celula)
      .join(SEPARADOR),
  );
  return BOM + [COLUNAS.map(celula).join(SEPARADOR), ...corpo].join(QUEBRA) + QUEBRA;
}

/** "vendas-2026-11-13-a-2026-11-14.csv" (um dia só: "vendas-2026-11-13.csv"). */
export function nomeDoArquivo(p: Periodo): string {
  return p.de === p.ate ? `vendas-${p.de}.csv` : `vendas-${p.de}-a-${p.ate}.csv`;
}
