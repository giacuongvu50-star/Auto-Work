import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import WorkspaceRecovery from "./components/WorkspaceRecovery";
import "./globals.css";
import "./studio.css";
import "./workbench-feedback.css";
import "./button-system.css";
import "./navigation.css";
import "./glass-workspace.css";
import "./select-system.css";
import "./channel-colors.css";
import "./workspace-atmosphere.css";
import "./conversation-layout.css";
import { initializeTheme } from "./components/layout/ThemeToggle";
initializeTheme();

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <WorkspaceRecovery><App /></WorkspaceRecovery>
  </React.StrictMode>,
);
