import { lazy, Suspense, useEffect, useState } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { activeConnection, setActive } from "./lib/conn";

// `?demo=1` opens the in-browser demo data directly (handy for previews and screenshots).
if (typeof location !== "undefined" && new URLSearchParams(location.search).has("demo") && !activeConnection()) setActive("demo");
import { Shell } from "./components/Shell";
import { Toaster } from "./components/ui";
import { clientVersion, isIOS } from "./lib/native";
import ClientUpdate from "./components/ClientUpdate";
import Connect from "./pages/Connect";
import Projects from "./pages/Projects";
import Overview from "./pages/Overview";
import SystemHealth from "./pages/SystemHealth";
import ProjectPage from "./pages/ProjectPage";
import ServerPage from "./pages/ServerPage";
import Servers from "./pages/Servers";
import Alerts from "./pages/Alerts";
import AgentPage from "./pages/AgentPage";
import { FieldsSkeleton } from "./components/Skeletons";
import { BoardListSkeleton, PublicBoardSkeleton } from "./components/BoardSkeletons";

const Boards = lazy(()=> import("./pages/Boards"));
const PublicBoard = lazy(()=> import("./pages/PublicBoard"));
const ExternalAgent = lazy(() => import("./pages/ExternalAgent"));
const SettingsPage = lazy(() => import("./pages/Settings"));

export default function App() {
  const loc = useLocation();
  const [, force] = useState(0);
  // re-evaluate the active connection whenever it changes (connect / disconnect)
  useEffect(() => {
    const h = () => force((n) => n + 1);
    window.addEventListener("ph-connection", h);
    return () => window.removeEventListener("ph-connection", h);
  }, []);
  if (loc.pathname === "/status" || loc.pathname === "/status/") return <Suspense fallback={<PublicBoardSkeleton/>}><PublicBoard key={loc.hash} token={loc.hash.slice(1)}/></Suspense>;
  const conn = activeConnection();
  const authed = !!conn;
  return (
    <>
      <Toaster />
      {clientVersion && !isIOS && <ClientUpdate/>}
      <Routes>
        <Route path="/connect" element={<Connect />} />
        {authed ? (
          <Route element={<Shell key={conn.id} conn={conn} />}>
            <Route index element={<Overview />} />
            <Route path="health" element={<SystemHealth />} />
            <Route path="projects" element={<Projects />} />
            <Route path="projects/:id" element={<ProjectPage />} />
            <Route path="projects/:id/:tab" element={<ProjectPage />} />
            <Route path="boards" element={<Suspense fallback={<BoardListSkeleton/>}><Boards/></Suspense>} />
            <Route path="servers" element={<Servers />} />
            <Route path="servers/:id" element={<ServerPage />} />
            <Route path="alerts" element={<Alerts />} />
            <Route path="agent" element={<AgentPage />} />
            <Route path="external-agent" element={<Suspense fallback={<FieldsSkeleton/>}><ExternalAgent /></Suspense>} />
            <Route path="settings" element={<Suspense fallback={<FieldsSkeleton/>}><SettingsPage /></Suspense>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        ) : (
          <Route path="*" element={<Navigate to="/connect" replace state={{ from: loc.pathname }} />} />
        )}
      </Routes>
    </>
  );
}
