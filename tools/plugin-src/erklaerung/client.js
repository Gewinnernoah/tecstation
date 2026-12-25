export default function register(host) {
  const docUrl = host.assetUrl("erklaerung.html");
  host.registerNav({ label: "Erklärung", icon: "book" });
  host.registerPage({
    path: "/plugins/erklaerung",
    title: "Erklärung",
    render() {
      return `<div class="page" id="erklaerung-page">
        <div class="page-head">
          <div class="page-head-main">
            <div class="page-title">Erklärung</div>
            <div class="page-sub">Alle Tools und Funktionen verständlich erklärt – als eigenständige HTML-Seite, die auch extern gehostet werden kann.</div>
          </div>
          <div class="page-actions">
            <a class="btn btn--soft btn--sm" href="${host.esc(docUrl)}" target="_blank" rel="noopener">In neuem Tab öffnen</a>
            <button class="btn btn--soft btn--sm" id="erklaerung-print" type="button">Drucken</button>
          </div>
        </div>
        <div class="card" style="overflow:hidden">
          <iframe id="erklaerung-frame" src="${host.esc(docUrl)}" title="Erklärung aller Tools und Funktionen von TEC Station" style="display:block;width:100%;height:calc(100vh - 240px);min-height:520px;border:0;background:#ffffff"></iframe>
        </div>
      </div>`;
    },
    mount(root) {
      const frame = root.querySelector("#erklaerung-frame");
      const printButton = root.querySelector("#erklaerung-print");
      if (!frame || !printButton) return undefined;
      const onPrint = () => {
        try {
          frame.contentWindow?.focus();
          frame.contentWindow?.print();
        } catch {
          host.toast("Drucken ist in diesem Browser nicht verfügbar. Bitte die Seite in einem neuen Tab öffnen.", "warn");
        }
      };
      printButton.addEventListener("click", onPrint);
      return () => printButton.removeEventListener("click", onPrint);
    },
  });
}
