import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App.tsx";
import { reportErrors } from "./lib/reportErrors.ts";

reportErrors();

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
