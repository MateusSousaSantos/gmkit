import { useEffect, useState } from "react";
import { MapScreen } from "../modes/MapScreen";
import { api } from "../map/api";
import { SessionScreen } from "../session/SessionScreen";
import { Home } from "./Home";
import type { HomeView } from "./Home";
import { Welcome } from "./Welcome";
import "./home.css";

/** A session, and the map selected in it. */
interface AtSession {
  dir: string;
  map: number | null;
}

type Screen =
  | { at: "loading" | "welcome" | "home" }
  | { at: "session"; session: AtSession }
  /** An open map: one of the gallery, or a session's copy, opened in `mode`. */
  | { at: "map"; session: AtSession | null; mode?: string };

/** Picks the screen: the welcome screen until a maps folder is chosen, then home, then a session or a map (design/home.md). */
export function Root() {
  const [screen, setScreen] = useState<Screen>({ at: "loading" });
  const [mapsDir, setMapsDir] = useState<string | null>(null);
  const [view, setView] = useState<HomeView>("maps");

  useEffect(() => {
    void api.mapsDir().then((dir) => {
      setMapsDir(dir);
      setScreen({ at: dir ? "home" : "welcome" });
    });
  }, []);

  const home = () => setScreen({ at: "home" });
  const chose = (dir: string) => {
    setMapsDir(dir);
    home();
  };

  switch (screen.at) {
    case "loading":
      return null;
    case "welcome":
      return <Welcome onChosen={chose} />;
    case "home":
      return (
        <Home
          mapsDir={mapsDir!}
          view={view}
          onView={setView}
          onChangeFolder={chose}
          onOpenMap={() => setScreen({ at: "map", session: null })}
          onOpenSession={(dir) => setScreen({ at: "session", session: { dir, map: null } })}
        />
      );
    case "session":
      return (
        <SessionScreen
          dir={screen.session.dir}
          initial={screen.session.map}
          onHome={home}
          onOpenMap={(map, mode) => setScreen({ at: "map", session: { dir: screen.session.dir, map }, mode })}
        />
      );
    case "map": {
      const { session, mode } = screen;
      return session ? (
        <MapScreen mode={mode} back="Session" onBack={() => setScreen({ at: "session", session })} />
      ) : (
        <MapScreen back="Home" onBack={home} />
      );
    }
  }
}
