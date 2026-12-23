"use client";

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public retryAfter?: number,
  ) {
    super(message);
  }
}

export async function post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw new ApiError("Network error. Check your connection.", 0);
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string; retryAfter?: number };
  if (!res.ok) {
    const fallback =
      res.status === 504 || res.status === 408
        ? "The server took too long to answer. Try again."
        : res.status === 429
          ? "Too many requests. Wait a minute and try again."
          : res.status >= 500
            ? "The server had a problem. Try again in a moment."
            : `Request failed (${res.status})`;
    throw new ApiError(data.error ?? fallback, res.status, data.retryAfter);
  }
  return data as T;
}
