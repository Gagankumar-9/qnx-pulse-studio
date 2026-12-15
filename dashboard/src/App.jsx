import React, { useEffect, useState } from "react";
import { TopStatusBar } from "./components/layout/TopStatusBar.jsx";
import { SidebarNav } from "./components/layout/SidebarNav.jsx";
import { ShortcutsModal } from "./components/layout/ShortcutsModal.jsx";
import { ErrorBoundary } from "./components/ui/ErrorBoundary.jsx";
import { TelemetryProvider, useTelemetry } from "./context/TelemetryContext.jsx";
import { LiveMonitorView } from "./views/LiveMonitorView.jsx";
import { TraceWorkbenchView } from "./views/TraceWorkbenchView.jsx";
import { CodeAuditorView } from "./views/CodeAuditorView.jsx";
import { TargetAgentView } from "./views/TargetAgentView.jsx";

const VIEW_BY_SHORTCUT = Object.freeze({
  "1": "live",
  "2": "trace",
  "3": "auditor",
  "4": "agent"
});

function isInteractiveTarget(target) {
  if (!target || !(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  if (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    tag === "BUTTON"
  ) {
    return true;
  }
  return target.isContentEditable;
}

function WorkbenchShell() {
  const [activeView, setActiveView] = useState("live");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const { togglePause } = useTelemetry();

  useEffect(() => {
    function handleKeyDown(event) {
      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }

      if (event.key === "Escape") {
        setShortcutsOpen(false);
        return;
      }

      if (isInteractiveTarget(event.target)) {
        return;
      }

      if (event.key === " ") {
        if (activeView === "live") {
          event.preventDefault();
          togglePause();
        }
        return;
      }

      if (event.key === "?") {
        event.preventDefault();
        setShortcutsOpen((prev) => !prev);
        return;
      }

      const nextView = VIEW_BY_SHORTCUT[event.key];
      if (nextView) {
        event.preventDefault();
        setActiveView(nextView);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeView, togglePause]);

  function renderActiveView() {
    switch (activeView) {
      case "live":
        return <LiveMonitorView />;
      case "trace":
        return <TraceWorkbenchView />;
      case "auditor":
        return <CodeAuditorView />;
      case "agent":
        return <TargetAgentView />;
      default:
        return <LiveMonitorView />;
    }
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#09090B] text-[#ECEEF2]">
      <TopStatusBar
        sidebarCollapsed={sidebarCollapsed}
        onToggleSidebar={() => setSidebarCollapsed((prev) => !prev)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
      />

      <div className="flex min-h-0 flex-1">
        <SidebarNav
          activeView={activeView}
          onSelectView={setActiveView}
          collapsed={sidebarCollapsed}
        />

        <main className="min-w-0 flex-1 overflow-y-auto bg-[#09090B] p-3.5 lg:p-4">
          {renderActiveView()}
        </main>
      </div>

      <ShortcutsModal
        open={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
      />
    </div>
  );
}

export function App() {
  return (
    <ErrorBoundary>
      <TelemetryProvider>
        <WorkbenchShell />
      </TelemetryProvider>
    </ErrorBoundary>
  );
}

export default App;
