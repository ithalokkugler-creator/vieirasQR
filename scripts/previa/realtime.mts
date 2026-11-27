import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type RawData, type WebSocket } from "ws";
import type { Autenticacao, JwtPayload } from "./auth.mts";
import type { BancoPrevia } from "./banco.mts";

/**
 * Realtime simulado da prévia (o suficiente para o painel do balcão).
 *
 * Protocolo (realtime-js 2.119.0, vsn 2.0.0): cada frame de texto é um array JSON
 * `[join_ref, ref, topic, event, payload]`. Aqui:
 *
 *   phx_join      entra no canal `realtime:<topico>`. Canal privado: confere o JWT e roda a policy de
 *                 `realtime.messages` no PGlite como `authenticated`, com os claims e o
 *                 `realtime.topic` daquele tópico. Sem permissão: phx_reply de erro (o painel vê
 *                 CHANNEL_ERROR e usa a rebusca).
 *   heartbeat     (tópico `phoenix`) responde ok.
 *   access_token  renovação do token: confere de novo o JWT e a policy; se não passar, fecha o canal.
 *   phx_leave     sai do canal (phx_reply ok + phx_close).
 *
 * Entrega: o gatilho do banco (`private.notify_balcao`) chama `realtime.send`, que grava em
 * `realtime.messages`. Depois de cada transação de escrita de quem não é admin (`banco.aoEscrever`)
 * o servidor lê as linhas novas e as repassa, como `broadcast`, a quem está inscrito no tópico.
 * Só broadcast (o app não usa presence nem postgres_changes).
 */

type Canal = {
  joinRef: string | null;
  topicoCompleto: string;
  topico: string;
  privado: boolean;
  token: string | null;
  claims: JwtPayload | null;
};

type Conexao = { socket: WebSocket; canais: Map<string, Canal> };

export type RealtimeSimulado = {
  /** Repassa os avisos novos agora (também é chamado sozinho depois de cada escrita). */
  varrer(): Promise<void>;
  /** Esquece o que já foi lido (depois de restaurar o banco). */
  reiniciar(): void;
  /** Quantos canais estão inscritos (para testes e para o quadro). */
  inscritos(): number;
  fechar(): Promise<void>;
};

const CAMINHO = "/realtime/v1/websocket";
const LIMITE_QUADRO = 256 * 1024;

export async function anexarRealtime(
  servidor: Server,
  opcoes: {
    banco: BancoPrevia;
    auth: Autenticacao;
    chaves: string[];
    log?: (linha: string) => void;
  },
): Promise<RealtimeSimulado> {
  const { banco, auth, chaves } = opcoes;
  const log = opcoes.log ?? (() => undefined);
  const depurar = process.env.PREVIA_DEPURAR_REALTIME === "1";
  const rastro = (linha: string) => {
    if (depurar) log(`[realtime] ${linha}`);
  };
  const wss = new WebSocketServer({ noServer: true, maxPayload: LIMITE_QUADRO });
  const conexoes = new Set<Conexao>();
  let cursor: string | null = null;

  async function iniciarCursor() {
    cursor = await banco.admin(async (q) => {
      const { rows } = await q.query<{ t: string | null }>(
        "select max(inserted_at)::text as t from realtime.messages",
      );
      return rows[0].t;
    });
  }
  await iniciarCursor();

  // ---- autorização ------------------------------------------------------------------------------

  /** A policy de `realtime.messages` deixa este usuário ler o tópico? (Roda e desfaz.) */
  async function podeReceber(claims: JwtPayload, topico: string): Promise<boolean> {
    class Desfazer extends Error {}
    let permitido = false;
    try {
      await banco.admin(async (q) => {
        // Uma linha de prova (como administrador) e a pergunta: "este papel enxerga esta linha?"
        const prova = await q.query<{ id: string }>(
          `insert into realtime.messages (topic, extension, payload, event, private)
           values ($1, 'broadcast', '{}'::jsonb, 'prova', true) returning id`,
          [topico],
        );
        await q.exec("set local role authenticated");
        await q.query("select set_config('request.jwt.claims', $1, true)", [
          JSON.stringify(claims),
        ]);
        await q.query("select set_config('realtime.topic', $1, true)", [topico]);
        const visto = await q.query<{ n: number }>(
          "select count(*)::int as n from realtime.messages where id = $1",
          [prova.rows[0].id],
        );
        permitido = visto.rows[0].n > 0;
        throw new Desfazer();
      });
    } catch (erro) {
      if (!(erro instanceof Desfazer)) throw erro;
    }
    return permitido;
  }

  /** Confere o token e a policy. Devolve os claims, ou o motivo da recusa. */
  async function autorizar(
    token: string | null,
    topico: string,
  ): Promise<{ ok: true; claims: JwtPayload } | { ok: false; motivo: string }> {
    if (!token) return { ok: false, motivo: "Auth is required for private channels" };
    const lido = auth.verificarJwt(token);
    if (!lido.ok) return { ok: false, motivo: `Unauthorized: ${lido.motivo}` };
    if (!(await podeReceber(lido.claims, topico))) {
      return {
        ok: false,
        motivo: `You do not have permissions to read from this Channel topic: ${topico}`,
      };
    }
    return { ok: true, claims: lido.claims };
  }

  // ---- protocolo --------------------------------------------------------------------------------

  const enviar = (c: Conexao, quadro: unknown[]) => {
    if (c.socket.readyState === c.socket.OPEN) c.socket.send(JSON.stringify(quadro));
  };
  const responder = (
    c: Conexao,
    joinRef: string | null,
    ref: string | null,
    topic: string,
    status: "ok" | "error",
    response: unknown = {},
  ) => enviar(c, [joinRef, ref, topic, "phx_reply", { status, response }]);

  async function tratar(c: Conexao, bruto: RawData, binario: boolean) {
    if (binario) return; // o painel só recebe; nada de broadcast binário vindo do cliente
    let quadro: unknown;
    try {
      quadro = JSON.parse(bruto.toString());
    } catch {
      return;
    }
    if (!Array.isArray(quadro) || quadro.length !== 5) return;
    const [joinRef, ref, topic, evento, payload] = quadro as [
      string | null,
      string | null,
      string,
      string,
      Record<string, unknown> | null,
    ];
    if (typeof topic !== "string" || typeof evento !== "string") return;

    if (topic === "phoenix") {
      if (evento === "heartbeat") responder(c, null, ref, "phoenix", "ok");
      return;
    }

    const topico = topic.replace(/^realtime:/, "");
    const canal = c.canais.get(topic);

    rastro(`quadro ${evento} ${topic}`);
    if (evento === "phx_join") {
      const config = (payload?.config ?? {}) as { private?: boolean };
      const token = typeof payload?.access_token === "string" ? payload.access_token : null;
      const privado = config.private === true;
      let claims: JwtPayload | null = null;
      if (privado) {
        const r = await autorizar(token, topico);
        if (!r.ok) {
          responder(c, joinRef, ref, topic, "error", { reason: r.motivo });
          return;
        }
        claims = r.claims;
      }
      c.canais.set(topic, { joinRef, topicoCompleto: topic, topico, privado, token, claims });
      responder(c, joinRef, ref, topic, "ok", { postgres_changes: [] });
      enviar(c, [
        joinRef,
        null,
        topic,
        "system",
        { extension: "system", status: "ok", message: "Subscribed to channel", channel: topico },
      ]);
      return;
    }

    if (evento === "access_token") {
      if (!canal) return responder(c, joinRef, ref, topic, "ok");
      const token = typeof payload?.access_token === "string" ? payload.access_token : null;
      if (canal.privado) {
        const r = await autorizar(token, canal.topico);
        if (!r.ok) {
          responder(c, canal.joinRef, ref, topic, "error", { reason: r.motivo });
          c.canais.delete(topic);
          enviar(c, [canal.joinRef, null, topic, "phx_close", {}]);
          return;
        }
        canal.claims = r.claims;
      }
      canal.token = token;
      return responder(c, canal.joinRef, ref, topic, "ok");
    }

    if (evento === "phx_leave") {
      c.canais.delete(topic);
      responder(c, joinRef, ref, topic, "ok");
      enviar(c, [joinRef, null, topic, "phx_close", {}]);
      return;
    }

    // broadcast/presence enviados pelo cliente e qualquer outro evento: o app não os usa; só confirma.
    if (ref) responder(c, joinRef, ref, topic, "ok");
  }

  // ---- upgrade ----------------------------------------------------------------------------------

  servidor.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(req.url ?? "/", "http://local");
    rastro(`upgrade ${url.pathname}`);
    const recusar = (status: string) => {
      socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    };
    if (url.pathname !== CAMINHO) return recusar("404 Not Found");
    if (!chaves.includes(url.searchParams.get("apikey") ?? "")) return recusar("401 Unauthorized");
    if ((url.searchParams.get("vsn") ?? "2.0.0") !== "2.0.0") return recusar("400 Bad Request");

    wss.handleUpgrade(req, socket, head, (ws) => {
      const c: Conexao = { socket: ws, canais: new Map() };
      conexoes.add(c);
      ws.on("message", (dados, binario) => {
        tratar(c, dados, binario).catch((erro) => {
          log(`[realtime] erro: ${(erro as Error).stack ?? erro}`);
        });
      });
      ws.on("close", () => conexoes.delete(c));
      ws.on("error", () => conexoes.delete(c));
    });
  });

  // ---- entrega ----------------------------------------------------------------------------------

  type LinhaAviso = { topic: string; event: string; payload: unknown; private: boolean; t: string };
  let varrendo = false;
  let denovo = false;

  async function varrerUma() {
    const novas = await banco.admin(async (q) => {
      const { rows } = await q.query<LinhaAviso>(
        `select topic, event, payload, private, inserted_at::text as t
           from realtime.messages
          where extension = 'broadcast' and event <> 'prova'
            and ($1::timestamp is null or inserted_at > $1::timestamp)
          order by inserted_at, id`,
        [cursor],
      );
      if (rows.length > 0) {
        // limpa o que já ficou velho (o banco da prévia não precisa guardar avisos)
        await q.query(
          "delete from realtime.messages where inserted_at < now() - interval '10 minutes'",
        );
      }
      return rows;
    });
    if (novas.length === 0) return;
    cursor = novas[novas.length - 1].t;
    const agora = Date.now() / 1000;
    for (const aviso of novas) {
      for (const c of conexoes) {
        for (const canal of c.canais.values()) {
          if (canal.topico !== aviso.topic) continue;
          if (aviso.private && !canal.privado) continue;
          if (canal.privado && (!canal.claims || (canal.claims.exp ?? 0) <= agora)) continue;
          enviar(c, [
            canal.joinRef,
            null,
            canal.topicoCompleto,
            "broadcast",
            { type: "broadcast", event: aviso.event, payload: aviso.payload },
          ]);
        }
      }
    }
  }

  async function varrer() {
    if (varrendo) {
      denovo = true;
      return;
    }
    varrendo = true;
    try {
      do {
        denovo = false;
        await varrerUma();
      } while (denovo);
    } finally {
      varrendo = false;
    }
  }

  const gancho = () => {
    varrer().catch((erro) => log(`[realtime] varredura falhou: ${(erro as Error).message}`));
  };
  banco.aoEscrever = gancho;

  return {
    varrer,
    reiniciar: () => {
      cursor = null;
    },
    inscritos: () => [...conexoes].reduce((n, c) => n + c.canais.size, 0),
    fechar: async () => {
      if (banco.aoEscrever === gancho) banco.aoEscrever = undefined;
      for (const c of conexoes) c.socket.terminate();
      await new Promise<void>((resolver) => wss.close(() => resolver()));
    },
  };
}
