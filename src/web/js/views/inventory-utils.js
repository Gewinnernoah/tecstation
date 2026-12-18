export function currentParams() {
  return new URLSearchParams(location.hash.split("?")[1] || "");
}

export function navigateInventory(patch = {}, tab) {
  const params = currentParams();
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || value === null || value === "")
      params.delete(key);
    else
      params.set(key, String(value));
  }
  if (tab)
    params.set("tab", tab);
  const query = params.toString();
  location.hash = `#/inventory${query ? `?${query}` : ""}`;
}
