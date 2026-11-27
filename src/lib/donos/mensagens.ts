import {
  LIMITES_DONOS,
  type CodigoRecusaDonos,
  type DelegationArea,
  type Papel,
} from "./contratos";

/**
 * Textos da equipe e das configurações: um lugar só, sem dependência de Next nem de banco, para testar.
 * Tom da seção 10 da preparação: frase curta, verbo no começo, "atendente", sem termo técnico.
 */

export const ROTULO_DO_PAPEL: Record<Papel, string> = {
  owner: "Dono",
  staff: "Funcionário",
};

export const MENSAGENS_DONOS = {
  falhaInterna: "Não conseguimos salvar agora. Confira a conexão e tente de novo.",
  entradaInvalida: "Não conseguimos concluir. Atualize a tela e tente de novo.",
  semPermissao: "Sua sessão não tem acesso a esta área. Entre de novo.",
  somenteDono: "Só o dono pode fazer esta mudança.",
  naoEncontrado: "Não encontramos esta conta. A tela vai se atualizar.",
  nomeVazio: "Escreva o nome da pessoa.",
  nomeLongo: `O nome aceita até ${LIMITES_DONOS.nome} caracteres.`,
  emailInvalido: "Confira o e-mail. Exemplo: nome@exemplo.com.",
  emailRepetido: "Já existe uma conta com este e-mail.",
  papelInvalido: "Escolha se a conta é de funcionário ou de dono.",
  ultimoDono: "O restaurante precisa de pelo menos um dono ativo.",
  proprioPapel: "Você não pode mudar o seu próprio papel. Peça a outro dono.",
  proprioStatus: "Você não pode desativar a sua própria conta. Peça a outro dono.",
  usuarioInvalido: "Não conseguimos criar esta conta. Tente de novo.",
  nomeDoBarVazio: "Escreva o nome do bar.",
  nomeDoBarLongo: `O nome do bar aceita até ${LIMITES_DONOS.nomeDoBar} caracteres.`,
  viradaInvalida: `Escolha uma hora de 00:00 a ${String(LIMITES_DONOS.viradaMaxHora).padStart(2, "0")}:00.`,
  atencaoInvalida: `A atenção vai de ${LIMITES_DONOS.atencaoMinMin} a ${LIMITES_DONOS.atencaoMaxMin} minutos.`,
  atrasoInvalido: `O atraso vai de ${LIMITES_DONOS.atrasoMinMin} a ${LIMITES_DONOS.atrasoMaxMin} minutos.`,
  atrasoMenorQueAtencao: "O tempo de atraso precisa ser maior que o de atenção.",
  numeroInvalido: "Escreva só números, em minutos.",
  areaInvalida: "Escolha uma área válida para liberar o acesso.",
  duracaoInvalida: "Escolha um prazo válido: 1 hora, 4 horas ou sem prazo.",
} as const;

export const MENSAGENS_SUCESSO_DONOS = {
  contaCriada: (nome: string) => `Conta de ${nome} criada. Copie a senha provisória abaixo.`,
  papelMudado: (nome: string, papel: Papel) =>
    `${nome} agora é ${papel === "owner" ? "dono" : "funcionário"}.`,
  contaDesativada: (nome: string) => `Conta de ${nome} desativada. Ela não entra mais.`,
  contaReativada: (nome: string) => `Conta de ${nome} ativada de novo.`,
  senhaNova: (nome: string) => `Nova senha provisória de ${nome}. Copie antes de fechar.`,
  semMudanca: "Nada mudou: já estava assim.",
  configuracoesSalvas: "Configurações salvas. O balcão aberto se atualiza sozinho.",
  configuracoesIguais: "Nada mudou: as configurações já estavam assim.",
  delegacaoLiberada: (area: DelegationArea, duracaoMinutos: 60 | 240 | null) => {
    const oQue =
      area === "menu"
        ? "Edição do cardápio liberada para o balcão"
        : "Mesas e QR liberados para o balcão";
    const quando =
      duracaoMinutos === 60
        ? "por 1 hora."
        : duracaoMinutos === 240
          ? "por 4 horas."
          : "até você desligar.";
    return `${oQue} ${quando}`;
  },
  delegacaoBloqueada: (area: DelegationArea) =>
    area === "menu"
      ? "Edição do cardápio bloqueada para o balcão."
      : "Mesas e QR bloqueados para o balcão.",
} as const;

/** Mensagem pronta para a tela, para cada código de recusa. */
export function mensagemDaRecusaDonos(codigo: CodigoRecusaDonos): string {
  const m = MENSAGENS_DONOS;
  switch (codigo) {
    case "sem_permissao":
      return m.semPermissao;
    case "somente_dono":
      return m.somenteDono;
    case "parametros_ausentes":
      return m.entradaInvalida;
    case "nao_encontrado":
      return m.naoEncontrado;
    case "nome_vazio":
      return m.nomeVazio;
    case "nome_longo":
      return m.nomeLongo;
    case "papel_invalido":
      return m.papelInvalido;
    case "usuario_invalido":
      return m.usuarioInvalido;
    case "ultimo_dono":
      return m.ultimoDono;
    case "proprio_papel":
      return m.proprioPapel;
    case "proprio_status":
      return m.proprioStatus;
    case "virada_invalida":
      return m.viradaInvalida;
    case "atencao_invalida":
      return m.atencaoInvalida;
    case "atraso_invalido":
      return m.atrasoInvalido;
    case "atraso_menor_que_atencao":
      return m.atrasoMenorQueAtencao;
    case "area_invalida":
      return m.areaInvalida;
    case "duracao_invalida":
      return m.duracaoInvalida;
  }
}

/** A recusa indica que a tela estava desatualizada? Então a ação pede para a tela se atualizar. */
export function recusaDonosPedeRebusca(codigo: CodigoRecusaDonos): boolean {
  return codigo === "nao_encontrado" || codigo === "ultimo_dono";
}
