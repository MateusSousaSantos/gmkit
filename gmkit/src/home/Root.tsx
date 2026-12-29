import { useEffect, useState } from "react";
import { MapScreen } from "../modes/MapScreen";
import { api } from "../map/api";
import { Home } from "./Home";
import { Welcome } from "./Welcome";
import "./home.css";

type Screen = "loading" | "welcome" | "home" | "map";

/** Picks the screen (design/home.md): the welcome screen until a maps folder is chosen, then home, then the open map. */
export function Root() {
  const [screen, setScreen] = useState<Screen>("loading");
  const [mapsDir, setMapsDir] = useState<string | null>(null);

  useEffect(() => {
    void api.mapsDir().then((dir) => {
      setMapsDir(dir);
      setScreen(dir ? "home" : "welcome");
    });
  }, []);

  const chose = (dir: string) => {
    setMapsDir(dir);
    setScreen("home");
  };

  switch (screen) {
    case "loading":
      return null;
    case "welcome":
      return <Welcome onChosen={chose} />;
    case "home":
      return <Home mapsDir={mapsDir!} onChangeFolder={chose} onOpen={() => setScreen("map")} />;
    case "map":
      return <MapScreen onHome={() => setScreen("home")} />;
  }
}
