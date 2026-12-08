import { createContext, useContext } from 'react';

// The signed-in user and a sign-out function, provided by Gate.jsx.
const AuthContext = createContext(null);

export const AuthProvider = AuthContext.Provider;

export function useAuth() {
  return useContext(AuthContext);
}
