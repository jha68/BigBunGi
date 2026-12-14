import { createRoot } from "react-dom/client";
import { AIProvider } from "./AIProvider.jsx";
import App from "./App.jsx";
import SaaSGate from "./SaaSGate.jsx";
import ServicePage, { ServiceDialogs } from "./ServicePages.jsx";
import { SERVICE_PATHS } from "../../shared/service-policy.mjs";
import "@fontsource-variable/inter";
import "@fontsource/instrument-serif/latin-400-italic.css";
import "@fontsource-variable/jetbrains-mono";
import "./styles.css";

const application = SERVICE_PATHS.has(location.pathname) ? (
  <ServicePage path={location.pathname} />
) : (
  <SaaSGate>
    {(restored, onStateChange, syncControls, identity) => (
      <AIProvider
        key={identity.user?.id || "guest"}
        registerBeforeLogout={syncControls.registerBeforeLogout}
        account={identity}
      >
        <App
          key={identity.restoreVersion || 0}
          restoreServer={Boolean(identity.restoreVersion)}
          initialState={restored}
          onStateChange={onStateChange}
          syncControls={syncControls}
          storageKey={identity.storage.practice}
          examStorage={identity.examStorage}
        />
      </AIProvider>
    )}
  </SaaSGate>
);
createRoot(document.getElementById("root")).render(<ServiceDialogs>{application}</ServiceDialogs>);
