import { Navigate, Route, Routes } from "react-router-dom";
import AppShell from "./components/AppShell.jsx";
import RequireAuth, { RequirePermission } from "./components/RequireAuth.jsx";
import AuditPage from "./pages/AuditPage.jsx";
import DashboardPage from "./pages/DashboardPage.jsx";
import HomePage from "./home/HomePage.jsx";
import DatasetPage from "./pages/DatasetPage.jsx";
import LiveSessionPage from "./pages/LiveSessionPage.jsx";
import LoginPage from "./pages/LoginPage.jsx";
import NotFoundPage from "./pages/NotFoundPage.jsx";
import RegisterPage from "./pages/RegisterPage.jsx";
import SecurityPage from "./pages/SecurityPage.jsx";
import UsersPage from "./pages/UsersPage.jsx";
import VocabularyPage from "./pages/VocabularyPage.jsx";

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="*" element={<NotFoundPage />} />

      <Route
        element={
          <RequireAuth>
            <AppShell />
          </RequireAuth>
        }
      >
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route
          path="/live"
          element={
            <RequirePermission any={["session:start", "session:read_all"]}>
              <LiveSessionPage />
            </RequirePermission>
          }
        />
        <Route
          path="/vocabulary"
          element={
            <RequirePermission any={["vocabulary:read"]}>
              <VocabularyPage />
            </RequirePermission>
          }
        />
        <Route
          path="/dataset"
          element={
            <RequirePermission any={["consent:write", "consent:read", "dataset:read"]}>
              <DatasetPage />
            </RequirePermission>
          }
        />
        <Route
          path="/users"
          element={
            <RequirePermission any={["user:manage"]}>
              <UsersPage />
            </RequirePermission>
          }
        />
        <Route
          path="/audit"
          element={
            <RequirePermission any={["audit:read"]}>
              <AuditPage />
            </RequirePermission>
          }
        />
        <Route path="/security" element={<SecurityPage />} />
      </Route>
    </Routes>
  );
}
