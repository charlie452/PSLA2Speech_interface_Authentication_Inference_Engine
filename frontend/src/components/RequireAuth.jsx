import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext.jsx";
import { Spinner } from "./ui.jsx";

export function BootScreen() {
  return (
    <div className="boot-screen">
      <span className="brand-mark boot-mark">PS</span>
      <Spinner size={22} />
      <span>Restoring your secure session…</span>
    </div>
  );
}

export default function RequireAuth({ children }) {
  const { user, booting } = useAuth();
  const location = useLocation();

  if (booting) return <BootScreen />;
  if (!user) {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  return children;
}

export function RequirePermission({ any = [], children }) {
  const { can } = useAuth();
  if (any.length === 0 || any.some((permission) => can(permission))) return children;
  return <Navigate to="/dashboard" replace state={{ denied: true }} />;
}
