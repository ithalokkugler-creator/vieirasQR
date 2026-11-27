import type { NextRequest } from "next/server";
import { checkAccess } from "@/lib/auth/access";
import { getSessionState } from "@/lib/auth/session";
import { montarCsv, nomeDoArquivo } from "@/lib/estatisticas/csv";
import { diasDoPeriodo, ehDataISO, LIMITE_DE_DIAS } from "@/lib/estatisticas/periodo";
import { lerLinhasDaPlanilha } from "@/lib/estatisticas/servidor";

/**
 * "Baixar planilha (CSV)" (D1): `GET /dono/exportar?de=AAAA-MM-DD&ate=AAAA-MM-DD`. Só o dono. O proxy já
 * barra quem não entrou e devolve 403 ao funcionário; aqui o papel é conferido de novo, e a função do
 * banco (`stats_export`) confere pela terceira vez. O arquivo é o que está descrito em
 * src/lib/estatisticas/csv.ts (uma linha por item vendido, separador ";", BOM UTF-8).
 */

const SEM_CACHE = { "cache-control": "private, no-store" } as const;

function texto(corpo: string, status: number) {
  return new Response(corpo, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", ...SEM_CACHE },
  });
}

export async function GET(request: NextRequest) {
  const acesso = checkAccess(await getSessionState(), "owner");
  if (acesso.kind === "redirect") return texto("Entre para baixar a planilha.", 401);
  if (acesso.kind === "denied") return texto("Acesso negado: esta área é só do dono.", 403);

  const de = request.nextUrl.searchParams.get("de");
  const ate = request.nextUrl.searchParams.get("ate");
  if (!ehDataISO(de) || !ehDataISO(ate) || de > ate) {
    return texto("Período inválido. Use ?de=AAAA-MM-DD&ate=AAAA-MM-DD.", 400);
  }
  const periodo = { de, ate };
  if (diasDoPeriodo(periodo) > LIMITE_DE_DIAS) {
    return texto("O período pode ter no máximo 366 dias.", 400);
  }

  try {
    const resultado = await lerLinhasDaPlanilha(periodo);
    if (!resultado.ok) {
      if (resultado.code === "muitas_linhas") {
        return texto("Há itens demais neste período. Escolha um período menor.", 413);
      }
      if (resultado.code === "sem_permissao" || resultado.code === "somente_dono") {
        return texto("Acesso negado: esta área é só do dono.", 403);
      }
      return texto("Período inválido.", 400);
    }
    return new Response(montarCsv(resultado.rows), {
      status: 200,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${nomeDoArquivo(periodo)}"`,
        ...SEM_CACHE,
      },
    });
  } catch {
    return texto("Não foi possível gerar a planilha agora. Tente de novo em instantes.", 500);
  }
}
