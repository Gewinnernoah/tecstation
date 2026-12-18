class ApiError extends Error {
  constructor(message, status, code, details) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// A page read blocks the view, so keep the worst case near 12 s: two 6 s attempts.
const DEFAULT_GET_TIMEOUT_MS = 6000;
const DEFAULT_MUTATION_TIMEOUT_MS = 20000;
const DEFAULT_UPLOAD_TIMEOUT_MS = 60000;
const DEFAULT_GET_RETRIES = 1;
const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

let activeReadSignal = null;
let lastConnectionKey = "";

function isAbortError(error) {
  return error?.name === "AbortError" || error?.code === "ABORTED" || error?.code === "ERR_CANCELED";
}

function abortedError() {
  return new ApiError("Anfrage abgebrochen.", 0, "ABORTED");
}

function timeoutError(timeoutMs) {
  const seconds = Math.max(1, Math.round(timeoutMs / 1000));
  return new ApiError(`Zeitüberschreitung nach ${seconds} s. Der Server antwortet nicht.`, 0, "TIMEOUT");
}

function reportConnection(state, detail = {}) {
  if (typeof window === "undefined")
    return;
  const key = `${state}:${detail.retrying ? "1" : "0"}:${detail.status || ""}:${detail.reason || ""}`;
  if (key === lastConnectionKey && !detail.force)
    return;
  lastConnectionKey = key;
  window.dispatchEvent(new CustomEvent("tec:connection", { detail: { state, ...detail } }));
}

function connectionFor(error) {
  if (error.code === "NETWORK" || error.code === "TIMEOUT") {
    return ["offline", { reason: error.code === "TIMEOUT" ? "timeout" : "network", message: error.message }];
  }
  if (error.status && (error.status >= 500 || RETRYABLE_STATUS.has(error.status)))
    return ["server-error", { status: error.status, message: error.message }];
  return null;
}

function canRetry(error) {
  return error.code === "NETWORK" || error.code === "TIMEOUT" || RETRYABLE_STATUS.has(error.status);
}

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted)
      return reject(abortedError());
    const finish = () => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    const onAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(abortedError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Scope all read requests started during a router view load to one AbortController. */
function setReadSignal(signal) {
  activeReadSignal = signal || null;
  return () => {
    if (activeReadSignal === signal) activeReadSignal = null;
  };
}

function latestRequest() {
  let controller = null;
  let sequence = 0;
  return {
    async run(task) {
      const current = ++sequence;
      controller?.abort();
      controller = new AbortController();
      try {
        const value = await task(controller.signal);
        return current === sequence ? value : undefined;
      } catch (error) {
        if (current !== sequence || isAbortError(error)) return undefined;
        throw error;
      }
    },
    cancel() {
      sequence += 1;
      controller?.abort();
      controller = null;
    }
  };
}
function qs(params = {}) {
  const search = new URLSearchParams;
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "")
      continue;
    search.set(key, Array.isArray(value) ? value.join(",") : String(value));
  }
  const out = search.toString();
  return out;
}

async function requestOnce(method, path, body, opts, callerSignal, timeoutMs) {
  const headers = {};
  let payload;
  if (body instanceof FormData) {
    payload = body;
  } else if (body !== undefined) {
    headers["content-type"] = "application/json";
    payload = JSON.stringify(body);
  }

  const controller = new AbortController();
  let timedOut = false;
  const onAbort = () => controller.abort();
  callerSignal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const report = (state, detail) => {
    if (opts.statusEvent !== false)
      reportConnection(state, detail);
  };

  try {
    if (callerSignal?.aborted)
      throw abortedError();
    let res;
    try {
      res = await fetch(path, {
        method,
        headers,
        body: payload,
        credentials: "same-origin",
        cache: "no-store",
        signal: controller.signal
      });
    } catch (error) {
      if (timedOut)
        throw timeoutError(timeoutMs);
      if (callerSignal?.aborted || isAbortError(error))
        throw abortedError();
      throw new ApiError("Der Server ist nicht erreichbar. Läuft TEC Station?", 0, "NETWORK");
    }
    if (timedOut)
      throw timeoutError(timeoutMs);
    if (callerSignal?.aborted)
      throw abortedError();

    const type = res.headers.get("content-type") || "";
    let data = null;
    try {
      data = type.includes("application/json") ? await res.json() : await res.text();
    } catch (error) {
      if (timedOut)
        throw timeoutError(timeoutMs);
      if (callerSignal?.aborted || isAbortError(error))
        throw abortedError();
      data = type.includes("application/json") ? null : "";
    }
    if (timedOut)
      throw timeoutError(timeoutMs);
    if (callerSignal?.aborted)
      throw abortedError();

    if (res.ok) {
      report("online");
      return data;
    }

    const error = new ApiError(
      data && data.error || typeof data === "string" && data || res.statusText || "Anfrage fehlgeschlagen",
      res.status,
      data && data.code,
      data && data.details
    );
    if (!RETRYABLE_STATUS.has(res.status) && res.status < 500)
      report("online");
    if (res.status === 401 && !opts.suppressAuthEvent && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("tec:unauthorized", { detail: { code: error.code } }));
    }
    throw error;
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener("abort", onAbort);
  }
}

async function request(method, path, body, opts = {}) {
  const isGet = method === "GET";
  const retries = isGet ? Math.max(0, Number(opts.retries ?? DEFAULT_GET_RETRIES) || 0) : 0;
  const timeoutMs = Number(opts.timeoutMs) > 0
    ? Number(opts.timeoutMs)
    : body instanceof FormData
      ? DEFAULT_UPLOAD_TIMEOUT_MS
      : isGet
        ? DEFAULT_GET_TIMEOUT_MS
        : DEFAULT_MUTATION_TIMEOUT_MS;
  const callerSignal = opts.signal || (isGet ? activeReadSignal : null);

  for (let attempt = 0; ; attempt++) {
    try {
      return await requestOnce(method, path, body, opts, callerSignal, timeoutMs);
    } catch (error) {
      const retrying = isGet && attempt < retries && canRetry(error) && !callerSignal?.aborted && error.code !== "ABORTED";
      if (error.code === "ABORTED" || callerSignal?.aborted)
        throw abortedError();
      const connection = connectionFor(error);
      if (connection) {
        const [state, detail] = connection;
        if (opts.statusEvent !== false)
          reportConnection(state, { ...detail, retrying });
      }
      if (!retrying)
        throw error;
      await wait(350 * 2 ** attempt + Math.floor(Math.random() * 120), callerSignal);
    }
  }
}

var api = {
  get: (path, params, opts) => request("GET", params ? `${path}?${qs(params)}` : path, undefined, opts),
  post: (path, body, opts) => request("POST", path, body ?? {}, opts),
  patch: (path, body, opts) => request("PATCH", path, body ?? {}, opts),
  put: (path, body, opts) => request("PUT", path, body ?? {}, opts),
  del: (path, body, opts) => request("DELETE", path, body ?? undefined, opts),
  upload: (path, formData, opts) => request("POST", path, formData, opts),
  request
};

export { ApiError, api, isAbortError, latestRequest, qs, request, setReadSignal };
