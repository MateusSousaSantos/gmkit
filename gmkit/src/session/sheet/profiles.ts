import type { Ability, Profile, Sheet } from "../../map/types";

/** The ability each perfil gives (Playtest Gamma, Criação de personagem). */
const ABILITY: Record<Profile, Ability> = {
  Executor: {
    name: "Ímpeto",
    text: "Sempre que **falha em um teste**, você preenche um espaço na barra. Como uma **ação livre**, você pode gastar:\n- **1** para receber + {d4} em um teste\n- **3** para aumentar um atributo em um passo até o fim da cena",
    counter: { now: 0, max: 3 },
    cost: null,
  },
  Analista: {
    name: "Análise",
    text: "Você pode gastar **uma ação** para receber **2 marcadores**. Quando faz um teste, após rolar os dados, pode gastar quantos marcadores quiser: cada um muda o resultado de um dado em **+1** ou **–1**, até o máximo daquele dado.",
    counter: { now: 0, max: 4 },
    cost: null,
  },
  Vigilante: {
    name: "Prontidão",
    text: "**Uma vez por rodada**, quando você ou outro ser em alcance curto faz um teste, você pode gastar **2** {PD} para rolar novamente, ou para fazer o outro ser rolar novamente, um dos dados do teste cujo resultado não tenha sido 1.",
    counter: null,
    cost: 2,
  },
};

/** The sheet with another perfil: its ability comes first, and the old one's goes unless the GM changed its text. */
export function withProfile(sheet: Sheet, profile: Profile): Sheet {
  if (profile === sheet.profile) return sheet;
  const old = sheet.profile && ABILITY[sheet.profile];
  const kept = sheet.abilities.filter((a) => !old || a.name !== old.name || a.text !== old.text);
  const add = ABILITY[profile];
  return { ...sheet, profile, abilities: kept.some((a) => a.name === add.name) ? kept : [add, ...kept] };
}
