// The rules Prepare follows: Ordem Paranormal RPG 2, Playtest Gamma v1.0 (design/prepare.md, Rules).
// Only what the GM needs at hand; the texts are shown as they are, in Portuguese.
import type { ChallengeKind, Mood, Reading, ToolSetup } from "../map/types";

/** The die a character needs in the perícia to be told a row without a roll. */
export function passiveDie(dt: number | null): string {
  if (dt === null) return "Preencha a DT: quem tem a perícia nesse valor recebe a informação sem teste";
  const die = [4, 6, 8, 10, 12].find((d) => d >= dt);
  return die ? `Investigar: d${die} ou mais na perícia recebe sem teste. Examinar: teste com resultado ${dt} ou mais` : `Só com teste: resultado ${dt} ou mais ao examinar`;
}

export interface ToolRule {
  name: string;
  /** Placeholder of its text. */
  hint: string;
  rule: string;
  /** Parts beyond the text; a tool without them is only its text and files. */
  setup?: ToolSetup;
}

export const TOOLS: ToolRule[] = [
  { name: "Câmera Modificada", hint: "O vislumbre do passado que a foto mostra", rule: "Ao fotografar um local com resíduos paranormais imagéticos, o jogador recebe esta descrição: um vislumbre do passado." },
  { name: "Compêndio da Ordem", hint: "Que evidência daqui o compêndio explica, e onde", rule: "Quem carrega o compêndio, e quem essa pessoa deixar no mesmo ambiente, pode consultá-lo a qualquer momento para comparar evidências." },
  {
    name: "Laboratório Portátil",
    hint: "O que a análise revela",
    rule: "Os dados são rolados um por vez, começando em d4 e subindo um passo por rolagem, até o limite de Aptidão (Exatas). Cada rolagem precisa ser igual ou maior que a anterior. O jogador pode rolar de novo um número de dados igual à metade da Mente.",
    setup: { Lab: { dice: 4 } },
  },
  { name: "Lanterna de Estouro Ultravioleta", hint: "O que a luz ultravioleta mostra", rule: "O efeito é o descrito no ponto." },
  { name: "Laser de Varredura", hint: "O que a varredura do ambiente mostra", rule: "É ativado no ambiente em que o personagem está. O efeito é o descrito no ponto." },
  { name: "Leitor Infravermelho", hint: "O que o infravermelho mostra", rule: "O efeito é o descrito no ponto." },
  {
    name: "Medidor EMF",
    hint: "O que a frequência indica aqui",
    rule: "Toque ou descreva o áudio, uma sequência de bips. O jogador compara o padrão com as ondas sonoras do Compêndio da Ordem para achar a frequência.",
    setup: { Emf: { frequency: "" } },
  },
  { name: "Pó Revelador", hint: "O que o pó revela", rule: "O efeito é o descrito no ponto." },
  {
    name: "Rádio Modificado",
    hint: "O que as frases significam",
    rule: "O jogador recebe os conjuntos de palavras misturados e precisa ordená-los para formar as frases. Alguns são falsos. Antes, faz um teste de Tecnologia, e o resultado diz quantos falsos você remove.",
    setup: { Radio: { phrases: [], decoys: [] } },
  },
  {
    name: "Termômetro Diferencial",
    hint: "Por que a temperatura é essa",
    rule: "Pode ser usado quantas vezes o jogador quiser. Diga se o ponto está mais quente, mais frio ou igual ao ambiente ao redor.",
    setup: { Thermometer: { reading: "Same" } },
  },
];

export const READINGS: [Reading, string][] = [
  ["Colder", "Mais frio"],
  ["Same", "Igual"],
  ["Hotter", "Mais quente"],
];

/** Rádio Modificado: false groups taken away by the Tecnologia roll. */
export const RADIO_RESULTS: [string, number][] = [
  ["6 ou menos", 0],
  ["7 a 9", 2],
  ["10 a 12", 3],
  ["13 ou mais", Infinity],
];

/** `n` dice from d4, a step up each; the character's own limit cuts them. */
export const risingDice = (n: number) => Array.from({ length: n }, (_, i) => `d${Math.min(12, 4 + 2 * i)}`).join(" ");

export type ChallengeName = "Lock" | "Reach" | "Balance" | "Climb" | "Hack" | "Hold";

export const CHALLENGES: Record<ChallengeName, { name: string; hint: string; rule: string; kind: ChallengeKind }> = {
  Lock: {
    name: "Fechadura",
    hint: "O que está trancado, onde está a chave, o que o barulho atrai",
    rule: "Destrancar (1 ação): role a senha em segredo. O jogador monta a dele e você responde alto, baixo ou exato para cada dado. Tentativas por ação pelo Crime: d4 1, d6 2, d8 3, d10 4, d12 5. Sem gazua, duas reduções de passo. Passou do máximo de tentativas, só arrombando ou com a chave. Arrombar (1 ação e 1 PV): Atletismo contra a DT; cada sucesso soma a RA até a MP.",
    kind: { Lock: { dice: 3, die: 6, tries: null, dt: null, goal: null } },
  },
  Reach: {
    name: "Alcançar",
    hint: "O que há no caminho",
    rule: "Segura: duas ações seguidas e Acrobacia contra a DT; se falhar, dano igual à RB e começa de novo. Arriscada: uma ação e DT +3; se falhar, dano igual à RA.",
    kind: { Reach: { dt: null } },
  },
  Balance: {
    name: "Equilibrar-se",
    hint: "A superfície, o tamanho da travessia e a queda",
    rule: "1 ação e 2d10, sem somar: iguais ou com 1 de diferença, se equilibra; com 2 ou mais, cai. Pode somar dados de equilíbrio (d4) a um dos d10. A reserva é metade da Acrobacia e só volta no fim da travessia.",
    kind: "Balance",
  },
  Climb: {
    name: "Escalar",
    hint: "A superfície",
    rule: "Atletismo, um teste por ação. Cautelosa: contra a DT, soma a RB. Rápida: DT +3, soma a RA. Chega ao topo ao somar a MP. Falha por 3 ou mais: cai e sofre dano igual aos pontos acumulados. Para descer, comece da MP e subtraia até 0.",
    kind: { Climb: { dt: null, goal: null } },
  },
  Hack: {
    name: "Hackear",
    hint: "O dispositivo, e se falhar o bloqueia ou dispara um alarme",
    rule: "Técnico: dados um por vez a partir de d4, podendo aumentar o passo até a Mente; cada rolagem igual ou maior que a anterior. Pode rolar de novo pela Tecnologia: d6 1, d8 2, d10 3, d12 4. Social: responder às perguntas sobre o dono. Tentativas pela Intuição: d4 1, d6 2, d8 3, d10 4, d12 5.",
    kind: { Hack: { dice: 4, questions: [] } },
  },
  Hold: {
    name: "Sustentar",
    hint: "O objeto, e quem é esmagado se ele cair",
    rule: "1 ação, 1 PV e Atletismo contra a DT. A cada rodada, uma ação e novo teste, com uma redução de passo a mais. Se parar ou falhar, quem estiver no caminho pode ser esmagado.",
    kind: { Hold: { dt: null } },
  },
};

export const challengeName = (kind: ChallengeKind) => (typeof kind === "string" ? kind : Object.keys(kind)[0]) as ChallengeName;

/** Nível de segurança of a device, by its number of dice. */
export const SECURITY: [number, string][] = [
  [4, "Baixa"],
  [5, "Média"],
  [6, "Alta"],
  [7, "Muito alta"],
];

export const ROUNDS = ["1ª", "2ª", "3ª", "4ª", "5ª+"];

/** Sobrecarga mental: emotional damage at the end of each round, as in the book's table. */
export const MOODS: [Mood, string, string, string[]][] = [
  ["Normal", "Normal", "escritório, laboratório", ["—", "—", "—", "1", "d4"]],
  ["Unpleasant", "Desagradável", "beco, açougue", ["—", "—", "1", "d4", "d6"]],
  ["Disturbing", "Perturbador", "esgoto, necrotério", ["—", "1", "d4", "d6", "2d4"]],
  ["Abominable", "Abominável", "local de um massacre, Membrana enfraquecida", ["d4", "d6", "d10", "2d4", "2d8"]],
];

/** What a character can do in a round of investigation. */
export const ACTIONS: [string, string][] = [
  ["Investigar", "Escolhe um ponto e uma perícia: recebe as linhas com DT até o seu valor, sem teste. Depois observa (outra perícia, do mesmo jeito) ou examina (testa a mesma perícia; sem informação nova, perde 1 PD)."],
  ["Interagir", "Mexe no ponto e descreve como. Você responde pelo quadro ou pela descrição contextual, ou pede um teste."],
  ["Recapitular", "Resume o que o grupo já sabe e testa Intuição, DT 10. Um sucesso por personagem na cena."],
  ["Compartilhar", "Explica uma pista a um aliado, que testa Inspecionar, DT 10, como ação livre. Um sucesso por personagem na cena."],
  ["Usar habilidades e itens", "Você decide se cabe na cena e o que faz."],
];
