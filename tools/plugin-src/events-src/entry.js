import { setHostApi } from "./plugin-api.js";
import { eventListView } from "./event-list.js";
import { eventDetailView } from "./event-detail.js";

export default function register(host) {
  setHostApi(host);
  host.registerNav({ label: "Veranstaltungen", icon: "star", path: "/plugins/events" });
  host.registerPage({ ...eventListView, path: "/plugins/events" });
  host.registerPage({ ...eventDetailView, path: "/plugins/events/:id" });
}
