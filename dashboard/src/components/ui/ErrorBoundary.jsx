import React from "react";
import { AlertOctagon, RotateCcw, RefreshCw } from "lucide-react";

function sanitizeErrorSummary(error) {
  if (!error || typeof error.message !== "string" || error.message.trim().length === 0) {
    return "An unexpected UI rendering fault occurred.";
  }
  // Keep only the first line and cap length so stack frames or paths never leak
  const firstLine = error.message.split(/\r?\n/)[0].trim();
  return firstLine.slice(0, 140);
}

/**
 * React ErrorBoundary catching render and lifecycle faults with sanitized engineering fallback.
 */
export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = {
      hasError: false,
      summary: ""
    };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      summary: sanitizeErrorSummary(error)
    };
  }

  componentDidCatch() {
    // Fault captured safely in state; avoid leaking stack dumps to UI
  }

  handleRetryView = () => {
    this.setState({ hasError: false, summary: "" });
  };

  handleReloadWorkbench = () => {
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="flex min-h-screen items-center justify-center bg-[#09090B] p-6 text-[#ECEEF2]">
        <div className="w-full max-w-lg rounded-[3px] border border-[#23232A] bg-[#101013] p-5">
          <div className="flex items-center gap-2.5 border-b border-[#23232A] pb-3">
            <AlertOctagon
              className="h-4 w-4 shrink-0 text-[#F85149]"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <h1 className="font-mono-code text-[11px] font-semibold uppercase tracking-[0.08em] text-[#ECEEF2]">
              Workbench Render Fault Isolated
            </h1>
          </div>

          <div className="mt-3 rounded-[2px] border border-[#23232A] bg-[#0C0C0F] px-3 py-2.5">
            <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[#646875]">
              Sanitized Fault Summary
            </div>
            <p className="mt-1 font-mono-code text-[12px] text-[#ECEEF2]">
              {this.state.summary}
            </p>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={this.handleRetryView}
              className="inline-flex h-7 items-center gap-1.5 rounded-[2px] border border-[#34343F] bg-[#151519] px-3 text-[11.5px] font-medium text-[#ECEEF2] transition-colors hover:border-[#E56B2E] hover:text-[#E56B2E]"
            >
              <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
              Retry View
            </button>

            <button
              type="button"
              onClick={this.handleReloadWorkbench}
              className="inline-flex h-7 items-center gap-1.5 rounded-[2px] border border-[#23232A] bg-[#09090B] px-3 text-[11.5px] font-medium text-[#989CA8] transition-colors hover:border-[#34343F] hover:text-[#ECEEF2]"
            >
              <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
              Reload Workbench
            </button>
          </div>
        </div>
      </div>
    );
  }
}
