import { ApiError } from "@/lib/rules";
import type { Api } from "./api";
import type { ErrorCode, Hex } from "./types";

interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export async function request<T>(base: string, path: string, init: RequestInit = {}, token?: string): Promise<T> {
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (typeof init.body === "string") headers.set("Content-Type", "application/json");

  let res: Response;
  try {
    res = await fetch(`${base}${path}`, { ...init, headers });
  } catch {
    throw new ApiError("NETWORK", "The app cannot reach its server. Check that the backend is running, then try again.");
  }
  if (res.status === 204) return undefined as T;

  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new ApiError("UNEXPECTED", `The server sent an answer the app cannot read (status ${res.status}). Try again.`);
  }
  if (!res.ok) {
    const error = (body as { error?: { code?: ErrorCode; message?: string; fields?: string[] } } | null)?.error;
    throw new ApiError(
      error?.code ?? "UNEXPECTED",
      error?.message ?? `The server refused the request (status ${res.status}).`,
      error?.fields ?? [],
    );
  }
  return body as T;
}

/** Follows `nextCursor` until an empty page, as openapi.yaml describes. */
export async function readAll<T>(load: (query: string) => Promise<Page<T>>, filter: Record<string, string> = {}): Promise<T[]> {
  const all: T[] = [];
  let after: string | null = null;
  for (;;) {
    const query = new URLSearchParams({ ...filter, limit: "100" });
    if (after) query.set("after", after);
    const page: Page<T> = await load(`?${query}`);
    all.push(...page.items);
    if (page.items.length < 100 || !page.nextCursor || page.nextCursor === after) return all;
    after = page.nextCursor;
  }
}

export function httpApi(base: string, getToken: () => string | undefined, onLoggedOut: () => void): Api {
  const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const token = getToken();
    try {
      return await request<T>(
        base,
        path,
        { method, body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body) },
        token,
      );
    } catch (e) {
      if (token && e instanceof ApiError && e.code === "NOT_LOGGED_IN") onLoggedOut();
      throw e;
    }
  };
  const get = <T>(path: string) => call<T>("GET", path);
  const post = <T>(path: string, body?: unknown) => call<T>("POST", path, body);
  const list = <T>(path: string, filter?: Record<string, string>) => readAll<T>((q) => get(`${path}${q}`), filter);

  return {
    getMe: () => get("/me"),
    updateMe: (input) => call("PUT", "/me", input),

    listListings: ({ service, hiringType, owner } = {}) =>
      list("/listings", { ...(service && { service }), ...(hiringType && { hiringType }), ...(owner && { owner }) }),
    getListing: (id) => get(`/listings/${id}`),
    createListing: (input) => post("/listings", input),
    updateListing: (id, input) => call("PUT", `/listings/${id}`, input),

    createJob: (input) => post("/jobs", input),
    listJobs: (role) => list("/jobs", role ? { role } : {}),
    getJob: (id) => get(`/jobs/${id}`),
    declineJob: (id) => post(`/jobs/${id}/decline`),
    cancelJob: (id) => post(`/jobs/${id}/cancel`),
    endRetainer: (id) => post(`/jobs/${id}/end`),

    listRoadmaps: async (jobId) => (await get<{ items: Awaited<ReturnType<Api["listRoadmaps"]>> }>(`/jobs/${jobId}/roadmaps`)).items,
    createRoadmap: (jobId, input) => post(`/jobs/${jobId}/roadmaps`, input),
    signRoadmap: (id, signature: Hex) => post(`/roadmaps/${id}/signature`, { signature }),
    approveRoadmap: (id) => post(`/roadmaps/${id}/approve`),
    requestRoadmapChanges: (id, comment) => post(`/roadmaps/${id}/request-changes`, { comment }),
    rejectRoadmap: (id, comment) => post(`/roadmaps/${id}/reject`, { comment }),

    getSprint: (id) => get(`/sprints/${id}`),
    retryIssues: (id) => post(`/sprints/${id}/issues/retry`),
    updateTask: (id, change) => call("PATCH", `/tasks/${id}`, change),
    addEvidence: (taskId, input) => post(`/tasks/${taskId}/evidence`, input),
    requestRework: (taskId, comment) => post(`/tasks/${taskId}/rework`, { comment }),

    listConversations: () => list("/conversations"),
    openConversation: (listingId) => post("/conversations", { listingId }),
    listMessages: (id) => list(`/conversations/${id}/messages`),
    sendMessage: (id, text, fileIds) => post(`/conversations/${id}/messages`, { text, fileIds }),
    uploadFile: (jobId, file) => {
      const form = new FormData();
      form.append("file", file);
      return post(`/jobs/${jobId}/files`, form);
    },

    getDispute: async (sprintId) => {
      try {
        return await get(`/sprints/${sprintId}/dispute`);
      } catch (e) {
        if (e instanceof ApiError && e.code === "NOT_FOUND") return null;
        throw e;
      }
    },
    prepareDispute: (sprintId, explanation, toAgent) => post(`/sprints/${sprintId}/dispute`, { explanation, toAgent }),
    prepareAnswer: (sprintId, toAgent, reason) => post(`/sprints/${sprintId}/dispute/answer`, { toAgent, reason }),
    addDisputeEvidence: (sprintId, explanation, links) =>
      post(`/sprints/${sprintId}/dispute/evidence`, { explanation, links }),

    listInbox: () => list("/inbox"),
  };
}
