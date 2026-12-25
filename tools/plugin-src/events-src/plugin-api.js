let hostApi = null;

export function setHostApi(host) {
  hostApi = host;
}

function proxyPath(path) {
  const value = String(path || "");
  if (!/^\/api\/(events|event-templates)(?=$|\/|\?)/.test(value)) throw new Error("Unerlaubter API-Pfad für Veranstaltungen.");
  return "/proxy" + value.slice(4);
}

export const api = {
  get: (path, params, opts) => hostApi.api.get(proxyPath(path), params, opts),
  post: (path, body, opts) => hostApi.api.post(proxyPath(path), body, opts),
  patch: (path, body, opts) => hostApi.api.patch(proxyPath(path), body, opts),
  put: (path, body, opts) => hostApi.api.put(proxyPath(path), body, opts),
  del: (path, body, opts) => hostApi.api.del(proxyPath(path), body, opts),
  upload: (path, formData, opts) => hostApi.api.upload(proxyPath(path), formData, opts),
};
