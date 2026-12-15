import React from "react";
import { Activity, Cpu, FileCode2, FileSearch } from "lucide-react";
import { config } from "../../config.js";

export const WORKBENCH_NAV_ITEMS = Object.freeze([
  {
    id: "live",
    label: "Live Kernel Monitor",
    shortcut: "1",
    icon: Activity
  },
  {
    id: "trace",
    label: "Trace & Capture",
    shortcut: "2",
    icon: FileSearch
  },
  {
    id: "auditor",
    label: "Code Auditor",
    tooltip: "POSIX -> QNX 8.0 Static Code Auditor",
    shortcut: "3",
    icon: FileCode2
  },
  {
    id: "agent",
    label: "Target C Agent",
    shortcut: "4",
    icon: Cpu
  }
]);

function getEndpointHost(urlString) {
  try {
    const u = new URL(urlString);
    return u.hostname === "localhost" ? `127.0.0.1:${u.port || 8080}` : u.host;
  } catch {
    return "127.0.0.1:8080";
  }
}

/**
 * Flush 204px native IDE sidebar navigation.
 */
export function SidebarNav({
  activeView,
  onSelectView,
  collapsed = false
}) {
  const endpointHost = getEndpointHost(config.API_BASE_URL);

  return (
    <aside
      aria-label="Workbench Views"
      className={`flex shrink-0 flex-col justify-between border-r border-[#23232A] bg-[#0C0C0F] transition-all ${
        collapsed ? "w-12 lg:w-[204px]" : "w-[204px]"
      }`}
    >
      <div className="py-2">
        <div
          className={`mb-1.5 px-3 font-mono-code text-[10px] font-semibold uppercase tracking-[0.08em] text-[#646875] ${
            collapsed ? "hidden lg:block" : "block"
          }`}
        >
          WORKSPACES
        </div>

        <nav className="space-y-0.5 px-1.5">
          {WORKBENCH_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeView === item.id;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectView(item.id)}
                title={`${item.tooltip ?? item.label} [${item.shortcut}]`}
                className={`group flex h-8 w-full items-center justify-between gap-2 rounded-[2px] border-l-2 px-2 text-left transition-colors ${
                  isActive
                    ? "border-l-[#E56B2E] bg-[#151519] text-[#ECEEF2]"
                    : "border-l-transparent bg-transparent text-[#989CA8] hover:bg-[#151519]/60 hover:text-[#ECEEF2]"
                }`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <Icon
                    className={`h-3.5 w-3.5 shrink-0 ${
                      isActive
                        ? "text-[#E56B2E]"
                        : "text-[#646875] group-hover:text-[#989CA8]"
                    }`}
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                  <span
                    className={`truncate text-[12px] font-medium ${
                      collapsed ? "hidden lg:block" : "block"
                    }`}
                  >
                    {item.label}
                  </span>
                </div>

                <kbd
                  className={`shrink-0 font-mono-num text-[10px] text-[#646875] ${
                    collapsed ? "hidden lg:inline-block" : "inline-block"
                  }`}
                >
                  [{item.shortcut}]
                </kbd>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Compact 2-line monospace footer status block */}
      <div className="border-t border-[#23232A] px-3 py-2.5">
        <div
          className={`space-y-1 font-mono-num text-[10px] ${
            collapsed ? "hidden lg:block" : "block"
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[#646875]">API</span>
            <span className="text-[#989CA8]">{endpointHost}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[#646875]">MODE</span>
            <span className="text-[#ECEEF2]">HOST-BRIDGE</span>
          </div>
        </div>

        <div
          className={`text-center font-mono-code text-[9px] text-[#646875] ${
            collapsed ? "lg:hidden" : "hidden"
          }`}
          title={`API ${endpointHost} · MODE HOST-BRIDGE`}
        >
          8080
        </div>
      </div>
    </aside>
  );
}
