const API = "http://127.0.0.1:8000";

export async function api(path, method = "GET", body) {
  const { secret } = await chrome.storage.local.get("secret");
  if (!secret) throw new Error("Add your secret in Settings first.");
  let res;
  try {
    res = await fetch(API + path, {
      method,
      headers: { "Content-Type": "application/json", "X-MailMind-Secret": secret },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(180000)
    });
  } catch (err) {
    throw new Error(err.name === "TimeoutError" ? "The model took too long. Try again." : "Start the backend (python main.py).");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.error?.message || `Bad response (HTTP ${res.status}).`);
  return data;
}
