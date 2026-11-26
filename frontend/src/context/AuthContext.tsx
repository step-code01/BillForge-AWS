import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from "react";
import {
  AuthUser,
  clearAuthToken,
  getAuthToken,
  getCurrentUser,
  loginApi,
} from "../api/client";

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  isAdmin: boolean;
  authProvider: string;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authProvider, setAuthProvider] = useState<string>("local");
  const [loading, setLoading] = useState<boolean>(() => Boolean(getAuthToken()));

  useEffect(() => {
    const token = getAuthToken();
    if (!token) {
      setLoading(false);
      return;
    }
    getCurrentUser()
      .then((res) => {
        setUser(res.user);
        setAuthProvider(res.auth_provider || "local");
      })
      .catch(() => {
        clearAuthToken();
        setUser(null);
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const onExpired = () => {
      setUser(null);
    };
    window.addEventListener("billforge:auth-expired", onExpired);
    return () => window.removeEventListener("billforge:auth-expired", onExpired);
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    const res = await loginApi(email, password);
    setUser(res.user);
    setAuthProvider(res.auth_provider || "local");
  }, []);

  const signOut = useCallback(() => {
    clearAuthToken();
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        isAdmin: user?.role === "Admin",
        authProvider,
        signIn,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
