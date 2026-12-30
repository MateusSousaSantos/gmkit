import { useEffect, useState } from "react";
import { BookOpen } from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { api } from "../map/api";

/** Opens the Compêndio da Ordem, or asks for its PDF the first time (design/prepare.md, Compêndio). */
export function CompendiumLink({ run, replaceable }: { run(p: Promise<unknown>): void; replaceable?: boolean }) {
  const [there, setThere] = useState<boolean | null>(null);
  useEffect(() => run(api.hasCompendium().then(setThere)), []);
  const pick = async () => {
    const path = await open({ filters: [{ name: "PDF", extensions: ["pdf"] }] });
    if (!path) return;
    await api.setCompendium(path);
    setThere(true);
  };
  if (there === null) return null;
  return (
    <div className="handout">
      <button className="link" title={there ? "Open it in the PDF reader" : "Pick the PDF; all maps share it"} onClick={() => run(there ? api.openCompendium() : pick())}>
        <BookOpen size={13} />
        <span>{there ? "Abrir o compêndio" : "Adicionar o PDF do compêndio"}</span>
      </button>
      {there && replaceable && (
        <button className="text-button" title="Pick another PDF" onClick={() => run(pick())}>
          Trocar
        </button>
      )}
    </div>
  );
}
