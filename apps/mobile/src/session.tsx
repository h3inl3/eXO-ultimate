/**
 * Sign-in and the signed-in user's teams.
 * Cognito managed login (auth code + PKCE) in the system browser. The refresh token lives in the
 * keychain/keystore (SecureStore); the short-lived access token only in memory.
 */
import * as AuthSession from 'expo-auth-session';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { createApiClient } from '@exo/api-client';
import { forget, forgetAll, load, save } from './store';
import { apiError } from './ui';

WebBrowser.maybeCompleteAuthSession();

// Public values; EXPO_PUBLIC_* in apps/mobile/.env.local overrides them for local work.
export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'https://api.exoteric.llc';
const DOMAIN = process.env.EXPO_PUBLIC_COGNITO_DOMAIN ?? 'https://exo-709664800643.auth.us-east-2.amazoncognito.com';
const CLIENT_ID = process.env.EXPO_PUBLIC_COGNITO_CLIENT_ID ?? '4t67itkf2m3sesi801jn4ou92l';
/** Web app origin, for invite links (players accept them in any browser). */
export const WEB_URL = process.env.EXPO_PUBLIC_WEB_URL ?? 'https://app.exoteric.llc';

const discovery = {
  authorizationEndpoint: `${DOMAIN}/oauth2/authorize`,
  tokenEndpoint: `${DOMAIN}/oauth2/token`,
  revocationEndpoint: `${DOMAIN}/oauth2/revoke`,
};
const redirectUri = AuthSession.makeRedirectUri({ scheme: 'exoultimate', path: 'auth/callback' });
const KEY = { refresh: 'exo_rt', team: 'exo_team' };

let access: { token: string; expires: number } | null = null;
let refreshing: Promise<string | null> | null = null;
let onSignedOut = () => {};

/** A valid access token, refreshed when needed; null once the session is gone. */
async function getToken(): Promise<string | null> {
  if (access && access.expires > Date.now() + 60_000) return access.token;
  // One refresh at a time: parallel requests share it.
  refreshing ??= (async () => {
    const refreshToken = await SecureStore.getItemAsync(KEY.refresh);
    if (!refreshToken) return null;
    try {
      const res = await AuthSession.refreshAsync({ clientId: CLIENT_ID, refreshToken }, discovery);
      access = { token: res.accessToken, expires: Date.now() + (res.expiresIn ?? 3600) * 1000 };
      return access.token;
    } catch (e) {
      // Only when Cognito itself says no. No signal must not sign anyone out.
      if (e instanceof AuthSession.TokenError) {
        await SecureStore.deleteItemAsync(KEY.refresh); // revoked or expired
        access = null;
        onSignedOut();
      }
      return null;
    }
  })().finally(() => (refreshing = null));
  return refreshing;
}

export const api = createApiClient(API_URL, undefined, getToken);

type Team = { id: string; name: string; division: 'mixed' | 'women' | 'open'; role: 'owner' | 'coach' | 'stat_keeper' | 'player' };
type Me = { id: string; email: string; name: string | null };
type Session = {
  status: 'loading' | 'signedOut' | 'signedIn';
  me: Me | null;
  teams: Team[];
  team: Team | null;
  signIn: () => Promise<string | null>;
  signOut: () => Promise<void>;
  /** Null once the account is gone, otherwise what went wrong. */
  deleteAccount: () => Promise<string | null>;
  setTeam: (id: string) => void;
  reload: () => Promise<void>;
};

const Ctx = createContext<Session | null>(null);
export const useSession = () => useContext(Ctx)!;
export const isStaff = (role?: string) => role === 'owner' || role === 'coach';

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Session['status']>('loading');
  const [me, setMe] = useState<Me | null>(null);
  const [teams, setTeams] = useState<Team[]>([]);
  const [teamId, setTeamId] = useState<string | null>(null);
  const [request, , promptAsync] = AuthSession.useAuthRequest(
    { clientId: CLIENT_ID, redirectUri, scopes: ['openid', 'email', 'profile'], usePKCE: true },
    discovery,
  );

  const reload = useCallback(async () => {
    const saved = await SecureStore.getItemAsync(KEY.team);
    const fresh = await Promise.all([api.GET('/v1/me'), api.GET('/v1/teams')]).then(
      ([m, t]) => (m.data && t.data ? { me: m.data, teams: t.data } : null),
      () => null,
    );
    if (fresh) save('profile', fresh);
    // With no signal, carry on as the last signed-in user.
    const profile = fresh ?? load<{ me: Me; teams: Team[] }>('profile');
    if (!profile) return setStatus('signedOut');
    setMe(profile.me);
    setTeams(profile.teams);
    setTeamId((cur) => cur ?? saved);
    setStatus('signedIn');
  }, []);

  useEffect(() => {
    onSignedOut = () => {
      forget('profile');
      setStatus('signedOut');
    };
    SecureStore.getItemAsync(KEY.refresh).then((tok) => (tok ? reload() : setStatus('signedOut')));
  }, [reload]);

  const signIn = useCallback(async () => {
    // Private browser session: no Cognito cookie outlives sign-out, so sign-out needs no browser trip.
    const res = await promptAsync({ preferEphemeralSession: true });
    if (res.type !== 'success' || !request?.codeVerifier) return res.type === 'cancel' || res.type === 'dismiss' ? null : 'Sign-in failed.';
    try {
      const tokens = await AuthSession.exchangeCodeAsync(
        { clientId: CLIENT_ID, code: res.params.code!, redirectUri, extraParams: { code_verifier: request.codeVerifier } },
        discovery,
      );
      if (!tokens.refreshToken) return 'Sign-in failed.';
      await SecureStore.setItemAsync(KEY.refresh, tokens.refreshToken);
      access = { token: tokens.accessToken, expires: Date.now() + (tokens.expiresIn ?? 3600) * 1000 };
      await reload();
      return null;
    } catch {
      return 'Sign-in failed.';
    }
  }, [promptAsync, reload, request]);

  const signOut = useCallback(async () => {
    const refreshToken = await SecureStore.getItemAsync(KEY.refresh);
    if (refreshToken) await AuthSession.revokeAsync({ clientId: CLIENT_ID, token: refreshToken }, discovery).catch(() => {});
    await Promise.all([SecureStore.deleteItemAsync(KEY.refresh), SecureStore.deleteItemAsync(KEY.team)]);
    access = null;
    // Game logs stay: they may hold events that haven't uploaded yet.
    forget('profile');
    setMe(null);
    setTeams([]);
    setTeamId(null);
    setStatus('signedOut');
  }, []);

  const deleteAccount = useCallback(async () => {
    const res = await api.DELETE('/v1/me').catch(() => null);
    if (!res) return 'Could not reach the server. Try again when you have signal.';
    // The status, not `error`: an empty error body leaves that unset, and this wipes the phone.
    if (!res.response.ok) return apiError(res.error);
    await signOut();
    forgetAll();
    return null;
  }, [signOut]);

  const setTeam = useCallback((id: string) => {
    setTeamId(id);
    SecureStore.setItemAsync(KEY.team, id);
  }, []);

  const team = teams.find((t) => t.id === teamId) ?? teams[0] ?? null;
  return (
    <Ctx.Provider value={{ status, me, teams, team, signIn, signOut, deleteAccount, setTeam, reload }}>
      {children}
    </Ctx.Provider>
  );
}
