import { LIMITES, type CodigoRecusa, type RecusaGestao } from "./contratos";

/**
 * Textos da gestão: um lugar só, sem dependência de Next nem de banco, para testar. Tom da seção 10
 * da preparação: frase curta, verbo no começo, "atendente", sem termo técnico, e o erro ao lado do
 * campo em frase simples ("Coloque o preço da bebida.").
 */

export const MENSAGENS_GESTAO = {
  /** Qualquer falha que não é recusa de negócio: rede, banco, resposta fora do contrato. */
  falhaInterna: "Não conseguimos salvar agora. Confira a conexão e tente de novo.",
  /** Dados que não passam na validação (tela e servidor fora de sintonia). */
  entradaInvalida: "Não conseguimos concluir. Atualize a tela e tente de novo.",
  semPermissao: "Sua sessão não tem acesso à gestão. Entre de novo.",
  somenteDono: "Só o dono pode fazer esta mudança.",
  acessoNaoLiberado: "Esta área só pode ser alterada quando liberada pelo dono.",
  naoEncontrado: "Não encontramos este item. A tela vai se atualizar.",
  listaDesatualizada: "Outra pessoa mudou a lista. A tela vai se atualizar. Tente de novo.",
  precoInvalido: "Coloque o preço da bebida, de R$ 0,01 a R$ 5.000,00.",
  categoriaInvalida: "Escolha a categoria da bebida.",
  iconeInvalido: "Escolha um dos ícones da lista.",
  descricaoLonga: `A descrição aceita até ${LIMITES.descricaoBebida} caracteres.`,
  creditoLongo: `O crédito da foto aceita até ${LIMITES.creditoFoto} caracteres.`,
  origemInvalida: "Coloque o endereço completo da foto, começando por http:// ou https://.",
  arquivoInvalido: "Não conseguimos salvar esta foto. Escolha a foto de novo.",
  arquivoAusente: "O envio da foto não terminou. Tente de novo.",
  avisoLongo: `O aviso aceita até ${LIMITES.aviso} caracteres.`,
  avisoVazio: "Escreva o aviso antes de ligar.",
  lugaresInvalidos: `A mesa precisa ter de 1 a ${LIMITES.lugaresMaximo} lugares.`,
  limiteDeMesas: "Já existem mesas demais. O limite é 200.",
  horarioInvalido: "O horário tem algo errado. Confira as horas de cada dia.",
  horarioSemDias:
    "Marque pelo menos um dia aberto. Para parar os pedidos, desligue “Aceitar pedidos pelo celular”.",
  fotoMuitoGrande: "A foto ficou grande demais. Escolha outra ou tire uma com menos detalhes.",
  fotoTipoInvalido: "Escolha uma foto em formato de imagem.",
  /** Leitura do cardápio (e não gravação) que falhou. */
  falhaLeitura: "Não conseguimos atualizar o cardápio. Confira a conexão e tente de novo.",
  falhaLeituraMesas: "Não conseguimos atualizar as mesas. Confira a conexão e tente de novo.",
  fotoHeic:
    "Este navegador não abre fotos HEIC. Tire a foto de novo pelo botão da câmera, ou escolha uma foto em JPG ou PNG.",
  fotoNaoAbre: "Não conseguimos abrir este arquivo. Escolha uma foto em JPG, PNG ou WebP.",
  fotoNaoImagem: "Este arquivo não é uma foto. Escolha uma imagem em JPG, PNG ou WebP.",
  fotoArquivoGrande: "Este arquivo é grande demais (mais de 25 MB). Escolha uma foto menor.",
  fotoSemWebp:
    "Este navegador não consegue preparar fotos. Use o Chrome ou o Edge, atualizados, para enviar fotos.",
  fotoFalhaEnvio: "Não conseguimos enviar a foto. Confira a conexão e tente de novo.",
  fotoNaoSalva:
    "A bebida foi salva, mas a foto não. Toque em “Salvar” de novo para tentar enviar a foto.",
} as const;

/** Sobre o que a pessoa está mexendo (muda a frase de nome vazio, longo e repetido). */
export type Contexto = "bebida" | "categoria" | "geral";

function plural(n: number, um: string, varios: string): string {
  return n === 1 ? `1 ${um}` : `${n} ${varios}`;
}

/** Mensagem pronta para a tela, para cada código de recusa. */
export function mensagemDaRecusa(recusa: RecusaGestao, contexto: Contexto = "geral"): string {
  const m = MENSAGENS_GESTAO;
  switch (recusa.code) {
    case "sem_permissao":
      return m.semPermissao;
    case "somente_dono":
      return m.somenteDono;
    case "acesso_nao_liberado":
      return m.acessoNaoLiberado;
    case "parametros_ausentes":
      return m.entradaInvalida;
    case "nao_encontrado":
      return m.naoEncontrado;
    case "nome_vazio":
      return contexto === "categoria"
        ? "Escreva o nome da categoria."
        : "Escreva o nome da bebida.";
    case "nome_longo":
      return contexto === "categoria"
        ? `O nome da categoria aceita até ${LIMITES.nomeCategoria} caracteres.`
        : `O nome da bebida aceita até ${LIMITES.nomeBebida} caracteres.`;
    case "nome_repetido":
      return contexto === "categoria"
        ? "Já existe uma categoria com este nome."
        : "Já existe uma bebida com este nome nesta categoria.";
    case "descricao_longa":
      return m.descricaoLonga;
    case "preco_invalido":
      return m.precoInvalido;
    case "categoria_invalida":
      return m.categoriaInvalida;
    case "icone_invalido":
      return m.iconeInvalido;
    case "credito_longo":
      return m.creditoLongo;
    case "origem_invalida":
      return m.origemInvalida;
    case "lista_desatualizada":
      return m.listaDesatualizada;
    case "categoria_com_bebidas":
      return `Esta categoria ainda tem ${plural(recusa.products ?? 1, "bebida", "bebidas")}. Mude-as de categoria ou apague-as antes.`;
    case "arquivo_invalido":
      return m.arquivoInvalido;
    case "arquivo_ausente":
      return m.arquivoAusente;
    case "aviso_longo":
      return m.avisoLongo;
    case "aviso_vazio":
      return m.avisoVazio;
    case "lugares_invalidos":
      return m.lugaresInvalidos;
    case "limite_de_mesas":
      return m.limiteDeMesas;
    case "pedidos_abertos":
      return `Esta mesa ainda tem ${plural(recusa.open_orders ?? 1, "pedido", "pedidos")} em aberto. Termine ${(recusa.open_orders ?? 1) === 1 ? "o pedido" : "os pedidos"} antes de desativar.`;
    case "horario_invalido":
      return m.horarioInvalido;
    case "horario_sem_dias":
      return m.horarioSemDias;
  }
}

/** A recusa indica que a tela estava desatualizada? Então a ação pede para a tela se atualizar. */
export function recusaPedeRebusca(codigo: CodigoRecusa): boolean {
  switch (codigo) {
    case "nao_encontrado":
    case "lista_desatualizada":
    case "categoria_invalida":
    case "categoria_com_bebidas":
    case "pedidos_abertos":
    case "acesso_nao_liberado":
      return true;
    default:
      return false;
  }
}

export const MENSAGENS_SUCESSO = {
  /** O interruptor "Disponível / Esgotado" mostra só "Salvo" (seção 7, G1). */
  salvo: "Salvo.",
  categoriaCriada: (nome: string) => `Categoria “${nome}” criada.`,
  categoriaSalva: (nome: string) => `Categoria “${nome}” salva.`,
  categoriaApagada: (nome: string) => `Categoria “${nome}” apagada.`,
  categoriaJaApagada: "Esta categoria já tinha sido apagada.",
  ordemSalva: "Ordem salva.",
  bebidaCriada: (nome: string) => `${nome} adicionada ao cardápio.`,
  bebidaSalva: (nome: string) => `${nome} salva.`,
  bebidaApagada: (nome: string) => `${nome} apagada do cardápio.`,
  bebidaJaApagada: "Esta bebida já tinha sido apagada.",
  bebidaDisponivel: (nome: string) => `${nome} disponível de novo.`,
  bebidaEsgotada: (nome: string) => `${nome} marcada como esgotada.`,
  fotoSalva: "Foto salva.",
  fotoRemovida: "Foto removida.",
  avisoLigado: "Aviso ligado no cardápio.",
  avisoDesligado: "Aviso desligado.",
  /** O texto foi salvo, mas o interruptor está em "Escondido": o cliente não vê. */
  avisoSalvoEscondido: "Aviso salvo, mas escondido do cardápio.",
  avisoSalvo: "Aviso salvo.",
  mesaCriada: (numero: number) => `Mesa ${numero} criada.`,
  lugaresSalvos: (numero: number, lugares: number) =>
    `Mesa ${numero}: ${plural(lugares, "lugar", "lugares")}.`,
  mesaAtivada: (numero: number) => `Mesa ${numero} ativada.`,
  mesaDesativada: (numero: number) => `Mesa ${numero} desativada.`,
  qrNovo: (numero: number) =>
    `Novo QR code da Mesa ${numero}. O QR code impresso antes parou de funcionar.`,
  pedidosLigados: "Pedidos pelo celular ligados.",
  pedidosDesligados: "Pedidos pelo celular desligados.",
  horarioSalvo: "Horário salvo.",
  horarioLivre: "Sem restrição de horário. O cardápio aceita pedidos o dia todo.",
} as const;
