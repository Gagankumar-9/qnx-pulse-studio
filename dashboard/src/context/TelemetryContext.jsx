import React, { createContext, useContext } from "react";
import { useQnxTelemetry } from "../hooks/useQnxTelemetry.js";

const TelemetryContext = createContext(null);

/**
 * Provides a single shared WebSocket telemetry connection across all workbench views.
 */
export function TelemetryProvider({ children }) {
  const telemetry = useQnxTelemetry();
  return (
    <TelemetryContext.Provider value={telemetry}>
      {children}
    </TelemetryContext.Provider>
  );
}

/**
 * Access shared QNX 8.0 live telemetry state and command dispatchers.
 */
export function useTelemetry() {
  const context = useContext(TelemetryContext);
  if (context === null) {
    throw new Error("useTelemetry must be used within a TelemetryProvider");
  }
  return context;
}
