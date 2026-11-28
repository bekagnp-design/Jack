// Online play configuration (see NETCODE.md). Fill these in once the Supabase project
// exists: Project Settings -> API -> Project URL and the *publishable* (anon) key. Both are
// public by design (they ship in the client bundle); never put a service_role key here.
// While either is empty, online play is "coming soon" (netAvailable() === false), except
// for the dev/test LocalTransport selected with ?net=local.

export const SUPABASE_URL = '';
export const SUPABASE_KEY = '';

/** Max humans per room (the grid has 8 slots; bots fill the rest). */
export const ROOM_MAX_PLAYERS = 8;
