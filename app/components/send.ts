/** Posts JSON or a form. A failure comes back as a sentence that can be shown. */
export async function send<T>(url: string, body: unknown): Promise<{ data: T; error?: undefined; field?: undefined } | { data?: undefined; error: string; field?: string }> {
  try {
    const form = body instanceof FormData;
    const res = await fetch(url, { method: "POST", body: form ? body : JSON.stringify(body), headers: form ? undefined : { "Content-Type": "application/json" } });
    const data = await res.json().catch(() => null);
    if (res.ok && data) return { data: data as T };
    return { field: data?.field, error: data?.error ?? (res.status === 413 ? "The files are too large. Keep them under 4 MB together." : "The server didn't answer as expected. Try again.") };
  } catch {
    return { error: "Couldn't reach the server. Check your connection and try again." };
  }
}

/** Sends a person's action on one file. Gives back an error to show next to the button, or nothing. */
export type Act = (url: "act" | "reply", body: unknown) => Promise<string>;
