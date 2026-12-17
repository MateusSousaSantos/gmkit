import { useEffect, useState } from "react";
import App from "../App";
import { api } from "../map/api";
import { Home } from "./Home";
import { Welcome } from "./Welcome";
import "./home.css";

type Screen = "loading" | "welcome" | "home" | "editor";

/** Picks the screen (design/home.md): the welcome screen until a maps folder is chosen, then home, then the editor. */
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
      return <Home mapsDir={mapsDir!} onChangeFolder={chose} onOpen={() => setScreen("editor")} />;
    case "editor":
      return <App onHome={() => setScreen("home")} />;
  }
}
