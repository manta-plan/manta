// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { Tooltip } from "@base-ui/react/tooltip";
import { useEffect } from "react";
import { Redirect, Route, Switch } from "wouter";
import { SWRConfig } from "swr";
import { AppToasts } from "./components/app-toasts";
import { DeploymentBanner } from "./features/deployment/deployment-banner";
import { watchForDeployment } from "./features/deployment/watch";
import { BetaLimitsDialog } from "./features/beta/beta-limits";
import { useSessionUser } from "./features/auth/session";
import { ChatProvider } from "./features/project/components/ai-chat-view";
import { HOME_ROUTES } from "./features/home/routes";
import { useAppStore } from "./features/home/store";
import { HomePage } from "./pages/home";
import { LoginPage } from "./pages/login";
import { PrivacyPage } from "./features/legal/privacy-page";
import { recordSWRConfig } from "./features/project/lib/record-data";
import { ProjectPage } from "./pages/project";

const projectPath = "/project/:projectId/:tab?/:detailId?";

function App() {
  useEffect(() => watchForDeployment(), []);

  return (
    <>
      <AppRoutes />
      <DeploymentBanner />
    </>
  );
}

function AppRoutes() {
  const user = useSessionUser();
  const theme = useAppStore((state) => state.theme);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  if (user === null) {
    return (
      <Switch>
        <Route path={projectPath}>
          <LoginPage />
        </Route>
        <Route path="/login">
          <LoginPage />
        </Route>
        <Route path="/privacy">
          <PrivacyPage />
        </Route>
        <Route>
          <Redirect to="/login" replace />
        </Route>
      </Switch>
    );
  }

  return (
    <ChatProvider key={user.claims.sub} userId={user.claims.sub}>
      <SignedInApp />
    </ChatProvider>
  );
}

function SignedInApp() {
  return (
    // One cache of record reads for every tab (record-data.ts).
    <SWRConfig value={recordSWRConfig}>
      <Tooltip.Provider delay={400} closeDelay={0}>
        <AppToasts>
          <Switch>
            <Route path="/login">
              <Redirect to="/" replace />
            </Route>
            <Route path="/privacy">
              <PrivacyPage />
            </Route>
            <Route path={projectPath}>
              <ProjectPage />
            </Route>
            {HOME_ROUTES.map((route) => (
              <Route key={route.id} path={route.path}>
                <HomePage />
              </Route>
            ))}
            <Route>
              <Redirect to="/" replace />
            </Route>
          </Switch>
          <BetaLimitsDialog />
        </AppToasts>
      </Tooltip.Provider>
    </SWRConfig>
  );
}

export default App;
