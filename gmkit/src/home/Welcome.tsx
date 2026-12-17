import { useState } from "react";
import { FolderOpen } from "lucide-react";
import { chooseMapsFolder } from "./folder";

/** First launch: the user picks where their maps live. */
export function Welcome({ onChosen }: { onChosen(dir: string): void }) {
  const [error, setError] = useState("");
  const choose = () =>
    chooseMapsFolder()
      .then((dir) => dir && onChosen(dir))
      .catch((e) => setError(String(e)));

  return (
    <div className="welcome">
      <div className="welcome-card">
        <h1>Welcome to GM Kit</h1>
        <p>Choose a folder to keep your maps in. Each map gets its own folder inside it, so you can back them up or sync them like any other files.</p>
        <button className="primary" onClick={choose}>
          <FolderOpen size={16} />
          <span>Choose folder</span>
        </button>
        {error && <p className="home-error">{error}</p>}
      </div>
    </div>
  );
}
