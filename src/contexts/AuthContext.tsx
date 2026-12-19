import { initializeDraftOwner, scopedStorage, restoreSheetToken } from '../accountStorage';
import React, { createContext, useContext, useEffect, useState } from 'react';
import { User, onAuthStateChanged, signInWithPopup, signOut, GoogleAuthProvider } from 'firebase/auth';
import { doc, getDocFromServer, collection, query, where, getDocsFromServer } from 'firebase/firestore';
import { auth, db, googleProvider } from '../services/firebase';
import { authFetch } from '../authFetch';
import type { RecipeReference } from '../../clinicPrescriptionGuidance';

interface AuthContextType {
  user: User | null;
  role: 'admin' | 'user' | null;
  loading: boolean;
  login: () => Promise<void>;
  logout: () => Promise<void>;
  isApproved: boolean;
  googleAccessToken: string | null;
  clinicFormulas: RecipeReference[];
  reconnectGoogle: () => Promise<string | null>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  role: null,
  loading: true,
  login: async () => {},
  logout: async () => {},
  isApproved: false,
  googleAccessToken: null,
  clinicFormulas: [],
  reconnectGoogle: async () => null,
});

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [role, setRole] = useState<'admin' | 'user' | null>(null);
  const [loading, setLoading] = useState(true);
  const [googleAccessToken, setGoogleAccessToken] = useState<string | null>(null);
  const [reference, setReference] = useState<{uid: string; products: RecipeReference[]} | null>(null);
  const clinicFormulas = role && user && reference?.uid === user.uid ? reference.products : [];

  useEffect(() => {
    let current = true;
    setReference(null);
    if (role && user && googleAccessToken) {
      authFetch('/api/formula-reference', {
        method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessToken: googleAccessToken }),
      }).then(async response => {
        if (!response.ok) return;
        const { products, formula } = await response.json();
        const entries = Array.isArray(products) ? products : formula ? [formula] : [];
        if (current) setReference({uid: user.uid, products: entries});
      }).catch(() => { /* An unavailable reference must not interrupt charting. */ });
    }
    return () => { current = false; };
  }, [user, role, googleAccessToken]);

  useEffect(() => {
    let revision = 0;
    const unsubscribeAuth = onAuthStateChanged(auth, async (currentUser) => {
      const currentRevision = ++revision;
      setLoading(true);
      setRole(null);
      setUser(currentUser);
      setGoogleAccessToken(null);
      let nextRole: 'admin' | 'user' | null = null;
      try {
        try {
          initializeDraftOwner(localStorage, currentUser?.uid || null);
          setGoogleAccessToken(restoreSheetToken(localStorage, sessionStorage, currentUser?.uid || null));
        } catch { /* Storage may be disabled. */ }
        if (!currentUser?.emailVerified || !currentUser.email) return;
        if (currentUser.email === 'kanata840@gmail.com') {
          nextRole = 'admin';
          return;
        }
        const email = currentUser.email.toLowerCase().trim();
        const direct = await getDocFromServer(doc(db, 'users', email));
        let value = direct.data()?.role;
        if (!direct.exists()) {
          const legacy = await getDocsFromServer(query(collection(db, 'users'), where('email', '==', currentUser.email)));
          value = legacy.docs[0]?.data().role;
        }
        if (value === 'admin' || value === 'user') nextRole = value;
      } catch {
        console.warn('Chart access could not be verified.');
      } finally {
        if (currentRevision === revision) {
          setRole(nextRole);
          setLoading(false);
        }
      }
    });
    return () => { revision++; unsubscribeAuth(); };
  }, []);

  const rememberSheetToken = (uid: string, token: string) => {
    if (auth.currentUser?.uid !== uid) return null;
    setGoogleAccessToken(token);
    try { scopedStorage(sessionStorage, uid).setItem('googleAccessToken', token); } catch { /* Memory still works. */ }
    return token;
  };

  const login = async () => {
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (credential?.accessToken) {
        rememberSheetToken(result.user.uid, credential.accessToken);
      }
    } catch (err) {
      console.warn('Google sign-in did not complete.');
    }
  };

  const reconnectGoogle = async () => {
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (credential?.accessToken) {
        return rememberSheetToken(result.user.uid, credential.accessToken);
      }
    } catch (err) {
      console.warn('Google sign-in did not complete.');
    }
    return null;
  };

  const logout = async () => {
    setGoogleAccessToken(null);
    try { scopedStorage(sessionStorage, auth.currentUser?.uid || null).removeItem('googleAccessToken'); } catch { /* Continue signing out. */ }
    await signOut(auth);
  };

  return (
    <AuthContext.Provider value={{ user, role, loading, login, logout, isApproved: role !== null, googleAccessToken, reconnectGoogle, clinicFormulas }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
