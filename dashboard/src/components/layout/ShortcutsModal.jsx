import React from "react";
import { Keyboard, X } from "lucide-react";

const SHORTCUT_ITEMS = [
  { keys: ["1"], description: "Switch to Live Kernel Monitor" },
  { keys: ["2"], description: "Switch to Trace & Capture Workbench" },
  { keys: ["3"], description: "Switch to POSIX -> QNX Code Auditor" },
  { keys: ["4"], description: "Switch to Target C Agent" },
  { keys: ["Space"], description: "Pause / resume live telemetry stream" },
  { keys: ["?"], description: "Toggle keyboard shortcuts reference" },
  { keys: ["Esc"], description: "Close modal or active overlay" }
];

/**
 * Native IDE keyboard shortcuts modal.
 */
export function ShortcutsModal({ open, onClose }) {
  if (!open) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="shortcuts-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-[3px] border border-[#34343F] bg-[#101013]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex h-[34px] items-center justify-between border-b border-[#23232A] bg-[#151519] px-3">
          <div className="flex items-center gap-2">
            <Keyboard className="h-3.5 w-3.5 text-[#E56B2E]" strokeWidth={1.5} aria-hidden="true" />
            <h2
              id="shortcuts-modal-title"
              className="font-mono-code text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#989CA8]"
            >
              Workbench Keyboard Shortcuts
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-5 w-5 items-center justify-center rounded-[2px] border border-[#23232A] bg-[#101013] text-[#989CA8] transition-colors hover:border-[#34343F] hover:text-[#ECEEF2]"
            aria-label="Close shortcuts modal"
          >
            <X className="h-3 w-3" strokeWidth={1.5} />
          </button>
        </div>

        <div className="divide-y divide-[#23232A] px-3.5 py-1">
          {SHORTCUT_ITEMS.map((item) => (
            <div
              key={item.description}
              className="flex items-center justify-between gap-4 py-2"
            >
              <span className="text-[12px] text-[#989CA8]">{item.description}</span>
              <div className="flex shrink-0 items-center gap-1">
                {item.keys.map((key) => (
                  <kbd
                    key={key}
                    className="rounded-[2px] border border-[#34343F] bg-[#151519] px-1.5 py-0.5 font-mono-code text-[10.5px] font-medium text-[#ECEEF2]"
                  >
                    {key}
                  </kbd>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between border-t border-[#23232A] bg-[#0C0C0F] px-3.5 py-2 text-[10.5px] text-[#646875]">
          <span>Shortcuts ignored inside text inputs</span>
          <span className="font-mono-code">Esc to close</span>
        </div>
      </div>
    </div>
  );
}
