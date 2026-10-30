import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./index.css";
import { initObservability } from "./lib/observability";
import { initAnalytics } from "./lib/analytics";

initObservability();
initAnalytics();

createRoot(document.getElementById("root")!).render(<App />);
