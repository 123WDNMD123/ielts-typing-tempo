/* Typed wrapper around the JSON API.  All failures become ApiError so views can
   distinguish "please log in" from "network died" without sniffing strings. */

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message || "请求失败");
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

async function request(path, options) {
  const opts = options || {};
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), opts.timeout || 12000);
  const headers = { Accept: "application/json" };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  try {
    const response = await fetch(path, {
      method: opts.method || "GET",
      headers,
      credentials: "same-origin",
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: controller.signal,
      cache: "no-store",
    });
    const text = await response.text();
    let data = {};
    if (text) {
      try {
        data = JSON.parse(text);
      } catch (err) {
        data = { message: text.slice(0, 120) };
      }
    }
    if (!response.ok) {
      throw new ApiError(response.status, data.error || "http_" + response.status,
        data.message || "请求失败，请稍后再试");
    }
    return data;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err && err.name === "AbortError") {
      throw new ApiError(0, "timeout", "请求超时，请检查网络");
    }
    throw new ApiError(0, "network", "网络连接失败，请检查网络");
  } finally {
    clearTimeout(timeout);
  }
}

export const api = {
  get: (path) => request(path),
  post: (path, body) => request(path, { method: "POST", body: body || {} }),
  put: (path, body) => request(path, { method: "PUT", body: body || {} }),
  patch: (path, body) => request(path, { method: "PATCH", body: body || {} }),
  del: (path) => request(path, { method: "DELETE" }),
};

export function login(username, password) {
  return api.post("/api/auth/login", { username, password });
}
export function register(username, name, password) {
  return api.post("/api/auth/register", { username, name, password });
}
export function logout() {
  return api.post("/api/auth/logout", {});
}
export function fetchMe() {
  return api.get("/api/auth/me");
}
export function fetchContent() {
  return api.get("/api/content");
}
export function fetchRecords() {
  return api.get("/api/records?limit=60");
}
export function fetchSummary() {
  return api.get("/api/summary");
}
export function fetchFavorites(source, q) {
  const params = new URLSearchParams();
  if (source && source !== "all") params.set("source", source);
  if (q) params.set("q", q);
  return api.get("/api/favs?" + params.toString());
}
export function fetchDue(limit) {
  return api.get("/api/srs/due?limit=" + (limit || 20));
}
export function fetchKeyErrors() {
  return api.get("/api/keyerrors");
}
export function fetchPrefs() {
  return api.get("/api/prefs");
}
export function savePrefs(patch) {
  return api.put("/api/prefs", patch);
}
export function saveRecord(payload) {
  return api.post("/api/records", payload);
}
export function addFavorite(word, origin) {
  return api.post("/api/favs", { word, origin: origin || "manual" });
}
export function removeFavorite(word) {
  return api.del("/api/favs?word=" + encodeURIComponent(word));
}
export function reportMistakes(words) {
  return api.post("/api/favs/mistakes", { words });
}
export function resetSrs(word) {
  return api.post("/api/srs/reset", word ? { word } : {});
}
export function gradeSrs(word, grade) {
  return api.post("/api/srs/review", { word, grade });
}
export function mergeKeyErrors(keys) {
  return api.post("/api/keyerrors/merge", { keys });
}
export function fetchTeacherStudents() {
  return api.get("/api/teacher/students");
}
export function fetchTeacherRecords(userId) {
  return api.get("/api/teacher/records?user_id=" + encodeURIComponent(userId));
}
export function fetchAdminUsers() {
  return api.get("/api/admin/users");
}
export function createAdminUser(payload) {
  return api.post("/api/admin/users", payload);
}
export function updateAdminUser(userId, patch) {
  return api.patch("/api/admin/users/" + encodeURIComponent(userId), patch);
}
export function deleteAdminUser(userId) {
  return api.del("/api/admin/users/" + encodeURIComponent(userId));
}
export function updateProfile(name) {
  return api.post("/api/auth/profile", { name });
}
export function changePassword(oldPassword, newPassword) {
  return api.post("/api/auth/password", { old: oldPassword, new: newPassword });
}
export function clearRecords() {
  return api.del("/api/records");
}
export function clearFavorites() {
  return api.del("/api/favs");
}
export function clearKeyErrors() {
  return api.del("/api/keyerrors");
}
