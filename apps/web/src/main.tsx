import { StrictMode, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { LiveApp } from "./app/LiveApp";
import { installMotionProperties } from "./app/motion/cssMotion";
import { installStaleChunkReload } from "./app/staleChunkReload";
import { installTheme } from "./app/theme/theme";
import { loadOpeningCards } from "./lib/liveCatalog";
import { liveSlugFromPath } from "./lib/liveRoutes";
import "./app/app.css";

installStaleChunkReload();
installMotionProperties(document.documentElement);
installTheme();

// The studio needs the dev server and local API, so builds ship the Live app alone.
const App: ComponentType = import.meta.env.DEV
  ? (await import("./studio/StudioApp")).StudioApp
  : LiveApp;

/**
 * The page has been downloading its first previews all along, so they are a
 * moment away. React holds a preview back for 300ms or more once its loading
 * frame has shown, so the first render waits for them, but never for long.
 */
const OPENING_WAIT_MS = 150;
await Promise.race([
  loadOpeningCards(liveSlugFromPath(location.pathname)),
  new Promise(resolve => setTimeout(resolve, OPENING_WAIT_MS)),
]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
