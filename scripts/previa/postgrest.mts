import type { Ator, BancoPrevia, Consulta } from "./banco.mts";

/**
 * Faz o papel do PostgREST (rest/v1) para o que o app e os testes usam, executando tudo no PGlite
 * com o papel e os claims do JWT, então GRANTs e RLS valem como no Supabase de verdade.
 *
 * Cobre: GET/HEAD/POST/PATCH/DELETE em /rest/v1/<tabela> com `select` (colunas e apelidos),
 * filtros (eq, neq, gt, gte, lt, lte, like, ilike, is, in e `not.`), `order`, `limit`, `offset`,
 * `Prefer: return=representation | count=exact | resolution=...`, `Accept: ...object+json`, e
 * POST /rest/v1/rpc/<funcao> (e GET). NÃO cobre: recursos embutidos (`a(b)`), `or`/`and`, operadores
 * de array/JSON/texto completo, `Range`. Pedir o que não cobre devolve 400 com o motivo.
 *
 * Só enxerga o schema `public`, como o `config.toml` do projeto. Nomes de tabela, coluna e função
 * são validados e aspados; valores sempre vão como parâmetros.
 */

export class ErroRest extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: string | null = null,
    readonly hint: string | null = null,
  ) {
    super(message);
  }

  get corpo() {
    return { code: this.code, details: this.details, hint: this.hint, message: this.message };
  }
}

export type PedidoRest = {
  metodo: string;
  alvo: { tipo: "tabela" | "rpc"; nome: string };
  consulta: URLSearchParams;
  accept?: string;
  prefer?: string;
  /** Corpo JSON já lido (ou undefined). */
  corpo?: unknown;
};

export type RespostaRest = {
  status: number;
  corpo?: unknown;
  cabecalhos?: Record<string, string>;
};

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const RESERVADAS = new Set([
  "select",
  "order",
  "limit",
  "offset",
  "on_conflict",
  "columns",
  "apikey",
]);

function ident(nome: string): string {
  if (!IDENT.test(nome)) throw new ErroRest(400, "PGRST100", `Nome inválido: "${nome}"`);
  return `"${nome}"`;
}

function naoSuportado(o_que: string): never {
  throw new ErroRest(
    400,
    "PGRST100",
    `A prévia local não suporta ${o_que}.`,
    null,
    "Veja a seção 'Rodar sem Docker' do README.",
  );
}

/** Divide por vírgula fora de aspas e de parênteses. */
function dividir(texto: string): string[] {
  const partes: string[] = [];
  let atual = "";
  let aspas = false;
  let fundo = 0;
  for (const c of texto) {
    if (c === '"') aspas = !aspas;
    if (!aspas && c === "(") fundo++;
    if (!aspas && c === ")") fundo--;
    if (c === "," && !aspas && fundo === 0) {
      partes.push(atual);
      atual = "";
    } else {
      atual += c;
    }
  }
  partes.push(atual);
  return partes;
}

function colunasSelect(select: string | null): string {
  if (select === null || select.trim() === "") return `"t".*`;
  return dividir(select)
    .map((bruto) => {
      const p = bruto.replace(/\s+/g, "");
      if (p === "*") return `"t".*`;
      if (p.includes("(")) naoSuportado("recursos embutidos no select (ex.: tabela(coluna))");
      if (p.includes("::")) naoSuportado("conversão de tipo no select");
      const m = /^(?:([A-Za-z_][A-Za-z0-9_]*):)?([A-Za-z_][A-Za-z0-9_]*)$/.exec(p);
      if (!m) throw new ErroRest(400, "PGRST100", `Coluna inválida no select: "${bruto}"`);
      return m[1] ? `"t".${ident(m[2])} as ${ident(m[1])}` : `"t".${ident(m[2])}`;
    })
    .join(", ");
}

function listaIn(arg: string): string[] {
  const m = /^\(([\s\S]*)\)$/.exec(arg.trim());
  if (!m) throw new ErroRest(400, "PGRST100", `Lista inválida para "in": ${arg}`);
  if (m[1] === "") return [];
  return dividir(m[1]).map((item) => {
    const s = item.trim();
    return s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1).replace(/\\(.)/g, "$1") : s;
  });
}

const OPERADORES: Record<string, string> = {
  eq: "=",
  neq: "<>",
  gt: ">",
  gte: ">=",
  lt: "<",
  lte: "<=",
  like: "like",
  ilike: "ilike",
};

function montarWhere(consulta: URLSearchParams, valores: unknown[]): string {
  const condicoes: string[] = [];
  const novo = (v: unknown) => {
    valores.push(v);
    return `$${valores.length}`;
  };
  for (const [chave, bruto] of consulta.entries()) {
    if (RESERVADAS.has(chave)) continue;
    if (chave === "or" || chave === "and" || chave === "not") naoSuportado(`o filtro "${chave}"`);
    if (chave.includes(".") || chave.includes("(")) naoSuportado("filtros em recursos embutidos");
    const coluna = `"t".${ident(chave)}`;
    let resto = bruto;
    const negar = resto.startsWith("not.");
    if (negar) resto = resto.slice(4);
    const ponto = resto.indexOf(".");
    if (ponto < 0) throw new ErroRest(400, "PGRST100", `Filtro inválido em "${chave}": ${bruto}`);
    const op = resto.slice(0, ponto);
    const arg = resto.slice(ponto + 1);

    let expressao: string;
    if (op in OPERADORES) {
      const valor = op === "like" || op === "ilike" ? arg.replaceAll("*", "%") : arg;
      expressao = `${coluna} ${OPERADORES[op]} ${novo(valor)}`;
    } else if (op === "is") {
      const m = arg.toLowerCase();
      if (!["null", "true", "false", "unknown"].includes(m)) {
        throw new ErroRest(400, "PGRST100", `Valor inválido para "is": ${arg}`);
      }
      expressao = `${coluna} is ${m}`;
    } else if (op === "in") {
      const itens = listaIn(arg);
      expressao = itens.length === 0 ? "false" : `${coluna} in (${itens.map(novo).join(", ")})`;
    } else {
      naoSuportado(`o operador "${op}"`);
    }
    condicoes.push(negar ? `not (${expressao})` : expressao);
  }
  return condicoes.length ? ` where ${condicoes.join(" and ")}` : "";
}

function montarOrdem(consulta: URLSearchParams): string {
  const ordem = consulta.get("order");
  if (!ordem) return "";
  const itens = dividir(ordem).map((item) => {
    const [coluna, ...mods] = item.trim().split(".");
    let sql = `"t".${ident(coluna)}`;
    for (const mod of mods) {
      if (mod === "asc" || mod === "desc") sql += ` ${mod}`;
      else if (mod === "nullsfirst") sql += " nulls first";
      else if (mod === "nullslast") sql += " nulls last";
      else throw new ErroRest(400, "PGRST100", `Ordem inválida: ${item}`);
    }
    return sql;
  });
  return ` order by ${itens.join(", ")}`;
}

function inteiro(consulta: URLSearchParams, nome: string): number | null {
  const v = consulta.get(nome);
  if (v === null) return null;
  if (!/^\d{1,9}$/.test(v)) throw new ErroRest(400, "PGRST100", `"${nome}" precisa ser um inteiro`);
  return Number(v);
}

function preferencias(prefer: string | undefined): Map<string, string> {
  const mapa = new Map<string, string>();
  for (const parte of (prefer ?? "").split(",")) {
    const [k, v] = parte.trim().split("=");
    if (k) mapa.set(k.trim(), (v ?? "").trim());
  }
  return mapa;
}

const querObjeto = (accept?: string) =>
  Boolean(accept?.includes("application/vnd.pgrst.object+json"));

function comoObjeto(linhas: unknown[]): unknown {
  if (linhas.length !== 1) {
    throw new ErroRest(
      406,
      "PGRST116",
      "Cannot coerce the result to a single JSON object",
      `The result contains ${linhas.length} rows`,
    );
  }
  return linhas[0];
}

type LinhaR = { r: unknown; total?: number };

async function lerLinhas(q: Consulta, sql: string, valores: unknown[]) {
  const { rows } = await q.query<LinhaR>(sql, valores);
  return rows[0];
}

// ---- tabelas ------------------------------------------------------------------------------------

function colunasDoCorpo(corpo: unknown): { colunas: string[]; lista: Record<string, unknown>[] } {
  const lista = Array.isArray(corpo) ? corpo : [corpo];
  if (lista.some((x) => typeof x !== "object" || x === null || Array.isArray(x))) {
    throw new ErroRest(400, "PGRST102", "Corpo da requisição inválido: esperado um objeto JSON");
  }
  const colunas = [...new Set(lista.flatMap((x) => Object.keys(x as object)))];
  colunas.forEach(ident);
  return { colunas, lista: lista as Record<string, unknown>[] };
}

async function rodarTabela(q: Consulta, pedido: PedidoRest): Promise<RespostaRest> {
  const tab = ident(pedido.alvo.nome);
  const pref = preferencias(pedido.prefer);
  const objeto = querObjeto(pedido.accept);
  const retornaCorpo = pref.get("return") === "representation";
  const cols = colunasSelect(pedido.consulta.get("select"));
  const valores: unknown[] = [];

  if (pedido.metodo === "GET" || pedido.metodo === "HEAD") {
    const where = montarWhere(pedido.consulta, valores);
    const limite = inteiro(pedido.consulta, "limit");
    const deslocamento = inteiro(pedido.consulta, "offset");
    const contar = pref.get("count") === "exact";
    const sql =
      `select coalesce(jsonb_agg(to_jsonb(_r)), '[]'::jsonb) as r` +
      (contar ? `, (select count(*)::int from public.${tab} as "t"${where}) as total` : "") +
      ` from (select ${cols} from public.${tab} as "t"${where}${montarOrdem(pedido.consulta)}` +
      `${limite !== null ? ` limit ${limite}` : ""}${deslocamento !== null ? ` offset ${deslocamento}` : ""}) _r`;
    const linha = await lerLinhas(q, sql, valores);
    const linhas = linha.r as unknown[];
    const cabecalhos: Record<string, string> = {};
    if (contar) {
      const ini = deslocamento ?? 0;
      cabecalhos["content-range"] =
        linhas.length === 0
          ? `*/${linha.total}`
          : `${ini}-${ini + linhas.length - 1}/${linha.total}`;
    }
    if (pedido.metodo === "HEAD") return { status: 200, cabecalhos };
    return { status: 200, corpo: objeto ? comoObjeto(linhas) : linhas, cabecalhos };
  }

  if (pedido.metodo === "POST") {
    const { colunas, lista } = colunasDoCorpo(pedido.corpo);
    if (lista.length === 0 || colunas.length === 0) {
      return { status: 201, corpo: retornaCorpo ? [] : undefined };
    }
    const nomes = colunas.map(ident).join(", ");
    const origem = colunas.map((c) => `_j.${ident(c)}`).join(", ");
    let conflito = "";
    const resolucao = pref.get("resolution");
    if (resolucao) {
      const alvo = pedido.consulta.get("on_conflict");
      const alvoSql = alvo
        ? ` (${alvo
            .split(",")
            .map((c) => ident(c.trim()))
            .join(", ")})`
        : "";
      if (resolucao === "ignore-duplicates") conflito = ` on conflict${alvoSql} do nothing`;
      else if (resolucao === "merge-duplicates") {
        if (!alvo) throw new ErroRest(400, "PGRST100", "merge-duplicates exige on_conflict");
        conflito =
          ` on conflict${alvoSql} do update set ` +
          colunas.map((c) => `${ident(c)} = excluded.${ident(c)}`).join(", ");
      }
    }
    valores.push(JSON.stringify(lista));
    const sql =
      `with _m as (insert into public.${tab} as "t" (${nomes}) ` +
      `select ${origem} from json_populate_recordset(null::public.${tab}, $1::json) as _j` +
      `${conflito} returning ${cols}) ` +
      `select coalesce(jsonb_agg(to_jsonb(_m)), '[]'::jsonb) as r from _m`;
    const linhas = (await lerLinhas(q, sql, valores)).r as unknown[];
    if (objeto) comoObjeto(linhas);
    return retornaCorpo ? { status: 201, corpo: objeto ? linhas[0] : linhas } : { status: 201 };
  }

  if (pedido.metodo === "PATCH") {
    const { colunas } = colunasDoCorpo(pedido.corpo);
    if (colunas.length === 0) throw new ErroRest(400, "PGRST102", "Nada para atualizar");
    valores.push(JSON.stringify(pedido.corpo));
    const where = montarWhere(pedido.consulta, valores);
    const atribuicoes = colunas.map((c) => `${ident(c)} = _j.${ident(c)}`).join(", ");
    const sql =
      `with _m as (update public.${tab} as "t" set ${atribuicoes} ` +
      `from (select * from json_populate_record(null::public.${tab}, $1::json)) as _j` +
      `${where} returning ${cols}) ` +
      `select coalesce(jsonb_agg(to_jsonb(_m)), '[]'::jsonb) as r from _m`;
    const linhas = (await lerLinhas(q, sql, valores)).r as unknown[];
    if (objeto) comoObjeto(linhas);
    return retornaCorpo ? { status: 200, corpo: objeto ? linhas[0] : linhas } : { status: 204 };
  }

  if (pedido.metodo === "DELETE") {
    const where = montarWhere(pedido.consulta, valores);
    const sql =
      `with _m as (delete from public.${tab} as "t"${where} returning ${cols}) ` +
      `select coalesce(jsonb_agg(to_jsonb(_m)), '[]'::jsonb) as r from _m`;
    const linhas = (await lerLinhas(q, sql, valores)).r as unknown[];
    if (objeto) comoObjeto(linhas);
    return retornaCorpo ? { status: 200, corpo: objeto ? linhas[0] : linhas } : { status: 204 };
  }

  throw new ErroRest(405, "PGRST117", `Método ${pedido.metodo} não permitido`);
}

// ---- funções (rpc) ------------------------------------------------------------------------------

type AssinaturaFuncao = {
  nomes: string[] | null;
  tipos: string[];
  padroes: number;
  conjunto: boolean;
  retorno: string;
};

async function rodarRpc(q: Consulta, pedido: PedidoRest): Promise<RespostaRest> {
  const nome = pedido.alvo.nome;
  const funcao = ident(nome);

  let args: Record<string, unknown>;
  if (pedido.metodo === "POST") {
    const c = pedido.corpo ?? {};
    if (typeof c !== "object" || c === null || Array.isArray(c)) {
      throw new ErroRest(400, "PGRST102", "Os argumentos da função precisam ser um objeto JSON");
    }
    args = c as Record<string, unknown>;
  } else if (pedido.metodo === "GET" || pedido.metodo === "HEAD") {
    args = Object.fromEntries(pedido.consulta.entries());
  } else {
    throw new ErroRest(405, "PGRST117", `Método ${pedido.metodo} não permitido`);
  }

  const { rows } = await q.query<AssinaturaFuncao>(
    `select p.proargnames as nomes,
            (select coalesce(array_agg(format_type(t, null) order by o), '{}')
               from unnest(p.proargtypes::oid[]) with ordinality as x(t, o)) as tipos,
            p.pronargdefaults::int as padroes, p.proretset as conjunto,
            format_type(p.prorettype, null) as retorno
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = $1`,
    [nome],
  );
  const chaves = Object.keys(args);
  const escolhida = rows.find((f) => {
    const nomes = (f.nomes ?? []).slice(0, f.tipos.length);
    const obrigatorios = nomes.slice(0, nomes.length - f.padroes);
    return chaves.every((k) => nomes.includes(k)) && obrigatorios.every((n) => chaves.includes(n));
  });
  if (!escolhida) {
    throw new ErroRest(
      404,
      "PGRST202",
      `Could not find the function public.${nome}(${[...chaves].sort().join(", ")}) in the schema cache`,
      null,
      "Perhaps you meant to call a different function.",
    );
  }

  const nomes = (escolhida.nomes ?? []).slice(0, escolhida.tipos.length);
  const partes: string[] = [];
  nomes.forEach((n, i) => {
    if (!chaves.includes(n)) return;
    if (!IDENT.test(n)) throw new ErroRest(400, "PGRST100", `Argumento inválido: ${n}`);
    const tipo = escolhida.tipos[i];
    const campo = `$1::jsonb`;
    let expressao: string;
    if (tipo.endsWith("[]")) {
      // lista JSON de valores simples (uuid[], text[], integer[]...): o PostgREST também aceita
      if (tipo.slice(0, -2).includes("[")) naoSuportado(`listas de listas (${tipo})`);
      expressao = `case jsonb_typeof(${campo} -> '${n}') when 'array' then array(select jsonb_array_elements_text(${campo} -> '${n}'))::${tipo} end`;
    } else if (tipo === "jsonb") expressao = `nullif(${campo} -> '${n}', 'null'::jsonb)`;
    else if (tipo === "json") expressao = `nullif(${campo} -> '${n}', 'null'::jsonb)::json`;
    else expressao = `(${campo} ->> '${n}')::${tipo}`;
    partes.push(`${ident(n)} := ${expressao}`);
  });
  const chamada = `public.${funcao}(${partes.join(", ")})`;

  let sql: string;
  if (escolhida.retorno === "void") sql = `select ${chamada}, null::jsonb as r`;
  else if (escolhida.conjunto) {
    sql = `select coalesce(jsonb_agg(to_jsonb(_f)), '[]'::jsonb) as r from ${chamada} as _f`;
  } else sql = `select to_jsonb(${chamada}) as r`;

  // sem argumentos, o $1 não aparece na consulta: não pode ir parâmetro nenhum
  const { rows: saida } = await q.query<LinhaR>(sql, partes.length ? [JSON.stringify(args)] : []);
  if (escolhida.retorno === "void") return { status: 204 };
  const r = saida[0]?.r ?? null;
  return {
    status: 200,
    corpo: escolhida.conjunto && querObjeto(pedido.accept) ? comoObjeto(r as unknown[]) : r,
  };
}

// ---- erros do Postgres --------------------------------------------------------------------------

type ErroPg = { code?: string; message?: string; detail?: string; hint?: string };

function ehErroPg(e: unknown): e is ErroPg {
  return typeof e === "object" && e !== null && typeof (e as ErroPg).code === "string";
}

/** Mesmo mapeamento de status do PostgREST (SQLSTATE -> HTTP). */
export function erroDoPostgres(e: ErroPg, papel: Ator["papel"]): ErroRest {
  const code = e.code ?? "XX000";
  let status = 400;
  if (code === "42501") status = papel === "anon" ? 401 : 403;
  else if (code === "42P01" || code === "42883") status = 404;
  else if (code === "23505" || code === "23503" || code === "40001" || code === "40P01")
    status = 409;
  else if (code === "P0001") status = 400;
  else if (code.startsWith("57") || code.startsWith("53") || code.startsWith("XX")) status = 500;
  return new ErroRest(status, code, e.message ?? "Erro do banco", e.detail ?? null, e.hint ?? null);
}

/** Executa o pedido como `ator`. Nunca lança por erro do pedido: devolve a resposta de erro do PostgREST. */
export async function executarRest(
  banco: BancoPrevia,
  ator: Ator,
  pedido: PedidoRest,
): Promise<RespostaRest> {
  try {
    return await banco.comoAtor(ator, (q) =>
      pedido.alvo.tipo === "rpc" ? rodarRpc(q, pedido) : rodarTabela(q, pedido),
    );
  } catch (e) {
    if (e instanceof ErroRest) return { status: e.status, corpo: e.corpo };
    if (ehErroPg(e)) {
      const erro = erroDoPostgres(e, ator.papel);
      return { status: erro.status, corpo: erro.corpo };
    }
    throw e;
  }
}
