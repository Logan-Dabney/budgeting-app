import { createContext, useContext } from 'react';
import type { ServerInfo } from '../../../shared/types/server.ts';

type Person = ServerInfo['person'];

/** Who is signed in (App sets it); null until the server has said. */
export const PersonContext = createContext<Person | null>({ id: 0, name: '', role: 'owner' });

/** Everyone who uses the app, the owner first (App sets it); empty until the server has said. */
export const PeopleContext = createContext<ServerInfo['people']>([]);

/**
 * Whether to show what only the owner may use. The server refuses members either way; this keeps
 * buttons that can't work off the screen. False until it's known.
 */
export const useIsOwner = (): boolean => useContext(PersonContext)?.role === 'owner';
