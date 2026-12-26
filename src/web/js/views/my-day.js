import { page } from "../router.js";

// Mein Tag is merged into the Übersicht page (compact "Heute" summary).
page("/my-day", {
  title: "Übersicht",
  redirect: () => "/dashboard",
});
