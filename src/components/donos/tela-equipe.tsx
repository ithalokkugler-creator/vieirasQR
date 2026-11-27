"use client";

import { useRef, useState, type FormEvent, type Ref } from "react";
import {
  criarContaAction,
  gerarNovaSenhaAction,
  lerEquipeAction,
  mudarPapelAction,
  mudarSituacaoAction,
} from "@/app/(painel)/dono/equipe/actions";
import { FolhaDeConfirmacao } from "@/components/gestao/folhas-da-gestao";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/text-field";
import { cn } from "@/lib/cn";
import type { MembroDaEquipe, Papel } from "@/lib/donos/contratos";
import { validarNovaConta, type ErrosDaNovaConta } from "@/lib/donos/formularios";
import { ROTULO_DO_PAPEL } from "@/lib/donos/mensagens";
import type { EstadoDelegacao } from "@/lib/donos/servidor";
import { SecaoDelegacao } from "./secao-delegacao";

/**
 * D2, Equipe (/dono/equipe, só dono). A lista das contas do restaurante (nome, e-mail, papel e situação) e
 * o que o dono faz com elas: criar uma conta nova, mudar o papel, desativar e ativar de novo, gerar uma nova
 * senha provisória.
 *
 * SEM CONVITE POR E-MAIL nesta versão (não há servidor de e-mail local; fica para a implantação): o
 * sistema gera uma senha provisória forte e a mostra UMA vez, num quadro com botão "Copiar", para o dono
 * entregar à pessoa. Fechar o quadro apaga a senha da tela (ela só existe aqui, na memória desta aba).
 */

type Revelada = {
  tipo: "nova" | "redefinida";
  nome: string;
  email: string | null;
  senha: string;
};

type Confirmacao = {
  tipo: "desativar" | "papel" | "senha";
  membro: MembroDaEquipe;
};

type Aviso = { tom: "ok" | "erro"; texto: string };

export function TelaEquipe({
  inicial,
  delegacoesInicial,
}: {
  inicial: MembroDaEquipe[];
  delegacoesInicial: EstadoDelegacao;
}) {
  const [membros, setMembros] = useState(inicial);
  const [formAberto, setFormAberto] = useState(false);
  const [revelada, setRevelada] = useState<Revelada | null>(null);
  const [confirmando, setConfirmando] = useState<Confirmacao | null>(null);
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const quadroDaSenha = useRef<HTMLElement>(null);

  async function atualizarLista() {
    const r = await lerEquipeAction();
    if (r.ok) setMembros(r.membros);
    else setAviso({ tom: "erro", texto: r.mensagem });
  }

  async function executar<D>(
    acao: () => Promise<
      | { ok: true; mensagem: string | null; mudou: boolean; dados: D }
      | { ok: false; mensagem: string; rebuscar: boolean }
    >,
  ) {
    setOcupado(true);
    setAviso(null);
    try {
      const r = await acao();
      if (r.ok) {
        if (r.mensagem) setAviso({ tom: "ok", texto: r.mensagem });
        await atualizarLista();
      } else {
        setAviso({ tom: "erro", texto: r.mensagem });
        if (r.rebuscar) await atualizarLista();
      }
      return r;
    } catch {
      setAviso({
        tom: "erro",
        texto: "Não conseguimos salvar agora. Confira a conexão e tente de novo.",
      });
      return null;
    } finally {
      setOcupado(false);
    }
  }

  function mostrarSenha(r: Revelada) {
    setRevelada(r);
    // leva o quadro da senha para a vista (a lista pode ser longa)
    requestAnimationFrame(() => quadroDaSenha.current?.scrollIntoView({ block: "nearest" }));
  }

  async function confirmar() {
    const c = confirmando;
    setConfirmando(null);
    if (!c) return;
    if (c.tipo === "desativar") {
      await executar(() => mudarSituacaoAction({ id: c.membro.id, ativa: false }));
    } else if (c.tipo === "papel") {
      const papel: Papel = c.membro.role === "owner" ? "staff" : "owner";
      await executar(() => mudarPapelAction({ id: c.membro.id, papel }));
    } else {
      const r = await executar(() => gerarNovaSenhaAction({ id: c.membro.id }));
      if (r?.ok && r.dados) {
        mostrarSenha({
          tipo: "redefinida",
          nome: r.dados.nome,
          email: c.membro.email,
          senha: r.dados.senha,
        });
      }
    }
  }

  return (
    <main className="mx-auto max-w-3xl space-y-5 px-4 py-6" data-testid="tela-equipe">
      <header className="space-y-2">
        <h1 className="text-table text-fg">Equipe</h1>
        <p className="text-body text-muted">
          Quem entra no painel do restaurante. Recomendamos uma conta &ldquo;Balcão&rdquo; só para o
          computador do balcão e uma conta individual para cada dono.
        </p>
      </header>

      <p
        role={aviso?.tom === "erro" ? "alert" : "status"}
        data-testid="aviso-equipe"
        className={cn(
          "min-h-6 text-body",
          aviso?.tom === "erro" ? "font-bold text-danger" : "text-fg",
        )}
      >
        {aviso?.texto}
      </p>

      {revelada ? (
        <QuadroDaSenha ref={quadroDaSenha} revelada={revelada} aoFechar={() => setRevelada(null)} />
      ) : null}

      <section aria-labelledby="titulo-nova-conta" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="titulo-nova-conta" className="text-category text-fg">
            Contas
          </h2>
          {!formAberto ? (
            <Button data-testid="nova-conta" onClick={() => setFormAberto(true)}>
              + Nova conta
            </Button>
          ) : null}
        </div>

        {formAberto ? (
          <FormularioDeNovaConta
            ocupado={ocupado}
            aoCancelar={() => setFormAberto(false)}
            aoCriar={async (v) => {
              const r = await executar(() => criarContaAction(v));
              if (r?.ok && r.dados) {
                setFormAberto(false);
                mostrarSenha({
                  tipo: "nova",
                  nome: r.dados.nome,
                  email: r.dados.email ?? v.email,
                  senha: r.dados.senha,
                });
              }
              return r?.ok ?? false;
            }}
          />
        ) : null}

        <ul className="space-y-3" data-testid="lista-de-contas">
          {membros.map((m) => (
            <LinhaDaConta
              key={m.id}
              membro={m}
              ocupado={ocupado}
              aoMudarPapel={() => setConfirmando({ tipo: "papel", membro: m })}
              aoDesativar={() => setConfirmando({ tipo: "desativar", membro: m })}
              aoAtivar={() => void executar(() => mudarSituacaoAction({ id: m.id, ativa: true }))}
              aoGerarSenha={() => setConfirmando({ tipo: "senha", membro: m })}
            />
          ))}
        </ul>
      </section>

      <SecaoDelegacao inicial={delegacoesInicial} />

      <FolhaDeConfirmacao
        aberta={confirmando?.tipo === "desativar"}
        testId="confirmar-desativar-conta"
        titulo={`Desativar a conta de ${confirmando?.membro.full_name ?? ""}?`}
        texto="A pessoa deixa de entrar no painel e, se já estiver com o painel aberto, é barrada na próxima ação. Os pedidos e o histórico ficam como estão. Você pode ativar a conta de novo quando quiser."
        rotuloDeConfirmar="Desativar conta"
        perigo
        aoFechar={() => setConfirmando(null)}
        aoConfirmar={() => void confirmar()}
      />
      <FolhaDeConfirmacao
        aberta={confirmando?.tipo === "papel"}
        testId="confirmar-mudar-papel"
        titulo={
          confirmando?.membro.role === "owner"
            ? `Tornar ${confirmando.membro.full_name} funcionário?`
            : `Tornar ${confirmando?.membro.full_name ?? ""} dono?`
        }
        texto={
          confirmando?.membro.role === "owner"
            ? "Ela deixa de ver estatísticas, equipe, configurações e funcionamento. Continua usando o balcão; cardápio e mesas só quando você liberar."
            : "O dono vê as estatísticas, cuida da equipe e das configurações, das mesas e dos QR codes e do funcionamento. Só dê este papel a quem manda no restaurante."
        }
        rotuloDeConfirmar={
          confirmando?.membro.role === "owner" ? "Tornar funcionário" : "Tornar dono"
        }
        aoFechar={() => setConfirmando(null)}
        aoConfirmar={() => void confirmar()}
      />
      <FolhaDeConfirmacao
        aberta={confirmando?.tipo === "senha"}
        testId="confirmar-nova-senha"
        titulo={`Gerar nova senha para ${confirmando?.membro.full_name ?? ""}?`}
        texto="A senha de agora deixa de valer. A senha nova aparece uma vez só: copie e entregue à pessoa."
        rotuloDeConfirmar="Gerar nova senha"
        aoFechar={() => setConfirmando(null)}
        aoConfirmar={() => void confirmar()}
      />
    </main>
  );
}

// ---------------------------------------------------------------------------------------
// Uma conta
// ---------------------------------------------------------------------------------------
function LinhaDaConta({
  membro: m,
  ocupado,
  aoMudarPapel,
  aoDesativar,
  aoAtivar,
  aoGerarSenha,
}: {
  membro: MembroDaEquipe;
  ocupado: boolean;
  aoMudarPapel(): void;
  aoDesativar(): void;
  aoAtivar(): void;
  aoGerarSenha(): void;
}) {
  return (
    <li
      data-testid="conta"
      data-email={m.email ?? ""}
      data-ativa={String(m.active)}
      className={cn(
        "space-y-3 rounded-card border-2 bg-surface p-4",
        m.active ? "border-line" : "border-dashed border-line",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <p className="text-item break-words text-fg" data-testid="conta-nome">
            {m.full_name}
            {m.is_me ? <span className="text-desc font-normal text-muted"> (você)</span> : null}
          </p>
          <p className="text-body break-all text-muted" data-testid="conta-email">
            {m.email ?? "sem e-mail"}
          </p>
        </div>
        <p className="flex flex-wrap gap-2">
          <Badge data-testid="conta-papel">{ROTULO_DO_PAPEL[m.role]}</Badge>
          <Badge tone={m.active ? "delivered" : "warning"} data-testid="conta-situacao">
            {m.active ? "Ativa" : "Desativada"}
          </Badge>
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {m.is_me ? (
          <p className="text-desc text-muted">
            Você não muda o seu próprio papel nem desativa a sua conta: peça a outro dono.
          </p>
        ) : (
          <>
            <Button
              variant="secondary"
              disabled={ocupado}
              data-testid="mudar-papel"
              aria-label={`${m.role === "owner" ? "Tornar funcionário" : "Tornar dono"}: ${m.full_name}`}
              onClick={aoMudarPapel}
            >
              {m.role === "owner" ? "Tornar funcionário" : "Tornar dono"}
            </Button>
            {m.active ? (
              <Button
                variant="secondary"
                disabled={ocupado}
                data-testid="desativar"
                aria-label={`Desativar conta: ${m.full_name}`}
                onClick={aoDesativar}
              >
                Desativar
              </Button>
            ) : (
              <Button
                variant="secondary"
                disabled={ocupado}
                data-testid="ativar"
                aria-label={`Ativar conta: ${m.full_name}`}
                onClick={aoAtivar}
              >
                Ativar
              </Button>
            )}
          </>
        )}
        <Button
          variant="secondary"
          disabled={ocupado}
          data-testid="gerar-senha"
          aria-label={`Gerar nova senha provisória: ${m.full_name}`}
          onClick={aoGerarSenha}
        >
          Gerar nova senha provisória
        </Button>
      </div>
    </li>
  );
}

// ---------------------------------------------------------------------------------------
// Nova conta
// ---------------------------------------------------------------------------------------
function FormularioDeNovaConta({
  ocupado,
  aoCriar,
  aoCancelar,
}: {
  ocupado: boolean;
  aoCriar(v: { nome: string; email: string; papel: Papel }): Promise<boolean>;
  aoCancelar(): void;
}) {
  const [nome, setNome] = useState("");
  const [email, setEmail] = useState("");
  const [papel, setPapel] = useState<Papel>("staff");
  const [erros, setErros] = useState<ErrosDaNovaConta>({});

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    const analise = validarNovaConta({ nome, email, papel });
    if (!analise.ok) {
      setErros(analise.erros);
      return;
    }
    setErros({});
    await aoCriar(analise.valores);
  }

  return (
    <form
      noValidate
      onSubmit={(e) => void enviar(e)}
      data-testid="formulario-nova-conta"
      className="space-y-4 rounded-card border-2 border-line-strong bg-surface p-4"
    >
      <h3 className="text-item text-fg">Nova conta</h3>
      <TextField
        label="Nome"
        name="nome-da-conta"
        value={nome}
        autoComplete="off"
        maxLength={80}
        error={erros.nome}
        onChange={(e) => setNome(e.target.value)}
      />
      <TextField
        label="E-mail"
        name="email-da-conta"
        type="email"
        value={email}
        autoComplete="off"
        inputMode="email"
        error={erros.email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <fieldset className="space-y-2">
        <legend className="text-body font-bold text-fg">Papel</legend>
        <PapelOpcao
          valor="staff"
          atual={papel}
          aoMudar={setPapel}
          titulo="Funcionário"
          descricao="Pedidos, mesas, histórico, cardápio e avisos."
        />
        <PapelOpcao
          valor="owner"
          atual={papel}
          aoMudar={setPapel}
          titulo="Dono"
          descricao="Tudo do funcionário, mais estatísticas, equipe, configurações, mesas e QR codes."
        />
      </fieldset>
      <p className="text-desc text-muted">
        Ao criar, o sistema gera uma senha provisória e mostra uma vez só. Você copia e entrega à
        pessoa (por exemplo, no WhatsApp).
      </p>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={ocupado} data-testid="criar-conta">
          Criar conta
        </Button>
        <Button variant="secondary" disabled={ocupado} onClick={aoCancelar}>
          Cancelar
        </Button>
      </div>
    </form>
  );
}

function PapelOpcao({
  valor,
  atual,
  aoMudar,
  titulo,
  descricao,
}: {
  valor: Papel;
  atual: Papel;
  aoMudar(p: Papel): void;
  titulo: string;
  descricao: string;
}) {
  return (
    <label className="flex min-h-btn cursor-pointer items-start gap-3 rounded-control border-2 border-line px-3 py-2 has-checked:border-primary has-checked:bg-primary-soft has-checked:text-on-primary-soft">
      <input
        type="radio"
        name="papel-da-conta"
        value={valor}
        checked={atual === valor}
        onChange={() => aoMudar(valor)}
        className="mt-1 size-5 accent-primary"
      />
      <span>
        <span className="block text-body font-bold">{titulo}</span>
        <span className="block text-desc">{descricao}</span>
      </span>
    </label>
  );
}

// ---------------------------------------------------------------------------------------
// A senha provisória, mostrada uma vez
// ---------------------------------------------------------------------------------------
function QuadroDaSenha({
  revelada,
  aoFechar,
  ref,
}: {
  revelada: Revelada;
  aoFechar(): void;
  ref: Ref<HTMLElement>;
}) {
  const [copiada, setCopiada] = useState<"nao" | "sim" | "falhou">("nao");

  async function copiar() {
    try {
      await navigator.clipboard.writeText(revelada.senha);
      setCopiada("sim");
    } catch {
      setCopiada("falhou");
    }
  }

  return (
    <section
      ref={ref}
      aria-labelledby="titulo-senha"
      data-testid="quadro-da-senha"
      className="space-y-3 rounded-card border-2 border-warning bg-surface p-4"
    >
      <h2 id="titulo-senha" className="text-item text-fg">
        {revelada.tipo === "nova" ? "Conta criada" : "Nova senha"}: {revelada.nome}
      </h2>
      {revelada.email ? (
        <p className="text-body text-fg">
          E-mail para entrar: <strong data-testid="senha-email">{revelada.email}</strong>
        </p>
      ) : null}
      <p className="text-body text-fg">Senha provisória:</p>
      <p className="flex flex-wrap items-center gap-3">
        <code
          data-testid="senha-provisoria"
          className="rounded-control border-2 border-line-strong bg-surface-2 px-4 py-2 font-mono text-item tracking-wider text-fg select-all"
        >
          {revelada.senha}
        </code>
        <Button data-testid="copiar-senha" onClick={() => void copiar()}>
          {copiada === "sim" ? "Copiada" : "Copiar"}
        </Button>
      </p>
      <p role="status" data-testid="estado-da-copia" className="min-h-6 text-body text-fg">
        {copiada === "sim"
          ? "Senha copiada."
          : copiada === "falhou"
            ? "Não deu para copiar sozinho. Selecione a senha e copie (Ctrl+C)."
            : ""}
      </p>
      <p className="rounded-control bg-warning px-4 py-3 text-body font-bold text-on-warning">
        Esta senha aparece só agora. Copie e entregue à pessoa: depois de fechar este quadro, ela
        não será mostrada de novo. Se perder, gere uma nova.
      </p>
      <Button variant="secondary" data-testid="fechar-senha" onClick={aoFechar}>
        Já copiei, fechar
      </Button>
    </section>
  );
}
