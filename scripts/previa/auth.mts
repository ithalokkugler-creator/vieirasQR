import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { BancoPrevia } from "./banco.mts";

/**
 * Login da prévia: faz o papel do GoTrue (Supabase Auth) para o que o app usa.
 *
 * - Senha: conferida NO BANCO, com o pgcrypto (`crypt`), contra o hash das contas do seed.
 * - Access token: JWT HS256 assinado com um segredo local (guardado na pasta da prévia). O supabase-js
 *   só valida JWT assimétrico por conta própria; para HS256 o `getClaims()` pergunta a /auth/v1/user,
 *   que confere a assinatura aqui. Sem JWKS.
 * - Refresh token: assinado (HMAC), sem estado no servidor, não gira. Vale enquanto a sessão não for
 *   encerrada (logout) e a conta existir e estiver ativa.
 * - Logout: a sessão (`session_id`) entra numa lista de encerradas, na memória.
 * - Admin (só com a chave secret): criar usuário, trocar senha e metadados, bloquear, buscar e apagar,
 *   como o `supabase.auth.admin` do supabase-js usa. A tela Equipe do dono (etapa 5) cria contas por aqui.
 */

export const DURACAO_TOKEN_S = 3600;

const b64u = (dados: Buffer | string) => Buffer.from(dados).toString("base64url");
const deB64u = (texto: string) => Buffer.from(texto, "base64url");

export type JwtPayload = {
  iss: string;
  aud: string;
  exp: number;
  iat: number;
  sub: string;
  email?: string;
  role: string;
  session_id: string;
  [outro: string]: unknown;
};

/** Segredo da prévia: o de `PREVIA_JWT_SECRET`, ou o do arquivo na pasta de dados (criado na hora). */
export function obterSegredo(pasta: string): string {
  const arquivo = path.join(pasta, "segredo-jwt.txt");
  if (existsSync(arquivo)) return readFileSync(arquivo, "utf8").trim();
  mkdirSync(pasta, { recursive: true });
  const novo = randomBytes(32).toString("hex");
  writeFileSync(arquivo, `${novo}\n`);
  return novo;
}

function assinatura(segredo: string, texto: string): Buffer {
  return createHmac("sha256", segredo).update(texto).digest();
}

function iguais(a: Buffer, b: Buffer) {
  return a.length === b.length && timingSafeEqual(a, b);
}

export type UsuarioAuth = {
  id: string;
  email: string;
  phone: string;
  aud: string;
  role: string;
  email_confirmed_at: string | null;
  confirmed_at: string | null;
  last_sign_in_at: string | null;
  app_metadata: Record<string, unknown>;
  user_metadata: Record<string, unknown>;
  identities: unknown[];
  created_at: string;
  updated_at: string;
  is_anonymous: boolean;
};

type LinhaUsuario = {
  id: string;
  email: string;
  banned_until: string | null;
  usuario: UsuarioAuth;
};

/** Expressão SQL que monta o usuário no formato do GoTrue (sem nenhum campo secreto). */
const USUARIO_JSON = `
  jsonb_build_object(
    'id', u.id,
    'aud', coalesce(u.aud, 'authenticated'),
    'role', coalesce(u.role, 'authenticated'),
    'email', u.email,
    'phone', coalesce(u.phone, ''),
    'email_confirmed_at', u.email_confirmed_at,
    'confirmed_at', u.confirmed_at,
    'last_sign_in_at', u.last_sign_in_at,
    'app_metadata', coalesce(u.raw_app_meta_data, '{}'::jsonb),
    'user_metadata', coalesce(u.raw_user_meta_data, '{}'::jsonb),
    'identities', coalesce((
      select jsonb_agg(jsonb_build_object(
        'identity_id', i.id, 'id', i.provider_id, 'user_id', i.user_id,
        'identity_data', i.identity_data, 'provider', i.provider,
        'last_sign_in_at', i.last_sign_in_at, 'created_at', i.created_at,
        'updated_at', i.updated_at, 'email', i.email))
      from auth.identities i where i.user_id = u.id), '[]'::jsonb),
    'created_at', u.created_at,
    'updated_at', u.updated_at,
    'is_anonymous', u.is_anonymous
  )`;

export type SessaoEmitida = {
  access_token: string;
  token_type: "bearer";
  expires_in: number;
  expires_at: number;
  refresh_token: string;
  user: UsuarioAuth;
};

export type ErroAuth = {
  status: number;
  corpo: { code: number; error_code: string; msg: string };
};

const EMAIL_VALIDO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function objetoOuVazio(valor: unknown): Record<string, unknown> {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor)
    ? (valor as Record<string, unknown>)
    : {};
}

export function erroAuth(status: number, error_code: string, msg: string): ErroAuth {
  return { status, corpo: { code: status, error_code, msg } };
}

export class Autenticacao {
  private readonly encerradas = new Set<string>();

  constructor(
    private readonly banco: BancoPrevia,
    private readonly segredo: string,
    /** Endereço público do Auth (vai no claim `iss`), ex.: http://127.0.0.1:54329/auth/v1 */
    private readonly emissor: () => string,
  ) {}

  // ---- JWT ------------------------------------------------------------------------------------

  assinarJwt(payload: JwtPayload): string {
    const cabecalho = b64u(JSON.stringify({ alg: "HS256", typ: "JWT" }));
    const corpo = b64u(JSON.stringify(payload));
    return `${cabecalho}.${corpo}.${b64u(assinatura(this.segredo, `${cabecalho}.${corpo}`))}`;
  }

  /** Confere assinatura e prazo. Devolve os claims, ou o motivo da recusa. */
  verificarJwt(
    token: string,
    opcoes: { ignorarPrazo?: boolean } = {},
  ): { ok: true; claims: JwtPayload } | { ok: false; motivo: string } {
    const partes = token.split(".");
    if (partes.length !== 3) return { ok: false, motivo: "JWT inválido" };
    const [cabecalho, corpo, assin] = partes;
    try {
      const alg = (JSON.parse(deB64u(cabecalho).toString("utf8")) as { alg?: string }).alg;
      if (alg !== "HS256") return { ok: false, motivo: "JWT inválido" };
      if (!iguais(deB64u(assin), assinatura(this.segredo, `${cabecalho}.${corpo}`))) {
        return { ok: false, motivo: "JWT inválido" };
      }
      const claims = JSON.parse(deB64u(corpo).toString("utf8")) as JwtPayload;
      if (opcoes.ignorarPrazo) return { ok: true, claims };
      if (typeof claims.exp !== "number" || claims.exp * 1000 <= Date.now()) {
        return { ok: false, motivo: "JWT expirado" };
      }
      if (this.encerradas.has(claims.session_id)) {
        return { ok: false, motivo: "Sessão encerrada" };
      }
      return { ok: true, claims };
    } catch {
      return { ok: false, motivo: "JWT inválido" };
    }
  }

  private assinarRefresh(sessionId: string, userId: string): string {
    const corpo = b64u(JSON.stringify({ s: sessionId, u: userId }));
    return `r1.${corpo}.${b64u(assinatura(this.segredo, `r1.${corpo}`))}`;
  }

  private lerRefresh(token: string): { sessionId: string; userId: string } | null {
    const partes = token.split(".");
    if (partes.length !== 3 || partes[0] !== "r1") return null;
    try {
      if (!iguais(deB64u(partes[2]), assinatura(this.segredo, `r1.${partes[1]}`))) return null;
      const { s, u } = JSON.parse(deB64u(partes[1]).toString("utf8")) as { s: string; u: string };
      return typeof s === "string" && typeof u === "string" ? { sessionId: s, userId: u } : null;
    } catch {
      return null;
    }
  }

  // ---- Usuários -------------------------------------------------------------------------------

  async buscarUsuarioPorId(id: string): Promise<LinhaUsuario | null> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    return this.banco.admin(async (q) => {
      const { rows } = await q.query<LinhaUsuario>(
        `select u.id, u.email, u.banned_until, ${USUARIO_JSON} as usuario
           from auth.users u where u.id = $1 and u.deleted_at is null`,
        [id],
      );
      return rows[0] ?? null;
    });
  }

  /** Login por e-mail e senha. A senha é conferida no banco (pgcrypto). */
  async entrarComSenha(email: string, senha: string): Promise<SessaoEmitida | ErroAuth> {
    const linha = await this.banco.admin(async (q) => {
      const { rows } = await q.query<LinhaUsuario & { senha_ok: boolean; confirmado: boolean }>(
        `select u.id, u.email, u.banned_until,
                (u.encrypted_password is not null and u.encrypted_password <> ''
                  and u.encrypted_password = extensions.crypt($2, u.encrypted_password)) as senha_ok,
                (u.email_confirmed_at is not null) as confirmado,
                ${USUARIO_JSON} as usuario
           from auth.users u
          where lower(u.email) = lower($1) and u.deleted_at is null`,
        [email, senha],
      );
      return rows[0] ?? null;
    });
    if (!linha || !linha.senha_ok) {
      return erroAuth(400, "invalid_credentials", "Invalid login credentials");
    }
    if (!linha.confirmado) return erroAuth(400, "email_not_confirmed", "Email not confirmed");
    if (linha.banned_until && new Date(linha.banned_until).getTime() > Date.now()) {
      return erroAuth(400, "user_banned", "User is banned");
    }
    await this.banco.admin((q) =>
      q.query("update auth.users set last_sign_in_at = now() where id = $1", [linha.id]),
    );
    return this.emitirSessao(linha.id);
  }

  /** Emite uma sessão nova para o usuário (sem pedir senha: só o servidor da prévia chama isto). */
  async emitirSessao(userId: string, sessionId?: string): Promise<SessaoEmitida | ErroAuth> {
    const linha = await this.buscarUsuarioPorId(userId);
    if (!linha) return erroAuth(400, "user_not_found", "User not found");
    return this.montarSessao(linha.usuario, sessionId ?? crypto.randomUUID());
  }

  private montarSessao(usuario: UsuarioAuth, sessionId: string): SessaoEmitida {
    const agora = Math.floor(Date.now() / 1000);
    const expiraEm = agora + DURACAO_TOKEN_S;
    const access_token = this.assinarJwt({
      iss: this.emissor(),
      aud: "authenticated",
      exp: expiraEm,
      iat: agora,
      sub: usuario.id,
      email: usuario.email,
      phone: usuario.phone,
      app_metadata: usuario.app_metadata,
      user_metadata: usuario.user_metadata,
      role: "authenticated",
      aal: "aal1",
      amr: [{ method: "password", timestamp: agora }],
      session_id: sessionId,
      is_anonymous: false,
    });
    return {
      access_token,
      token_type: "bearer",
      expires_in: DURACAO_TOKEN_S,
      expires_at: expiraEm,
      refresh_token: this.assinarRefresh(sessionId, usuario.id),
      user: usuario,
    };
  }

  /** Troca um refresh token por uma sessão nova (mesmo `session_id`). */
  async renovar(refreshToken: string): Promise<SessaoEmitida | ErroAuth> {
    const lido = this.lerRefresh(refreshToken);
    if (!lido || this.encerradas.has(lido.sessionId)) {
      return erroAuth(
        400,
        "refresh_token_not_found",
        "Invalid Refresh Token: Refresh Token Not Found",
      );
    }
    const linha = await this.buscarUsuarioPorId(lido.userId);
    if (!linha) {
      return erroAuth(
        400,
        "refresh_token_not_found",
        "Invalid Refresh Token: Refresh Token Not Found",
      );
    }
    return this.montarSessao(linha.usuario, lido.sessionId);
  }

  /** Usuário dono do access token (para GET /auth/v1/user). */
  async usuarioDoToken(token: string): Promise<UsuarioAuth | ErroAuth> {
    const resultado = this.verificarJwt(token);
    if (!resultado.ok) return erroAuth(401, "bad_jwt", `invalid JWT: ${resultado.motivo}`);
    const linha = await this.buscarUsuarioPorId(resultado.claims.sub);
    if (!linha) return erroAuth(403, "user_not_found", "User from sub claim in JWT does not exist");
    return linha.usuario;
  }

  // ---- Admin (chave secret) -------------------------------------------------------------------

  /** Mínimo de caracteres da senha: o mesmo do supabase/config.toml (minimum_password_length). */
  static readonly SENHA_MINIMA = 8;

  /** Cria um usuário (POST /admin/users). E-mail em minúsculas, como o GoTrue. Duplicado: 422 email_exists. */
  async criarUsuario(dados: {
    email?: unknown;
    password?: unknown;
    email_confirm?: unknown;
    user_metadata?: unknown;
    app_metadata?: unknown;
  }): Promise<UsuarioAuth | ErroAuth> {
    const email = typeof dados.email === "string" ? dados.email.trim().toLowerCase() : "";
    if (!EMAIL_VALIDO.test(email)) {
      return erroAuth(
        400,
        "email_address_invalid",
        "Unable to validate email address: invalid format",
      );
    }
    const senha = typeof dados.password === "string" ? dados.password : "";
    if (senha.length < Autenticacao.SENHA_MINIMA) {
      return erroAuth(
        422,
        "weak_password",
        `Password should be at least ${Autenticacao.SENHA_MINIMA} characters.`,
      );
    }
    const id = crypto.randomUUID();
    const confirmado = dados.email_confirm === true;
    const metadados = objetoOuVazio(dados.user_metadata);
    const metadadosApp = {
      provider: "email",
      providers: ["email"],
      ...objetoOuVazio(dados.app_metadata),
    };
    const repetido = await this.banco.admin(async (q) => {
      const { rows } = await q.query(
        "select 1 from auth.users where lower(email) = $1 and deleted_at is null",
        [email],
      );
      if (rows.length > 0) return true;
      await q.query(
        `insert into auth.users (
           instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
           raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
           confirmation_token, recovery_token, email_change_token_new, email_change,
           email_change_token_current, phone_change, phone_change_token, reauthentication_token
         ) values (
           '00000000-0000-0000-0000-000000000000', $1, 'authenticated', 'authenticated', $2,
           extensions.crypt($3, extensions.gen_salt('bf')), case when $4::boolean then now() end,
           $5::jsonb, $6::jsonb, now(), now(), '', '', '', '', '', '', '', ''
         )`,
        [id, email, senha, confirmado, JSON.stringify(metadadosApp), JSON.stringify(metadados)],
      );
      await q.query(
        `insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
         values (gen_random_uuid(), $1::uuid, $2::text, 'email',
                 jsonb_build_object('sub', $2::text, 'email', $3::text, 'email_verified', $4::boolean,
                                    'phone_verified', false),
                 null, now(), now())`,
        [id, id, email, confirmado],
      );
      return false;
    });
    if (repetido) {
      return erroAuth(
        422,
        "email_exists",
        "A user with this email address has already been registered",
      );
    }
    const linha = await this.buscarUsuarioPorId(id);
    return linha ? linha.usuario : erroAuth(500, "unexpected_failure", "Usuário não encontrado");
  }

  /** Atualiza senha, metadados e/ou bloqueio (PUT /admin/users/:id). */
  async atualizarUsuario(
    id: string,
    dados: {
      password?: unknown;
      user_metadata?: unknown;
      ban_duration?: unknown;
    },
  ): Promise<UsuarioAuth | ErroAuth> {
    if (!(await this.buscarUsuarioPorId(id))) {
      return erroAuth(404, "user_not_found", "User not found");
    }
    if (dados.password !== undefined) {
      const senha = typeof dados.password === "string" ? dados.password : "";
      if (senha.length < Autenticacao.SENHA_MINIMA) {
        return erroAuth(
          422,
          "weak_password",
          `Password should be at least ${Autenticacao.SENHA_MINIMA} characters.`,
        );
      }
      await this.banco.admin((q) =>
        q.query(
          `update auth.users set encrypted_password = extensions.crypt($2, extensions.gen_salt('bf')),
                  updated_at = now() where id = $1`,
          [id, senha],
        ),
      );
    }
    if (dados.user_metadata !== undefined) {
      await this.banco.admin((q) =>
        q.query(
          "update auth.users set raw_user_meta_data = $2::jsonb, updated_at = now() where id = $1",
          [id, JSON.stringify(objetoOuVazio(dados.user_metadata))],
        ),
      );
    }
    if (dados.ban_duration !== undefined) {
      // "none" desbloqueia; "876000h" (100 anos) e parecidos bloqueiam
      const horas =
        typeof dados.ban_duration === "string" ? /^(\d+)h$/.exec(dados.ban_duration) : null;
      await this.banco.admin((q) =>
        q.query("update auth.users set banned_until = $2, updated_at = now() where id = $1", [
          id,
          horas ? new Date(Date.now() + Number(horas[1]) * 3_600_000).toISOString() : null,
        ]),
      );
    }
    const linha = await this.buscarUsuarioPorId(id);
    return linha ? linha.usuario : erroAuth(404, "user_not_found", "User not found");
  }

  async buscarUsuario(id: string): Promise<UsuarioAuth | ErroAuth> {
    const linha = await this.buscarUsuarioPorId(id);
    return linha ? linha.usuario : erroAuth(404, "user_not_found", "User not found");
  }

  /** Apaga o usuário (DELETE /admin/users/:id). O perfil e as identidades saem junto (cascata). */
  async apagarUsuario(id: string): Promise<ErroAuth | null> {
    if (!(await this.buscarUsuarioPorId(id))) {
      return erroAuth(404, "user_not_found", "User not found");
    }
    await this.banco.admin((q) => q.query("delete from auth.users where id = $1", [id]));
    return null;
  }

  encerrarSessao(sessionId: string) {
    this.encerradas.add(sessionId);
  }

  /** Depois de "Restaurar dados" as sessões continuam valendo (mesmos ids de conta): nada a fazer. */
}

export function ehErroAuth(valor: unknown): valor is ErroAuth {
  return typeof valor === "object" && valor !== null && "corpo" in valor && "status" in valor;
}
