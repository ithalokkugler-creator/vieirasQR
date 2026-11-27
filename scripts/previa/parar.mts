import { encerrarPreviaAnterior, lerRegistro } from "./processos.mts";

/**
 * `npm run previa:parar`: derruba a prévia desta pasta que ficou aberta (por exemplo, a janela foi
 * fechada e o app continuou rodando). Não mexe nos dados.
 */

const registro = lerRegistro();
if (!registro) {
  console.log(
    "Nenhuma prévia registrada nesta pasta. Se algo ainda estiver rodando, feche a janela dele.",
  );
} else {
  const r = encerrarPreviaAnterior();
  if (r.achou) {
    console.log(`Prévia encerrada (processos ${r.pids.join(", ")}). Os dados continuam guardados.`);
  } else if (r.duvida.length > 0) {
    console.log(
      `Não consegui confirmar que o processo ${r.duvida.join(", ")} é da prévia, então não o encerrei. ` +
        "Feche a janela onde a prévia roda ou finalize o processo pelo Gerenciador de Tarefas.",
    );
  } else {
    console.log("A prévia já estava parada.");
  }
}
