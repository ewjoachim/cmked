const GITLAB = "https://gitlab.com";
const API = GITLAB + "/api/v4";
const CLIENT_ID: string | undefined = import.meta.env.VITE_GITLAB_CLIENT_ID;
const AUTH_KEY = "cmked.auth";
const PENDING_KEY = "cmked.oauth-pending";

interface Auth {
  access: string;
  refresh: string;
  verifier: string;
  expires: number;
}

export interface Project {
  id: number;
  path_with_namespace: string;
  name_with_namespace: string;
  default_branch: string | null;
  web_url: string;
}

export interface Branch {
  name: string;
  default: boolean;
  commit: { committed_date: string };
}

export interface TreeEntry {
  id: string;
  path: string;
  type: "blob" | "tree";
}

export interface FileVersion {
  text: string;
  lastCommit: string;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const redirectUri = () => location.origin + location.pathname;

function loadAuth(): Auth | null {
  try {
    return JSON.parse(localStorage.getItem(AUTH_KEY) ?? "null");
  } catch {
    return null;
  }
}

function storeAuth(verifier: string, r: { access_token: string; refresh_token: string; expires_in?: number }) {
  const auth: Auth = { access: r.access_token, refresh: r.refresh_token, verifier, expires: Date.now() + (r.expires_in ?? 7200) * 1000 };
  localStorage.setItem(AUTH_KEY, JSON.stringify(auth));
}

export const signedIn = () => loadAuth() !== null;
export const configured = () => !!CLIENT_ID;

export function signOut() {
  localStorage.removeItem(AUTH_KEY);
}

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** Sends the browser to GitLab's consent page; it comes back to this page with ?code=…&state=…. */
export async function signIn(returnHash: string) {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  sessionStorage.setItem(PENDING_KEY, JSON.stringify({ verifier, state, returnHash }));
  const q = new URLSearchParams({
    client_id: CLIENT_ID!,
    redirect_uri: redirectUri(),
    response_type: "code",
    state,
    scope: "api",
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  location.assign(`${GITLAB}/oauth/authorize?${q}`);
}

async function tokenRequest(params: Record<string, string>) {
  const res = await fetch(GITLAB + "/oauth/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID!, redirect_uri: redirectUri(), ...params }),
  });
  if (!res.ok) throw new ApiError(res.status, `GitLab refused the sign-in (${res.status})`);
  return res.json();
}

/** Finishes a sign-in if the page was loaded by GitLab's redirect. Returns the hash to restore, or null. */
export async function completeSignIn(): Promise<string | null> {
  const q = new URLSearchParams(location.search);
  const code = q.get("code");
  const pending = JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? "null") as { verifier: string; state: string; returnHash: string } | null;
  if (!code && !q.get("error")) return null;
  sessionStorage.removeItem(PENDING_KEY);
  history.replaceState(null, "", location.pathname);
  if (!code) throw new Error(q.get("error_description") ?? "Sign-in was cancelled");
  if (!pending || pending.state !== q.get("state")) throw new Error("Sign-in response did not match this browser tab; please try again");
  storeAuth(pending.verifier, await tokenRequest({ code, grant_type: "authorization_code", code_verifier: pending.verifier }));
  return pending.returnHash;
}

let refreshing: Promise<void> | null = null;

function refreshToken(auth: Auth) {
  refreshing ??= tokenRequest({ refresh_token: auth.refresh, grant_type: "refresh_token", code_verifier: auth.verifier })
    .then(r => storeAuth(auth.verifier, r))
    .catch(err => {
      signOut();
      throw err;
    })
    .finally(() => (refreshing = null));
  return refreshing;
}

async function api(path: string, init: RequestInit = {}, retried = false): Promise<Response> {
  let auth = loadAuth();
  if (!auth) throw new ApiError(401, "Not signed in");
  if (auth.expires - Date.now() < 60_000) {
    await refreshToken(auth);
    auth = loadAuth()!;
  }
  const res = await fetch(API + path, { ...init, headers: { authorization: `Bearer ${auth.access}`, ...init.headers } });
  if (res.status === 401 && !retried) {
    await refreshToken(auth);
    return api(path, init, true);
  }
  if (!res.ok) {
    let msg = res.statusText;
    try {
      const body = await res.json();
      msg = typeof body.message === "string" ? body.message : JSON.stringify(body.message ?? body.error ?? body);
    } catch {}
    throw new ApiError(res.status, msg);
  }
  return res;
}

async function all<T>(path: string): Promise<T[]> {
  const out: T[] = [];
  for (let page = "1"; page; ) {
    const res = await api(`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`);
    out.push(...((await res.json()) as T[]));
    page = res.headers.get("x-next-page") ?? "";
  }
  return out;
}

const pid = (project: Project | string) => encodeURIComponent(typeof project === "string" ? project : project.id);
const enc = encodeURIComponent;

export const currentUser = async () => (await (await api("/user")).json()) as { name: string; username: string };

export const listProjects = () =>
  all<Project>("/projects?membership=true&min_access_level=30&simple=true&order_by=last_activity_at&archived=false");

export const getProject = async (path: string) => (await (await api(`/projects/${pid(path)}`)).json()) as Project;

export const listBranches = (p: Project) => all<Branch>(`/projects/${pid(p)}/repository/branches`);

export const createBranch = async (p: Project, name: string, ref: string) =>
  (await (await api(`/projects/${pid(p)}/repository/branches?branch=${enc(name)}&ref=${enc(ref)}`, { method: "POST" })).json()) as Branch;

export const listTree = (p: Project, ref: string) => all<TreeEntry>(`/projects/${pid(p)}/repository/tree?recursive=true&ref=${enc(ref)}`);

export const readBlob = async (p: Project, sha: string) => (await api(`/projects/${pid(p)}/repository/blobs/${sha}/raw`)).text();

export async function readFile(p: Project, ref: string, path: string): Promise<FileVersion> {
  const f = (await (await api(`/projects/${pid(p)}/repository/files/${enc(path)}?ref=${enc(ref)}`)).json()) as {
    content: string;
    last_commit_id: string;
  };
  const bytes = Uint8Array.from(atob(f.content), c => c.charCodeAt(0));
  return { text: new TextDecoder().decode(bytes), lastCommit: f.last_commit_id };
}

/** Commits one file; refused with a 400 if `lastCommit` is no longer the file's latest commit on the branch. Returns the new commit. */
export async function commitFile(p: Project, branch: string, path: string, text: string, lastCommit: string, message: string) {
  const res = await api(`/projects/${pid(p)}/repository/commits`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ branch, commit_message: message, actions: [{ action: "update", file_path: path, content: text, last_commit_id: lastCommit }] }),
  });
  return ((await res.json()) as { id: string }).id;
}

export const isConflict = (err: unknown) => err instanceof ApiError && err.status === 400 && /changed since/i.test(err.message);

export async function mergeRequestUrl(p: Project, branch: string) {
  const open = (await (await api(`/merge_requests?scope=all&state=opened&source_branch=${enc(branch)}`)).json()) as {
    web_url: string;
    source_project_id: number;
  }[];
  return open.find(mr => mr.source_project_id === p.id)?.web_url ?? `${p.web_url}/-/merge_requests/new?${new URLSearchParams({ "merge_request[source_branch]": branch })}`;
}

export const branchUrl = (p: Project, branch: string) => `${p.web_url}/-/tree/${branch.split("/").map(enc).join("/")}`;
