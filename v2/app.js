/* TEC Station V2 – Anwendungslogik: Router, Ansichten, Dialoge, Interaktionen */
(function () {
  'use strict';

  var D = window.TEC_DATA;
  var ico = window.ico;

  /* ------------------------------------------------------------ Helfer */
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function findDevice(id) { return D.devices.filter(function (d) { return d.id === id; })[0]; }
  function findTicket(id) { return D.tickets.filter(function (t) { return t.id === id; })[0]; }
  function findJob(id) { return D.jobs.filter(function (j) { return j.id === id; })[0]; }
  function findTask(id) { return D.tasks.filter(function (t) { return t.id === id; })[0]; }
  function printerName(id) { var p = D.printers.filter(function (x) { return x.id === id; })[0]; return p ? p.name : 'nicht zugewiesen'; }

  var MONTHS = ['Jan.', 'Feb.', 'März', 'Apr.', 'Mai', 'Juni', 'Juli', 'Aug.', 'Sep.', 'Okt.', 'Nov.', 'Dez.'];
  function parseIso(iso) { var p = iso.split('-'); return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2])); }
  function toIso(date) { return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0'); }
  function addDays(iso, days) { var d = parseIso(iso); d.setDate(d.getDate() + days); return toIso(d); }
  function diffDays(iso) { return Math.round((parseIso(iso) - parseIso(D.today)) / 86400000); }
  function fmtIso(iso, short) {
    var d = parseIso(iso);
    return d.getDate() + '. ' + MONTHS[d.getMonth()] + (short ? '' : ' ' + d.getFullYear());
  }
  function anWen(name) { return String(name || '').replace(/^Herr\s/, 'Herrn '); }
  function initials(name) {
    return String(name || '').replace(/^(Frau|Herr)\s+/, '').split(/\s+/).map(function (p) { return p.charAt(0); }).join('').slice(0, 2).toUpperCase() || '?';
  }

  function badge(text, tone, plain) {
    return '<span class="badge badge--' + tone + (plain ? ' badge--plain' : '') + '">' + esc(text) + '</span>';
  }
  function emptyBlock(title, text) {
    return '<div class="empty"><b>' + esc(title) + '</b>' + esc(text) + '</div>';
  }
  function deviceStatus(d) {
    var map = { available: ['Verfügbar', 'ok'], borrowed: ['Ausgeliehen', 'neutral'], maintenance: ['Wartung', 'warn'], defective: ['Defekt', 'crit'] };
    var v = map[d.status] || [d.status, 'neutral'];
    return { label: v[0], tone: v[1] };
  }
  function prioTone(p) { return p === 'Dringend' ? 'crit' : p === 'Hoch' ? 'warn' : 'neutral'; }
  function ticketStatusTone(s) { return s === 'Gelöst' ? 'ok' : s === 'In Bearbeitung' ? 'warn' : 'neutral'; }
  function scoreInfo(score) {
    if (score >= 75) return { label: 'Gut', tone: 'ok', bar: '' };
    if (score >= 60) return { label: 'Beobachten', tone: 'warn', bar: 'bar--warn' };
    return { label: 'Kritisch', tone: 'crit', bar: 'bar--crit' };
  }
  function dueTasks() { return D.tasks.filter(function (t) { return diffDays(t.due) <= 0; }).sort(function (a, b) { return a.due < b.due ? -1 : 1; }); }
  function upcomingTasks() { return D.tasks.filter(function (t) { return diffDays(t.due) > 0; }).sort(function (a, b) { return a.due < b.due ? -1 : 1; }); }
  function openTickets() { return D.tickets.filter(function (t) { return t.status !== 'Gelöst'; }); }
  function urgentTickets() { return openTickets().filter(function (t) { return t.priority === 'Dringend'; }); }

  /* ------------------------------------------------------------ Zustand & Routen */
  var ROUTES = [
    { group: 'Arbeitsbereich', items: [{ id: 'uebersicht', label: 'Übersicht', icon: 'overview' }] },
    { group: 'Ausstattung', items: [
      { id: 'inventar', label: 'Inventar', icon: 'box' },
      { id: 'ausleihe', label: 'Ausleihe', icon: 'swap', badge: 'requests' },
      { id: 'druck', label: '3D-Druck', icon: 'printer' },
      { id: 'wartung', label: 'Prüfung & Wartung', icon: 'wrench', badge: 'due' }
    ] },
    { group: 'Support & Gebäude', items: [
      { id: 'tickets', label: 'Tickets', icon: 'ticket', badge: 'urgent' },
      { id: 'netzwerk', label: 'Netzwerk & Räume', icon: 'wifi' }
    ] }
  ];
  var PAGE_META = { uebersicht: 'Übersicht', inventar: 'Inventar', ausleihe: 'Ausleihe', druck: '3D-Druck', wartung: 'Prüfung & Wartung', tickets: 'Tickets', netzwerk: 'Netzwerk & Räume' };

  function defaultUi() {
    return { invFilter: 'all', invQuery: '', ticketFilter: 'open', ticketQuery: '', loanTab: 'today', floor: 'EG',
      drawer: null, drawerReturn: null, modal: null, modalReturn: null, palette: null, notifOpen: false, navOpen: false, replyDraft: '' };
  }
  var state = { route: 'uebersicht', ui: defaultUi(), pending: null };
  var ACTIVE_BASE = D.stats.activeLoans - D.loans.active.length;

  function routeFromHash() {
    var r = (location.hash || '').replace(/^#\/?/, '').split('?')[0].toLowerCase();
    return PAGE_META[r] ? r : 'uebersicht';
  }
  function go(route, after, focus) {
    if (state.route === route) {
      state.ui = defaultUi();
      if (after) after();
      render(focus || null);
    } else {
      state.pending = { after: after || null, focus: focus || 'view' };
      location.hash = '#/' + route;
    }
  }
  function navBadge(item) {
    if (item.badge === 'requests' && D.loans.requests.length) return { count: D.loans.requests.length, cls: 'nav__badge--warn', label: 'offene Anfragen' };
    if (item.badge === 'due' && dueTasks().length) return { count: dueTasks().length, cls: 'nav__badge--crit', label: 'fällige Aufgaben' };
    if (item.badge === 'urgent' && urgentTickets().length) return { count: urgentTickets().length, cls: 'nav__badge--crit', label: 'dringende Tickets' };
    return null;
  }

  /* ------------------------------------------------------------ Rahmen */
  function brandMark() {
    return '<svg width="24" height="24" viewBox="0 0 32 32" aria-hidden="true" focusable="false"><rect width="32" height="32" rx="9" fill="#F6F2E9"/><path d="M8 9.5h16v4h-5.75V25h-4.5V13.5H8z" fill="#1F5C43"/><circle cx="23" cy="23" r="2.2" fill="#1D2420"/></svg>';
  }
  function sidebarHtml() {
    var groups = ROUTES.map(function (g) {
      var items = g.items.map(function (it) {
        var b = navBadge(it), active = state.route === it.id;
        return '<li><a class="nav__link' + (active ? ' is-active' : '') + '" href="#/' + it.id + '"' + (active ? ' aria-current="page"' : '') + (b ? ' aria-label="' + esc(it.label + ', ' + b.count + ' ' + b.label) + '"' : '') + '>' +
          ico(it.icon, 18) + '<span>' + esc(it.label) + '</span>' + (b ? '<span class="nav__badge ' + b.cls + '" aria-hidden="true">' + b.count + '</span>' : '') + '</a></li>';
      }).join('');
      return '<div role="group" aria-label="' + esc(g.group) + '"><p class="nav__label">' + esc(g.group) + '</p><ul class="nav__list">' + items + '</ul></div>';
    }).join('');
    return '<aside class="sidebar' + (state.ui.navOpen ? ' is-open' : '') + '" id="sidebar" aria-label="Seitennavigation">' +
      '<a class="brand" href="#/uebersicht">' + '<span class="brand__mark">' + brandMark() + '</span>' + '<span class="brand__text"><b>TEC Station</b><small>Schulzentrum Lintorf</small></span></a>' +
      '<button class="sidebar__close" type="button" data-action="nav-close" aria-label="Navigation schließen"' + (state.ui.navOpen ? ' data-autofocus' : '') + '>' + ico('x', 18) + '</button>' +
      '<nav class="nav" aria-label="Hauptnavigation">' + groups + '</nav>' +
      '<div class="sidebar__foot"><b>Schulzentrum Lintorf</b><span>' + esc(D.day.lesson + ' · ' + D.day.time) + '</span><p class="sidebar__note"><i></i>Vorschau mit Beispieldaten</p></div>' +
    '</aside>';
  }
  function topbarHtml() {
    var nd = D.notifications.length;
    return '<header class="topbar">' +
      '<button class="icon-btn topbar__menu" type="button" data-action="nav-open" data-focus="nav-open-btn" aria-label="Navigation öffnen" aria-controls="sidebar" aria-expanded="' + (state.ui.navOpen ? 'true' : 'false') + '">' + ico('menu', 20) + '</button>' +
      '<button class="search-trigger" type="button" data-action="palette-open" data-focus="search-trigger" aria-label="Geräte, Tickets, Räume oder Seiten suchen">' + ico('search', 16) + '<span>Geräte, Tickets, Räume suchen …</span><kbd>Strg K</kbd></button>' +
      '<div class="topbar__right">' +
        '<span class="period">' + ico('clock', 15) + esc(D.day.lesson + ' · ' + D.day.time) + '</span>' +
        '<span class="conn" title="Lokal im Schulnetz verbunden"><i></i><span>Lokal verbunden</span></span>' +
        '<button class="icon-btn" type="button" data-action="notif-toggle" data-focus="notif-btn" aria-label="Benachrichtigungen, ' + nd + ' neu" aria-expanded="' + (state.ui.notifOpen ? 'true' : 'false') + '">' + ico('bell', 19) + '<span class="notif__dot" aria-hidden="true"></span></button>' +
        '<div class="user"><span class="avatar" aria-hidden="true">' + esc(D.user.initials) + '</span><span class="user__text"><b>' + esc(D.user.name) + '</b><small>' + esc(D.user.role) + '</small></span></div>' +
      '</div></header>';
  }
  function render(focusTarget) {
    var active = document.activeElement;
    var activeKey = active && active.getAttribute ? active.getAttribute('data-focus') : null;
    document.title = 'TEC Station – ' + PAGE_META[state.route];
    var html = '<div class="app">' + sidebarHtml() + (state.ui.navOpen ? '<button class="nav-scrim" type="button" data-action="nav-close" aria-label="Navigation schließen" tabindex="-1"></button>' : '') +
      '<div class="main">' + topbarHtml() + '<main class="content" id="view" tabindex="-1">' + viewHtml() + '</main></div></div>' + overlaysHtml();
    $('#app').innerHTML = html;
    var el = null;
    if (focusTarget === 'overlay') el = $('#app [data-autofocus]');
    else if (focusTarget === 'view') el = $('#view');
    else if (typeof focusTarget === 'string') el = $('[data-focus="' + focusTarget + '"]') || $('#view');
    else if (activeKey) el = $('[data-focus="' + activeKey + '"]');
    if (el) el.focus({ preventScroll: true });
  }
  function viewHtml() {
    switch (state.route) {
      case 'inventar': return viewInventar();
      case 'ausleihe': return viewAusleihe();
      case 'druck': return viewDruck();
      case 'wartung': return viewWartung();
      case 'tickets': return viewTickets();
      case 'netzwerk': return viewNetzwerk();
      default: return viewUebersicht();
    }
  }
  function pageHead(eyebrow, title, sub, actions) {
    return '<header class="page-head"><div><p class="eyebrow">' + esc(eyebrow) + '</p><h1>' + esc(title) + '</h1><p class="page-head__sub">' + sub + '</p></div>' +
      (actions ? '<div class="page-head__actions">' + actions + '</div>' : '') + '</header>';
  }

  /* ------------------------------------------------------------ gemeinsame Bausteine */
  function pickupRow(loan) {
    var now = loan.slot.indexOf('jetzt') > -1;
    return '<div class="lrow"><div class="lrow__main"><div class="lrow__title">' + esc(loan.teacher) + ' <span>· ' + esc(loan.items) + '</span></div><div class="lrow__sub">' + esc(loan.room) + ' · ' + esc(loan.code) + '</div></div>' +
      '<div class="lrow__side"><span class="slot' + (now ? ' slot--now' : '') + '">' + esc(loan.slot) + '</span><button class="btn btn--primary btn--sm" type="button" data-action="loan-issue" data-id="' + esc(loan.id) + '">' + ico('check', 14) + 'Ausgeben</button></div></div>';
  }
  function returnRow(loan) {
    return '<div class="lrow"><div class="lrow__main"><div class="lrow__title">' + esc(loan.teacher) + ' <span>· ' + esc(loan.items) + '</span></div><div class="lrow__sub">' + esc(loan.room) + ' · ' + esc(loan.code) + '</div></div>' +
      '<div class="lrow__side"><span class="slot">' + esc(loan.slot) + '</span><button class="btn btn--secondary btn--sm" type="button" data-action="loan-return" data-id="' + esc(loan.id) + '" data-from="returns">' + ico('swap', 14) + 'Zurücknehmen</button></div></div>';
  }
  function overdueRow(loan) {
    var side = loan.reminded
      ? badge('Erinnert', 'neutral', true)
      : '<button class="btn btn--secondary btn--sm" type="button" data-action="loan-remind" data-id="' + esc(loan.id) + '" data-focus="remind-' + esc(loan.id) + '">' + ico('bell', 14) + 'Erinnern</button>';
    return '<div class="lrow"><div class="lrow__main"><div class="lrow__title">' + esc(loan.teacher) + ' <span>· ' + esc(loan.items) + '</span></div>' +
      '<div class="lrow__sub">' + esc(loan.room) + ' · ' + esc(loan.code) + ' · fällig ' + esc(loan.due) + ' · <span class="late">' + esc(loan.late) + '</span></div></div>' +
      '<div class="lrow__side">' + side + '</div></div>';
  }
  function activeRow(loan) {
    return '<div class="lrow"><div class="lrow__main"><div class="lrow__title">' + esc(loan.teacher) + ' <span>· ' + esc(loan.items) + '</span></div><div class="lrow__sub">' + esc(loan.room) + ' · ' + esc(loan.code) + ' · fällig ' + esc(loan.due) + '</div></div>' +
      '<div class="lrow__side">' + badge('Läuft', 'neutral', true) + '<button class="btn btn--secondary btn--sm" type="button" data-action="loan-return" data-id="' + esc(loan.id) + '" data-from="active">' + ico('swap', 14) + 'Zurücknehmen</button></div></div>';
  }

  /* ------------------------------------------------------------ Übersicht */
  function viewUebersicht() {
    var L = D.loans;
    var openT = openTickets().length, urgT = urgentTickets().length, progT = D.tickets.filter(function (t) { return t.status === 'In Bearbeitung'; }).length;
    var due = dueTasks();
    var printing = D.jobs.filter(function (j) { return j.status === 'printing'; });
    var waiting = D.jobs.filter(function (j) { return j.status === 'pending' || j.status === 'waiting'; });
    var ready = D.jobs.filter(function (j) { return j.status === 'ready'; });
    var crit = D.network.rooms.filter(function (r) { return r.score < 60; }).sort(function (a, b) { return a.score - b.score; });
    var lowFil = D.filaments.filter(function (f) { return f.grams < f.min; })[0];

    var head = pageHead(D.day.date, 'Guten Morgen, ' + D.user.name,
      esc(D.day.lesson + ' · ' + D.day.time) + ' · ' + esc(D.day.nextBreak),
      '<a class="btn btn--secondary" href="#/inventar">' + ico('box', 16) + 'Zum Inventar</a><a class="btn btn--primary" href="#/ausleihe">' + ico('scan', 16) + 'Zur Ausleihtheke</a>');

    var metrics = '<section class="metrics" aria-label="Kennzahlen">' +
      '<div class="metric"><span class="metric__label">' + ico('swap', 14) + 'Aktive Ausleihen</span><span class="metric__value">' + (ACTIVE_BASE + L.active.length) + '</span><span class="metric__foot"><span class="tone-crit">' + L.overdue.length + ' überfällig</span> · ' + L.pickups.length + ' Abholungen offen</span></div>' +
      '<div class="metric"><span class="metric__label">' + ico('calendar', 14) + 'Offene Anfragen</span><span class="metric__value">' + L.requests.length + '</span><span class="metric__foot">' + (L.requests.length ? 'warten auf Freigabe' : 'Warteschlange ist leer') + '</span></div>' +
      '<div class="metric"><span class="metric__label">' + ico('ticket', 14) + 'Offene Tickets</span><span class="metric__value">' + openT + '</span><span class="metric__foot"><span class="' + (urgT ? 'tone-crit' : 'muted') + '">' + urgT + ' dringend</span> · ' + progT + ' in Bearbeitung</span></div>' +
      '<div class="metric"><span class="metric__label">' + ico('box', 14) + 'Geräte im Bestand</span><span class="metric__value">' + D.stats.devices + '</span><span class="metric__foot">in ' + D.stats.rooms + ' Räumen · Inventur 8. Dez.</span></div>' +
    '</section>';

    var todayPanel = '<section class="panel" aria-label="Heute an der Ausleihe"><div class="panel__head"><h2 class="panel__title">' + ico('swap', 17) + 'Heute an der Ausleihe</h2>' +
      '<a class="panel__link" href="#/ausleihe">Zur Ausleihe' + ico('chevronRight', 14) + '</a></div><div class="panel__body panel__body--flush">' +
      '<div class="group-title">' + ico('scan', 13) + 'Abholbereit<span class="group-title__n">' + L.pickups.length + '</span></div>' +
      (L.pickups.length ? L.pickups.slice(0, 3).map(pickupRow).join('') : emptyBlock('Keine Abholungen offen', 'Genehmigte Anfragen erscheinen hier.')) +
      '<div class="group-title">' + ico('clock', 13) + 'Rückgaben heute<span class="group-title__n">' + L.returns.length + '</span></div>' +
      (L.returns.length ? L.returns.slice(0, 3).map(returnRow).join('') : emptyBlock('Keine Rückgaben offen', 'Heute fällige Ausleihen erscheinen hier.')) +
    '</div></section>';

    var overduePanel = '<section class="panel" aria-label="Überfällige Ausleihen"><div class="panel__head"><h2 class="panel__title">' + ico('alert', 17) + 'Überfällige Ausleihen</h2>' +
      (L.overdue.length ? badge(String(L.overdue.length), 'crit', true) : '') + '<a class="panel__link" href="#/ausleihe" data-action="goto-loans" data-tab="overdue">Arbeitsliste' + ico('chevronRight', 14) + '</a></div><div class="panel__body panel__body--flush">' +
      (L.overdue.length ? L.overdue.map(overdueRow).join('') : emptyBlock('Alles zurück', 'Keine Ausleihe ist überfällig.')) +
    '</div></section>';

    var printPanel = '<section class="panel" aria-label="3D-Druck"><div class="panel__head"><h2 class="panel__title">' + ico('layers', 17) + '3D-Druck</h2>' +
      '<a class="panel__link" href="#/druck">Alle Aufträge' + ico('chevronRight', 14) + '</a></div><div class="panel__body panel__body--flush">' +
      (printing.length || waiting.length || ready.length
        ? printing.map(function (j) {
            return '<div class="mini-job"><div class="mini-job__main"><b>' + esc(j.title) + '</b><span>' + esc(j.teacher) + ' · ' + esc(printerName(j.printerId)) + ' · ' + esc(j.code) + '</span><div class="progress"><span class="progress__bar" style="width:' + Math.max(2, j.progress) + '%"></span></div></div><span class="mini-job__pct">' + j.progress + ' %</span></div>';
          }).join('') +
          '<div class="lrow"><div class="lrow__main"><div class="lrow__title">Warteschlange <span>· ' + waiting.length + ' ' + (waiting.length === 1 ? 'Auftrag' : 'Aufträge') + '</span></div>' +
          '<div class="lrow__sub">' + ready.length + ' abholbereit' + (lowFil ? ' · ' + esc(lowFil.name) + ' knapp (' + lowFil.grams + ' g)' : '') + '</div></div></div>'
        : emptyBlock('Die Warteschlange ist leer', 'Neue Modelle erscheinen hier nach der Freigabe.')) +
    '</div></section>';

    var nowPanel = '<section class="panel" aria-label="Jetzt"><div class="panel__head"><h2 class="panel__title">' + ico('activity', 17) + 'Jetzt</h2></div><div class="panel__body">' +
      '<div class="kv"><span class="kv__k">Stunde</span><span class="kv__v">' + esc(D.day.lesson) + ' <small>' + esc(D.day.time) + '</small></span></div>' +
      '<div class="kv"><span class="kv__k">Nächste Pause</span><span class="kv__v"><small>' + esc(D.day.nextBreak) + '</small></span></div>' +
      '<div class="kv"><span class="kv__k">Übergabe</span><span class="kv__v">nur in der Pause</span></div>' +
      '<div class="kv"><span class="kv__k">Netzwerk</span><span class="kv__v"><span class="score-inline"><span class="traffic traffic--ok"></span>' + D.network.score + ' / 100</span></span></div>' +
      '<div class="kv"><span class="kv__k">Server</span><span class="kv__v"><span class="tone-ok">Online</span> <small>· ' + esc(D.stats.serverUptime) + '</small></span></div>' +
    '</div></section>';

    var maintPanel = '<section class="panel" aria-label="Prüfung und Wartung"><div class="panel__head"><h2 class="panel__title">' + ico('wrench', 17) + 'Prüfung &amp; Wartung</h2>' +
      (due.length ? badge(String(due.length), 'crit', true) : '') + '<a class="panel__link" href="#/wartung">Alle Aufgaben' + ico('chevronRight', 14) + '</a></div><div class="panel__body panel__body--flush">' +
      (due.length ? due.slice(0, 3).map(function (t) {
        var dd = diffDays(t.due);
        var dueBadge = dd < 0 ? badge('Überfällig', 'crit') : badge('Heute fällig', 'warn');
        var dueSub = t.area + ' · ' + t.assignee + (dd < 0 ? ' · seit ' + fmtIso(t.due, true) : '');
        return '<button class="lrow lrow--btn" type="button" data-action="maint-done" data-id="' + esc(t.id) + '" data-focus="brief-' + esc(t.id) + '">' +
          '<span class="lrow__icon">' + ico('wrench', 16) + '</span><span class="lrow__main"><span class="lrow__title">' + esc(t.title) + '</span><span class="lrow__sub">' + esc(dueSub) + '</span></span>' +
          '<span class="lrow__side">' + dueBadge + '</span></button>';
      }).join('') : emptyBlock('Keine fälligen Wartungen', 'Überfällige und heute fällige Aufgaben erscheinen hier.')) +
    '</div></section>';

    var netPanel = '<section class="panel" aria-label="Netzwerk"><div class="panel__head"><h2 class="panel__title">' + ico('wifi', 17) + 'Netzwerk</h2>' +
      '<a class="panel__link" href="#/netzwerk">Räume ansehen' + ico('chevronRight', 14) + '</a></div><div class="panel__body">' +
      '<div class="kv"><span class="kv__k">Gesamtbewertung</span><span class="kv__v"><span class="score-inline"><span class="traffic traffic--ok"></span>' + D.network.score + ' / 100</span> <small>· Ziel ' + D.network.target + '</small></span></div>' +
      '<div class="kv"><span class="kv__k">Räume unter 60</span><span class="kv__v">' + crit.length + ' <small>von ' + D.network.rooms.length + ' gemessenen</small></span></div>' +
      '<div class="kv"><span class="kv__k">Letzte Messung</span><span class="kv__v">' + esc(D.network.updated) + ' <small>· alle ' + esc(D.network.interval) + '</small></span></div>' +
    '</div></section>';

    return '<div class="page">' + head + metrics +
      '<div class="dash-grid"><div class="stack">' + todayPanel + overduePanel + printPanel + '</div><div class="stack">' + nowPanel + maintPanel + netPanel + '</div></div></div>';
  }

  /* ------------------------------------------------------------ Inventar */
  function filteredDevices() {
    var f = state.ui.invFilter, q = state.ui.invQuery.trim().toLowerCase();
    return D.devices.filter(function (d) {
      if (f !== 'all' && d.status !== f) return false;
      if (!q) return true;
      return (d.name + ' ' + d.inv + ' ' + d.room + ' ' + d.category + ' ' + d.place + ' ' + (d.note || '')).toLowerCase().indexOf(q) > -1;
    });
  }
  function invCounts() {
    var c = { all: D.devices.length, available: 0, borrowed: 0, maintenance: 0, defective: 0 };
    D.devices.forEach(function (d) { c[d.status]++; });
    return c;
  }
  function invChipsHtml() {
    var c = invCounts();
    var items = [['all', 'Alle'], ['available', 'Verfügbar'], ['borrowed', 'Ausgeliehen'], ['maintenance', 'Wartung'], ['defective', 'Defekt']];
    return items.map(function (it) {
      var on = state.ui.invFilter === it[0];
      return '<button class="chip' + (on ? ' is-active' : '') + '" type="button" data-action="inv-filter" data-value="' + it[0] + '" data-focus="inv-chip-' + it[0] + '" aria-pressed="' + on + '">' + it[1] + '<span class="chip__n">' + c[it[0]] + '</span></button>';
    }).join('');
  }
  function invCountLabel() {
    var n = filteredDevices().length;
    return n === D.devices.length ? 'Alle ' + n + ' Geräte im Auszug' : n + ' von ' + D.devices.length + ' Geräten im Auszug';
  }
  function invRowsHtml() {
    var list = filteredDevices();
    if (!list.length) return '<div class="empty">' + ico('search', 20) + '<b>Kein Gerät gefunden</b>Suchbegriff oder Filter anpassen.</div>';
    return list.map(function (d) {
      var st = deviceStatus(d);
      return '<button class="trow" type="button" data-action="device-open" data-id="' + esc(d.id) + '" data-focus="device-' + esc(d.id) + '">' +
        '<span class="cell cell--name"><b>' + esc(d.name) + '</b><small>' + esc(d.inv) + '</small></span>' +
        '<span class="cell cell--cat">' + esc(d.category) + '</span>' +
        '<span class="cell cell--loc"><span>' + esc(d.room + ' · ' + d.place) + '</span></span>' +
        '<span class="cell cell--status">' + badge(st.label, st.tone) + '</span>' +
        '<span class="cell cell--note">' + esc(d.note) + '</span>' +
        '<span class="cell cell--chev">' + ico('chevronRight', 16) + '</span></button>';
    }).join('');
  }
  function refreshInvList() {
    var list = $('#inv-list'); if (list) list.innerHTML = invRowsHtml();
    var count = $('#inv-count'); if (count) count.textContent = invCountLabel();
  }
  function viewInventar() {
    var actions = '<button class="btn btn--secondary" type="button" data-action="toast" data-text="Etikettenauftrag an Drucker „Sekretariat“ gesendet · 14 Geräte" data-focus="btn-labels">' + ico('printer', 16) + 'Etiketten drucken</button>' +
      '<button class="btn btn--primary" type="button" data-action="inv-start" data-focus="btn-inv-start">' + ico('scan', 16) + 'Inventur starten</button>';
    return '<div class="page">' +
      pageHead('Ausstattung', 'Inventar', 'Auszug aus dem Bestand: ' + esc(D.stats.devices + ' Geräte in ' + D.stats.rooms + ' Räumen') + ' · letzte Inventur am 8. Dezember', actions) +
      '<div class="toolbar"><label class="search-field">' + ico('search', 16) + '<span class="sr-only">Geräte durchsuchen</span><input class="input" type="search" id="inv-search" data-input="inv-search" placeholder="Gerät, Inventarnummer oder Raum suchen" value="' + esc(state.ui.invQuery) + '" autocomplete="off"></label>' +
        '<div class="chips" role="group" aria-label="Nach Status filtern">' + invChipsHtml() + '</div></div>' +
      '<section class="panel" aria-label="Geräteliste"><div class="panel__head"><h2 class="panel__title">' + ico('box', 17) + 'Geräte</h2><span class="panel__sub panel__sub--right" id="inv-count" aria-live="polite">' + invCountLabel() + '</span></div>' +
        '<div class="table table--devices"><div class="thead"><span class="cell cell--name">Gerät</span><span class="cell cell--cat">Kategorie</span><span class="cell cell--loc">Standort</span><span class="cell cell--status">Status</span><span class="cell cell--note">Hinweis</span><span class="cell cell--chev"></span></div>' +
        '<div class="tbody" id="inv-list">' + invRowsHtml() + '</div></div></section></div>';
  }

  /* ------------------------------------------------------------ Ausleihe */
  function viewAusleihe() {
    var L = D.loans;
    var activeTotal = ACTIVE_BASE + L.active.length;
    var tab = state.ui.loanTab;
    var tabs = [['today', 'Heute', L.pickups.length + L.returns.length], ['requests', 'Anfragen', L.requests.length], ['active', 'Laufend', L.active.length], ['overdue', 'Überfällig', L.overdue.length]];
    var tabsHtml = '<div class="tabs" role="tablist" aria-label="Ausleihvorgänge">' + tabs.map(function (t) {
      var on = tab === t[0];
      return '<button class="tab' + (on ? ' is-active' : '') + '" type="button" role="tab" aria-selected="' + on + '" data-action="loan-tab" data-value="' + t[0] + '" data-focus="loan-tab-' + t[0] + '">' + t[1] + '<span class="tab__n">' + t[2] + '</span></button>';
    }).join('') + '</div>';

    var body = '';
    if (tab === 'today') {
      body = '<div class="grid-2">' +
        '<section class="panel" aria-label="Abholbereit"><div class="panel__head"><h2 class="panel__title">' + ico('scan', 17) + 'Abholbereit</h2>' + (L.pickups.length ? badge(String(L.pickups.length), 'neutral', true) : '') + '</div><div class="panel__body panel__body--flush">' +
          (L.pickups.length ? L.pickups.map(pickupRow).join('') : emptyBlock('Keine Abholungen offen', 'Genehmigte Anfragen erscheinen hier.')) + '</div></section>' +
        '<section class="panel" aria-label="Rückgaben heute"><div class="panel__head"><h2 class="panel__title">' + ico('swap', 17) + 'Rückgaben heute</h2>' + (L.returns.length ? badge(String(L.returns.length), 'neutral', true) : '') + '</div><div class="panel__body panel__body--flush">' +
          (L.returns.length ? L.returns.map(returnRow).join('') : emptyBlock('Keine Rückgaben offen', 'Heute fällige Ausleihen erscheinen hier.')) + '</div></section>' +
      '</div>';
    } else if (tab === 'requests') {
      body = '<section class="panel" aria-label="Offene Anfragen"><div class="panel__head"><h2 class="panel__title">' + ico('calendar', 17) + 'Offene Anfragen</h2><span class="panel__sub">Freigabe oder Ablehnung durch das Ausleihteam</span></div><div class="panel__body panel__body--flush">' +
        (L.requests.length ? L.requests.map(function (q) {
          return '<div class="lrow"><span class="avatar avatar--plain avatar--sm" aria-hidden="true">' + esc(initials(q.teacher)) + '</span><div class="lrow__main"><div class="lrow__title">' + esc(q.teacher) + ' <span>· ' + esc(q.items) + '</span></div>' +
            '<div class="lrow__sub">' + esc(q.room) + ' · ' + esc(q.slot) + ' · ' + esc(q.code) + ' · angefragt ' + esc(q.ago) + '</div></div>' +
            '<div class="lrow__side"><button class="btn btn--ghost btn--sm" type="button" data-action="loan-reject" data-id="' + esc(q.id) + '">Ablehnen</button><button class="btn btn--primary btn--sm" type="button" data-action="loan-approve" data-id="' + esc(q.id) + '">' + ico('check', 14) + 'Freigeben</button></div></div>';
        }).join('') : emptyBlock('Keine offenen Anfragen', 'Neue Anfragen von Lehrkräften erscheinen hier.')) + '</div></section>';
    } else if (tab === 'active') {
      body = '<section class="panel" aria-label="Laufende Ausleihen"><div class="panel__head"><h2 class="panel__title">' + ico('swap', 17) + 'Laufende Ausleihen</h2><span class="panel__sub">Auszug: ' + activeTotal + ' laufende Ausleihen schulweit</span></div><div class="panel__body panel__body--flush">' +
        (L.active.length ? L.active.map(activeRow).join('') : emptyBlock('Keine laufenden Ausleihen', 'Ausgegebene Geräte erscheinen hier bis zur Rückgabe.')) + '</div></section>';
    } else {
      body = '<section class="panel" aria-label="Überfällige Ausleihen"><div class="panel__head"><h2 class="panel__title">' + ico('alert', 17) + 'Überfällige Ausleihen</h2><span class="panel__sub">Erinnerung sendet eine Meldung an die Lehrkraft</span></div><div class="panel__body panel__body--flush">' +
        (L.overdue.length ? L.overdue.map(overdueRow).join('') : emptyBlock('Alles zurück', 'Keine Ausleihe ist überfällig.')) + '</div></section>';
    }

    return '<div class="page">' +
      pageHead('Ausstattung', 'Ausleihe', 'Ausleihtheke · ' + esc(D.day.nextBreak) + ' · ' + esc(L.pickups.length + ' Abholungen, ' + L.returns.length + ' Rückgaben und ' + L.requests.length + ' Anfragen heute'),
        '<button class="btn btn--primary" type="button" data-action="loan-start" data-focus="btn-loan-start">' + ico('scan', 16) + 'Ausgabe starten</button>') +
      '<div class="note">' + ico('info', 16) + '<div class="note__body"><b>Übergaben nur in der Pause.</b> Ausnahmen mit Begründung werden im Protokoll vermerkt.</div></div>' +
      tabsHtml + body + '</div>';
  }

  /* ------------------------------------------------------------ Tickets */
  function ticketCounts() {
    var c = { open: 0, urgent: 0, progress: 0, waiting: 0, solved: 0 };
    D.tickets.forEach(function (t) {
      if (t.status === 'Gelöst') { c.solved++; return; }
      c.open++;
      if (t.priority === 'Dringend') c.urgent++;
      if (t.status === 'In Bearbeitung') c.progress++;
      if (t.status === 'Wartet auf Antwort') c.waiting++;
    });
    return c;
  }
  function ticketFiltered() {
    var f = state.ui.ticketFilter, q = state.ui.ticketQuery.trim().toLowerCase();
    return D.tickets.filter(function (t) {
      if (f === 'open' && t.status === 'Gelöst') return false;
      if (f === 'urgent' && !(t.priority === 'Dringend' && t.status !== 'Gelöst')) return false;
      if (f === 'progress' && t.status !== 'In Bearbeitung') return false;
      if (f === 'waiting' && t.status !== 'Wartet auf Antwort') return false;
      if (f === 'solved' && t.status !== 'Gelöst') return false;
      if (!q) return true;
      return (t.title + ' ' + t.code + ' ' + t.room + ' ' + t.category + ' ' + t.reporter + ' ' + (t.assignee || '') + ' ' + t.description).toLowerCase().indexOf(q) > -1;
    });
  }
  function ticketChipsHtml() {
    var c = ticketCounts();
    var items = [['open', 'Alle offenen', c.open], ['urgent', 'Dringend', c.urgent], ['progress', 'In Bearbeitung', c.progress], ['waiting', 'Wartet auf Antwort', c.waiting], ['solved', 'Gelöst', c.solved]];
    return items.map(function (it) {
      var on = state.ui.ticketFilter === it[0];
      return '<button class="chip' + (on ? ' is-active' : '') + '" type="button" data-action="ticket-filter" data-value="' + it[0] + '" data-focus="tk-chip-' + it[0] + '" aria-pressed="' + on + '">' + it[1] + '<span class="chip__n">' + it[2] + '</span></button>';
    }).join('');
  }
  function ticketCountLabel() {
    var n = ticketFiltered().length;
    return n === 1 ? '1 Ticket' : n + ' Tickets';
  }
  function ticketRowsHtml() {
    var list = ticketFiltered();
    if (!list.length) return '<div class="empty">' + ico('search', 20) + '<b>Keine Tickets gefunden</b>Filter oder Suchbegriff anpassen.</div>';
    return list.map(function (t) {
      var bar = t.priority === 'Dringend' ? ' tk-row__bar--urgent' : t.priority === 'Hoch' ? ' tk-row__bar--high' : '';
      return '<button class="tk-row" type="button" data-action="ticket-open" data-id="' + esc(t.id) + '" data-focus="ticket-' + esc(t.id) + '">' +
        '<span class="tk-row__bar' + bar + '" aria-hidden="true"></span>' +
        '<span class="tk-row__main"><span class="tk-row__code">' + esc(t.code) + '</span><span class="tk-row__title">' + esc(t.title) + '</span><span class="tk-row__meta">' + esc(t.category + ' · ' + t.room + ' · ' + t.reporter + ' · ' + t.ago) + '</span></span>' +
        '<span class="tk-row__side">' + badge(t.priority, prioTone(t.priority), true) + badge(t.status, ticketStatusTone(t.status)) +
        (t.assignee ? '<span class="avatar avatar--plain avatar--sm" title="Zugewiesen an ' + esc(t.assignee) + '" aria-label="Zugewiesen an ' + esc(t.assignee) + '">' + esc(initials(t.assignee)) + '</span>' : '') + '</span></button>';
    }).join('');
  }
  function refreshTicketList() {
    var list = $('#tk-list'); if (list) list.innerHTML = ticketRowsHtml();
    var count = $('#tk-count'); if (count) count.textContent = ticketCountLabel();
  }
  function viewTickets() {
    var c = ticketCounts();
    var actions = '<button class="btn btn--primary" type="button" data-action="ticket-new" data-focus="btn-ticket-new">' + ico('plus', 16) + 'Ticket anlegen</button>';
    return '<div class="page">' +
      pageHead('Support', 'Tickets', c.open + ' offen · ' + c.urgent + ' dringend · ' + c.progress + ' in Bearbeitung', actions) +
      '<div class="toolbar"><label class="search-field">' + ico('search', 16) + '<span class="sr-only">Tickets durchsuchen</span><input class="input" type="search" id="tk-search" data-input="ticket-search" placeholder="Ticket, Raum oder Lehrkraft suchen" value="' + esc(state.ui.ticketQuery) + '" autocomplete="off"></label>' +
        '<div class="chips" role="group" aria-label="Nach Status filtern">' + ticketChipsHtml() + '</div></div>' +
      '<section class="panel" aria-label="Ticketliste"><div class="panel__head"><h2 class="panel__title">' + ico('ticket', 17) + 'Ticketliste</h2><span class="panel__sub panel__sub--right" id="tk-count" aria-live="polite">' + ticketCountLabel() + '</span></div>' +
        '<div class="tbody" id="tk-list">' + ticketRowsHtml() + '</div></section></div>';
  }

  /* ------------------------------------------------------------ 3D-Druck */
  function viewDruck() {
    var printing = D.jobs.filter(function (j) { return j.status === 'printing'; });
    var queued = D.jobs.filter(function (j) { return j.status === 'pending' || j.status === 'waiting'; });
    var cards = D.printers.map(function (p) {
      var job = p.state === 'printing' ? findJob(p.jobId) : null;
      var next = p.state === 'idle' ? D.jobs.filter(function (j) { return j.status === 'waiting' && j.printerId === p.id; })[0] : null;
      var body;
      if (job) {
        body = '<div class="printer__job"><b>' + esc(job.title) + '</b><span>' + esc(job.teacher + ' · ' + job.code + ' · ' + job.filament) + '</span></div>' +
          '<div><div class="printer__prog"><span>' + job.progress + ' % · Schicht ' + esc(job.layer) + '</span><span>fertig gegen ' + esc(job.eta) + ' Uhr</span></div><div class="progress"><span class="progress__bar" style="width:' + Math.max(2, job.progress) + '%"></span></div></div>' +
          '<div class="printer__meta"><span>' + ico('layers', 14) + 'Schichthöhe 0,2 mm</span><span>' + ico('clock', 14) + 'voraussichtlich ' + esc(job.eta) + ' Uhr</span></div>';
      } else if (next) {
        body = '<div class="printer__idle"><div class="printer__idle-main"><b>' + esc(next.title) + '</b><span>' + esc(next.teacher + ' · ' + next.code + ' · ' + next.filament) + '</span></div><button class="btn btn--primary btn--sm" type="button" data-action="job-start" data-id="' + esc(next.id) + '" data-focus="job-start-' + esc(next.id) + '">' + ico('printer', 14) + 'Druck starten</button></div>';
      } else {
        body = '<div class="printer__idle"><div class="printer__idle-main"><b>Bereit für den nächsten Auftrag</b><span>Kein Auftrag zugewiesen.</span></div></div>';
      }
      return '<section class="panel" aria-label="Drucker ' + esc(p.name) + '"><div class="panel__head"><h2 class="panel__title">' + ico('printer', 17) + esc(p.name) + '</h2>' +
        (p.state === 'printing' ? badge('Druckt', 'ok') : badge('Bereit', 'neutral')) + '<span class="panel__sub panel__sub--right">' + esc(p.location) + '</span></div><div class="printer__body">' + body + '</div></section>';
    }).join('');
    var queue = D.jobs.filter(function (j) { return j.status !== 'printing'; });
    var queueRows = queue.map(function (j) {
      var side = '';
      if (j.status === 'pending') side = '<button class="btn btn--secondary btn--sm" type="button" data-action="job-approve" data-id="' + esc(j.id) + '" data-focus="job-approve-' + esc(j.id) + '">' + ico('check', 14) + 'Freigeben</button>';
      else if (j.status === 'waiting') side = badge('Wartet auf Drucker', 'warn', true);
      else if (j.status === 'ready') side = badge('Abholbereit', 'ok', true) + '<button class="btn btn--secondary btn--sm" type="button" data-action="job-pickup" data-id="' + esc(j.id) + '" data-focus="job-pickup-' + esc(j.id) + '">Als abgeholt markieren</button>';
      var sub = j.teacher + ' · ' + j.code + ' · ' + j.filament + (j.status === 'ready' && j.pickup ? ' · ' + j.pickup : '');
      return '<div class="lrow"><span class="lrow__icon">' + ico(j.status === 'ready' ? 'check' : 'layers', 16) + '</span><div class="lrow__main"><div class="lrow__title">' + esc(j.title) + '</div><div class="lrow__sub">' + esc(sub) + '</div></div><div class="lrow__side">' + side + '</div></div>';
    }).join('');
    var filaments = D.filaments.map(function (f) {
      var low = f.grams < f.min;
      return '<div class="fil-row"><span class="swatch" style="background:' + esc(f.swatch) + '" aria-hidden="true"></span><span class="fil-row__name">' + esc(f.name) + (low ? ' ' + badge('Knapp', 'warn', true) : '') + '</span><span class="bar' + (low ? ' bar--warn' : '') + '" aria-hidden="true"><i style="width:' + Math.min(100, Math.round(f.grams / 10)) + '%"></i></span><span class="fil-row__grams">' + f.grams + ' g' + (low ? ' · min. ' + f.min + ' g' : '') + '</span></div>';
    }).join('');
    return '<div class="page">' +
      pageHead('Ausstattung', '3D-Druck', D.printers.length + ' Drucker · ' + printing.length + ' ' + (printing.length === 1 ? 'Auftrag druckt' : 'Aufträge drucken') + ' · ' + queued.length + ' in der Warteschlange',
        '<button class="btn btn--primary" type="button" data-action="print-new" data-focus="btn-print-new">' + ico('plus', 16) + 'Modell einreichen</button>') +
      '<div class="printer-grid">' + cards + '</div>' +
      '<div class="maint-grid"><section class="panel" aria-label="Warteschlange und Abholung"><div class="panel__head"><h2 class="panel__title">' + ico('layers', 17) + 'Warteschlange &amp; Abholung</h2><span class="panel__sub panel__sub--right">' + queue.length + ' ' + (queue.length === 1 ? 'Auftrag' : 'Aufträge') + '</span></div><div class="panel__body panel__body--flush">' +
        (queueRows || emptyBlock('Keine offenen Aufträge', 'Neue Modelle erscheinen hier nach der Freigabe.')) + '</div></section>' +
        '<section class="panel" aria-label="Filamente"><div class="panel__head"><h2 class="panel__title">' + ico('box', 17) + 'Filamente</h2><span class="panel__sub panel__sub--right">Restbestand</span></div><div class="panel__body panel__body--flush">' + filaments + '</div></section></div></div>';
  }

  /* ------------------------------------------------------------ Netzwerk */
  function viewNetzwerk() {
    var net = D.network;
    var floor = net.floors.indexOf(state.ui.floor) > -1 ? state.ui.floor : 'EG';
    var rooms = net.rooms.filter(function (r) { return r.floor === floor; });
    var crit = net.rooms.filter(function (r) { return r.score < 60; }).sort(function (a, b) { return a.score - b.score; });
    var roomsHtml = rooms.map(function (r) {
      var si = scoreInfo(r.score);
      return '<div class="room-row"><div class="room-row__name"><b>' + esc(r.name) + '</b><small>' + esc(r.use) + '</small></div>' +
        '<div class="room-row__meter"><div class="bar ' + si.bar + '" aria-hidden="true"><i style="width:' + r.score + '%"></i></div></div>' +
        '<div class="room-row__stats"><span><b>' + r.speed + '</b> Mbit/s</span><span><b>' + r.ping + '</b> ms</span><span><b>' + r.score + '</b>/100</span></div>' +
        badge(si.label, si.tone) + '</div>';
    }).join('');
    var floorBtns = net.floors.map(function (f) {
      return '<button type="button" class="' + (f === floor ? 'is-active' : '') + '" data-action="floor" data-value="' + esc(f) + '" data-focus="floor-' + esc(f) + '" aria-pressed="' + (f === floor) + '">' + esc(f) + '</button>';
    }).join('');
    var needs = crit.map(function (r) {
      var si = scoreInfo(r.score);
      return '<div class="need-row"><div class="need-row__top"><b>' + esc(r.name + ' · ' + r.use) + '</b><span class="tone-' + (si.tone === 'crit' ? 'crit' : 'warn') + '">' + r.score + '/100</span></div><p>' + esc(r.tip || '') + '</p></div>';
    }).join('');
    var outage = net.outage, outageTicket = outage ? findTicket(outage.ticketId) : null;
    return '<div class="page">' +
      pageHead('Gebäude', 'Netzwerk & Räume', 'Letzte Messung ' + esc(net.updated) + ' · Intervall ' + esc(net.interval) + ' · Zielwert ' + net.target + '/100',
        '<button class="btn btn--secondary" type="button" data-action="net-measure" data-focus="btn-net-measure">' + ico('refresh', 16) + 'Messung starten</button>') +
      '<div class="net-grid"><section class="panel" aria-label="Raumqualität"><div class="panel__head"><h2 class="panel__title">' + ico('wifi', 17) + 'Raumqualität</h2><span class="panel__sub panel__sub--right">' + net.rooms.length + ' von ' + D.stats.rooms + ' Räumen gemessen</span></div>' +
        '<div class="panel__body"><div class="score-row"><span class="score-big">' + net.score + '<small>/100</small></span><div class="score-copy"><p>Hochrechnung aus ' + net.rooms.length + ' von ' + D.stats.rooms + ' Räumen · Zielwert ' + net.target + ' Punkte<br>' + crit.length + ' Räume liegen unter 60 Punkten.</p></div>' + badge('Stabil', 'ok') + '</div></div>' +
        '<div class="floor-bar"><div class="seg" role="group" aria-label="Etage wählen">' + floorBtns + '</div><span class="panel__sub">Etage ' + esc(floor) + '</span></div>' +
        '<div class="room-row room-row--head"><span>Raum</span><span>Qualität</span><span>Messwerte</span><span>Bewertung</span></div>' + roomsHtml + '</section>' +
        '<div class="stack">' +
          (outage ? '<div class="note note--crit">' + ico('alert', 16) + '<div class="note__body"><b>' + esc(outage.title) + '</b><br>' + esc(outage.text) + '<div><button class="btn btn--secondary btn--sm" type="button" data-action="ticket-open" data-id="' + esc(outage.ticketId) + '" data-focus="outage-ticket">' + esc(outageTicket ? 'Ticket ' + outageTicket.code + ' öffnen' : 'Ticket öffnen') + '</button></div></div></div>' : '') +
          '<section class="panel" aria-label="Handlungsbedarf"><div class="panel__head"><h2 class="panel__title">' + ico('alert', 17) + 'Handlungsbedarf</h2>' + badge(crit.length + ' Räume', 'crit', true) + '</div><div class="panel__body panel__body--flush">' + (needs || emptyBlock('Alle Räume über 60', 'Zurzeit besteht kein Handlungsbedarf.')) + '</div></section>' +
          '<div class="note">' + ico('info', 16) + '<div class="note__body">Bewertung aus WLAN-Geschwindigkeit und Ping. Die Messung läuft alle 15 Minuten über die Raum-PCs.</div></div>' +
        '</div></div></div>';
  }

  /* ------------------------------------------------------------ Prüfung & Wartung */
  function viewWartung() {
    var due = dueTasks(), up = upcomingTasks();
    var over = due.filter(function (t) { return diffDays(t.due) < 0; }).length;
    var dueHtml = due.map(function (t) {
      var dd = diffDays(t.due);
      var b = dd < 0 ? badge('Überfällig seit ' + fmtIso(t.due, true), 'crit') : badge('Heute fällig', 'warn');
      return '<div class="lrow"><span class="lrow__icon">' + ico('wrench', 16) + '</span><div class="lrow__main"><div class="lrow__title">' + esc(t.title) + '</div><div class="lrow__sub">' + esc(t.area) + ' · alle ' + t.interval + ' Tage · zuständig: ' + esc(t.assignee) + '</div></div>' +
        '<div class="lrow__side">' + b + '<button class="btn btn--secondary btn--sm" type="button" data-action="maint-done" data-id="' + esc(t.id) + '" data-focus="maint-done-' + esc(t.id) + '">Nachweis erfassen</button></div></div>';
    }).join('');
    var upHtml = up.map(function (t) {
      var dd = diffDays(t.due);
      var rel = dd === 1 ? 'morgen' : dd <= 14 ? 'in ' + dd + ' Tagen' : '';
      return '<div class="lrow"><span class="lrow__icon">' + ico('calendar', 16) + '</span><div class="lrow__main"><div class="lrow__title">' + esc(t.title) + '</div><div class="lrow__sub">' + esc(t.area) + ' · alle ' + t.interval + ' Tage · zuständig: ' + esc(t.assignee) + '</div></div><div class="lrow__side"><span class="due-label">' + fmtIso(t.due) + (rel ? ' · ' + rel : '') + '</span></div></div>';
    }).join('');
    var evHtml = D.evidences.map(function (e) {
      return '<div class="tl-item"><time>' + fmtIso(e.date, true) + '</time><div><b>' + esc(e.task) + '</b><p>' + esc(e.note) + '</p><p class="tl-by">' + esc(e.by) + '</p></div></div>';
    }).join('');
    return '<div class="page">' +
      pageHead('Ausstattung', 'Prüfung & Wartung', due.length + ' Aufgaben fällig · ' + over + ' überfällig · Nachweis bei Abschluss erforderlich',
        '<button class="btn btn--primary" type="button" data-action="maint-new" data-focus="btn-maint-new">' + ico('plus', 16) + 'Aufgabe anlegen</button>') +
      '<div class="maint-grid"><div class="stack">' +
        '<section class="panel" aria-label="Fällige Aufgaben"><div class="panel__head"><h2 class="panel__title">' + ico('wrench', 17) + 'Fällig</h2>' + (due.length ? badge(String(due.length), 'crit', true) : '') + '<span class="panel__sub panel__sub--right">überfällig und heute fällig</span></div><div class="panel__body panel__body--flush">' + (dueHtml || emptyBlock('Keine fälligen Aufgaben', 'Überfällige und heute fällige Prüfungen erscheinen hier.')) + '</div></section>' +
        '<section class="panel" aria-label="Demnächst"><div class="panel__head"><h2 class="panel__title">' + ico('calendar', 17) + 'Demnächst</h2><span class="panel__sub panel__sub--right">' + up.length + ' Aufgaben geplant</span></div><div class="panel__body panel__body--flush">' + (upHtml || emptyBlock('Keine weiteren Aufgaben', 'Neue Aufgaben erscheinen hier.')) + '</div></section>' +
      '</div><div class="stack">' +
        '<section class="panel" aria-label="Letzte Nachweise"><div class="panel__head"><h2 class="panel__title">' + ico('shield', 17) + 'Letzte Nachweise</h2></div><div class="panel__body"><div class="timeline">' + evHtml + '</div></div></section>' +
        '<div class="note">' + ico('info', 16) + '<div class="note__body">Jeder Abschluss speichert Datum, Name und Notiz. Die nächste Fälligkeit rückt um das Intervall der Aufgabe weiter.</div></div>' +
      '</div></div></div>';
  }

  /* ------------------------------------------------------------ Detail-Drawer */
  function deviceDrawer(d) {
    var st = deviceStatus(d);
    var noteTone = d.status === 'defective' ? ' note--crit' : (d.status === 'maintenance' || (d.status === 'borrowed' && /überfällig/.test(d.note))) ? ' note--warn' : '';
    var history = d.history.map(function (h) {
      return '<div class="tl-item"><time>' + esc(h.date) + '</time><div><p>' + esc(h.text) + '</p></div></div>';
    }).join('');
    var actions = '';
    if (d.status === 'available') actions += '<button class="btn btn--secondary" type="button" data-action="device-reserve" data-id="' + esc(d.id) + '" data-focus="device-reserve">' + ico('calendar', 15) + 'Reservieren</button>';
    actions += '<button class="btn btn--primary" type="button" data-action="device-ticket" data-id="' + esc(d.id) + '" data-focus="device-ticket">' + ico('ticket', 15) + 'Problem melden</button>';
    return '<div class="drawer-wrap"><button class="scrim" type="button" data-action="drawer-close" aria-label="Details schließen" tabindex="-1"></button>' +
      '<aside class="drawer" role="dialog" aria-modal="true" aria-label="' + esc('Gerät ' + d.name) + '">' +
      '<div class="drawer__head"><div class="drawer__head-main"><div class="drawer__eyebrow">Gerät · ' + esc(d.inv) + '</div><h2>' + esc(d.name) + '</h2><div class="drawer__badges">' + badge(st.label, st.tone) + '<span class="badge badge--neutral badge--plain">' + esc(d.category) + '</span></div></div>' +
      '<button class="icon-btn drawer__close" type="button" data-action="drawer-close" data-focus="drawer-close" data-autofocus aria-label="Details schließen">' + ico('x', 18) + '</button></div>' +
      '<div class="drawer__body">' +
        (d.note ? '<div class="note' + noteTone + '">' + ico('info', 16) + '<div class="note__body"><b>' + esc(st.label) + ':</b> ' + esc(d.note) + '</div></div>' : '') +
        '<dl class="dl"><dt>Standort</dt><dd>' + esc(d.room + ' · ' + d.place) + '</dd><dt>Kategorie</dt><dd>' + esc(d.category) + '</dd><dt>Seriennummer</dt><dd>' + esc(d.serial) + '</dd><dt>Angeschafft</dt><dd>' + esc(d.bought) + '</dd><dt>Letzte Inventur</dt><dd>' + esc(d.audited) + '</dd></dl>' +
        '<section><h3 class="section-title">' + ico('clock', 15) + 'Verlauf</h3><div class="timeline">' + history + '</div></section>' +
      '</div><div class="drawer__foot">' + actions + '</div></aside></div>';
  }
  function ticketDrawer(t) {
    var msgs = t.replies.length ? t.replies.map(function (r) {
      return '<div class="msg' + (r.from === 'staff' ? ' msg--staff' : '') + '"><div class="msg__head"><b>' + esc(r.name) + '</b><span>' + esc(r.time) + ' Uhr</span></div><p>' + esc(r.text) + '</p></div>';
    }).join('') : '<p class="panel__sub">Noch keine Nachrichten im Verlauf.</p>';
    var foot = '';
    if (t.status === 'Gelöst') {
      foot += '<button class="btn btn--secondary" type="button" data-action="ticket-reopen" data-id="' + esc(t.id) + '" data-focus="tk-reopen">' + ico('refresh', 15) + 'Wieder öffnen</button>';
    } else {
      if (t.assignee !== D.user.name) foot += '<button class="btn btn--secondary" type="button" data-action="ticket-claim" data-id="' + esc(t.id) + '" data-focus="tk-claim">' + ico('user', 15) + 'Übernehmen</button>';
      foot += '<button class="btn btn--primary" type="button" data-action="ticket-resolve" data-id="' + esc(t.id) + '" data-focus="tk-resolve">' + ico('check', 15) + 'Als gelöst markieren</button>';
    }
    var reply = t.status === 'Gelöst' ? '' :
      '<form class="reply" data-form="reply" data-id="' + esc(t.id) + '"><label class="section-title" for="reply-text">' + ico('message', 15) + 'Antwort an ' + esc(anWen(t.reporter)) + '</label>' +
      '<textarea class="textarea" id="reply-text" name="text" data-input="reply-draft" data-focus="reply-text" placeholder="Kurze Rückmeldung schreiben …" required minlength="3">' + esc(state.ui.replyDraft) + '</textarea>' +
      '<button class="btn btn--secondary btn--sm" type="submit">' + ico('send', 14) + 'Antwort senden</button></form>';
    return '<div class="drawer-wrap"><button class="scrim" type="button" data-action="drawer-close" aria-label="Ticket schließen" tabindex="-1"></button>' +
      '<aside class="drawer" role="dialog" aria-modal="true" aria-label="' + esc('Ticket ' + t.code) + '">' +
      '<div class="drawer__head"><div class="drawer__head-main"><div class="drawer__eyebrow">Ticket ' + esc(t.code) + ' · ' + esc(t.ago) + '</div><h2>' + esc(t.title) + '</h2><div class="drawer__badges">' + badge(t.priority, prioTone(t.priority)) + badge(t.status, ticketStatusTone(t.status)) + '</div></div>' +
      '<button class="icon-btn drawer__close" type="button" data-action="drawer-close" data-focus="drawer-close" data-autofocus aria-label="Ticket schließen">' + ico('x', 18) + '</button></div>' +
      '<div class="drawer__body">' +
        '<section><h3 class="section-title">' + ico('info', 15) + 'Beschreibung</h3><p class="desc">' + esc(t.description) + '</p></section>' +
        '<dl class="dl"><dt>Kategorie</dt><dd>' + esc(t.category) + '</dd><dt>Raum</dt><dd>' + esc(t.room) + '</dd><dt>Gemeldet von</dt><dd>' + esc(t.reporter) + '</dd><dt>Zugewiesen an</dt><dd>' + esc(t.assignee || 'Nicht zugewiesen') + '</dd><dt>Gemeldet</dt><dd>' + esc(t.created) + '</dd><dt>Frist</dt><dd>' + esc(t.sla) + '</dd></dl>' +
        '<section><h3 class="section-title">' + ico('message', 15) + 'Verlauf</h3><div class="thread">' + msgs + '</div></section>' + reply +
      '</div><div class="drawer__foot">' + foot + '</div></aside></div>';
  }

  /* ------------------------------------------------------------ Dialoge */
  var TICKET_CATS = ['Beamer', 'Präsentation', 'Netzwerk', 'Tablets', 'EDV', '3D-Druck', 'Ton', 'Geräte', 'Sonstiges'];
  var ROOM_OPTIONS = ['R104', 'R112', 'R118', 'R204', 'R305', 'R318', 'Aula', 'Mensa', 'TEC-Raum', 'Sekretariat', 'Lehrerzimmer'];
  function options(list, selected) {
    return list.map(function (v) { return '<option' + (v === selected ? ' selected' : '') + '>' + esc(v) + '</option>'; }).join('');
  }
  function modalHtml() {
    var m = state.ui.modal, title = '', sub = '', form = '', body = '', submitLabel = '';
    if (m.type === 'ticket') {
      var pre = m.prefill || {};
      var cats = pre.category && TICKET_CATS.indexOf(pre.category) === -1 ? [pre.category].concat(TICKET_CATS) : TICKET_CATS;
      var rooms = pre.room && ROOM_OPTIONS.indexOf(pre.room) === -1 ? [pre.room].concat(ROOM_OPTIONS) : ROOM_OPTIONS;
      form = 'ticket-new'; submitLabel = 'Ticket anlegen';
      title = pre.title ? 'Problem melden' : 'Neues Ticket';
      sub = 'Beschreiben Sie das Problem. Das Ausleih- und Supportteam sieht das Ticket sofort.';
      body = '<div class="field"><label for="tk-title">Titel</label><input class="input" id="tk-title" name="title" type="text" required minlength="4" maxlength="120" value="' + esc(pre.title || '') + '" placeholder="Zum Beispiel: Beamer in R204 zeigt kein Bild" data-autofocus></div>' +
        '<div class="field-row"><div class="field"><label for="tk-cat">Kategorie</label><select class="select" id="tk-cat" name="category">' + options(cats, pre.category || 'Beamer') + '</select></div>' +
        '<div class="field"><label for="tk-room">Raum</label><select class="select" id="tk-room" name="room">' + options(rooms, pre.room || 'R204') + '</select></div></div>' +
        '<div class="field"><label for="tk-prio">Priorität</label><select class="select" id="tk-prio" name="priority">' + options(['Normal', 'Hoch', 'Dringend', 'Niedrig'], 'Normal') + '</select></div>' +
        '<div class="field"><label for="tk-desc">Beschreibung</label><textarea class="textarea" id="tk-desc" name="description" required minlength="10" placeholder="Was genau passiert? Seit wann? Was wurde schon geprüft?"></textarea><small>Mindestens 10 Zeichen. Titel, Kategorie und Raum helfen beim Einordnen.</small></div>';
    } else if (m.type === 'maint') {
      var t = findTask(m.id); if (!t) return '';
      form = 'maint-done'; submitLabel = 'Abschließen'; title = 'Nachweis erfassen';
      sub = t.title + ' · ' + t.area + ' · zuständig: ' + t.assignee;
      body = '<div class="field"><label for="md-note">Notiz zum Abschluss</label><textarea class="textarea" id="md-note" name="note" placeholder="Was wurde geprüft oder gemacht?" data-autofocus></textarea><small>Die Aufgabe rückt danach um ' + t.interval + ' Tage nach vorne.</small></div>';
    } else if (m.type === 'maint-new') {
      form = 'maint-new'; submitLabel = 'Aufgabe anlegen'; title = 'Neue Prüf- oder Wartungsaufgabe';
      sub = 'Die Aufgabe erscheint danach unter „Demnächst“.';
      body = '<div class="field"><label for="mn-title">Aufgabe</label><input class="input" id="mn-title" name="title" type="text" required minlength="4" maxlength="120" placeholder="Zum Beispiel: Beamer R118: Filter reinigen" data-autofocus></div>' +
        '<div class="field-row"><div class="field"><label for="mn-area">Bereich oder Raum</label><input class="input" id="mn-area" name="area" type="text" maxlength="40" placeholder="z. B. R118"></div>' +
        '<div class="field"><label for="mn-interval">Intervall in Tagen</label><input class="input" id="mn-interval" name="interval" type="number" min="7" max="1095" step="1" value="180" required></div></div>' +
        '<div class="field-row"><div class="field"><label for="mn-assignee">Zuständig</label><select class="select" id="mn-assignee" name="assignee">' + options(['Frau Klein', 'T. Kaya', 'Herr Okafor'], 'Frau Klein') + '</select></div>' +
        '<div class="field"><label for="mn-due">Erste Fälligkeit</label><input class="input" id="mn-due" name="due" type="date" value="' + addDays(D.today, 14) + '" required></div></div>';
    } else if (m.type === 'print') {
      form = 'print-new'; submitLabel = 'Auftrag einreichen'; title = 'Modell einreichen';
      sub = 'Der Auftrag geht zuerst an das Druckteam zur Freigabe.';
      body = '<div class="field"><label for="pr-title">Titel</label><input class="input" id="pr-title" name="title" type="text" required minlength="3" maxlength="100" placeholder="Zum Beispiel: Halterung für Whiteboard-Stift" data-autofocus></div>' +
        '<div class="field-row"><div class="field"><label for="pr-teacher">Lehrkraft</label><select class="select" id="pr-teacher" name="teacher">' + options(['Frau Schneider', 'Herr Yilmaz', 'Frau Neumann', 'Herr Okafor', 'Frau Brandt'], 'Frau Schneider') + '</select></div>' +
        '<div class="field"><label for="pr-filament">Filament</label><select class="select" id="pr-filament" name="filament">' + options(D.filaments.map(function (f) { return f.name; }), 'PLA Grün') + '</select></div></div>' +
        '<div class="field"><label for="pr-note">Hinweis an das Druckteam (optional)</label><input class="input" id="pr-note" name="note" type="text" maxlength="160" placeholder="Farbe, Stabilität, Abholung …"></div>';
    } else return '';
    return '<div class="modal-wrap"><button class="scrim" type="button" data-action="modal-close" aria-label="Dialog schließen" tabindex="-1"></button>' +
      '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal__head"><div><h2 id="modal-title">' + esc(title) + '</h2><p>' + esc(sub) + '</p></div>' +
      '<button class="icon-btn icon-btn--sm" type="button" data-action="modal-close" aria-label="Dialog schließen">' + ico('x', 16) + '</button></div>' +
      '<form data-form="' + form + '"' + (m.type === 'maint' ? ' data-id="' + esc(m.id) + '"' : '') + '><div class="modal__body">' + body + '</div><div class="modal__foot"><button class="btn btn--ghost" type="button" data-action="modal-close">Abbrechen</button><button class="btn btn--primary" type="submit" data-focus="modal-submit">' + esc(submitLabel) + '</button></div></form></div></div>';
  }

  /* ------------------------------------------------------------ Suche, Hinweise, Overlays */
  function paletteResults(query) {
    var q = String(query || '').trim().toLowerCase();
    var pageIcons = { uebersicht: 'overview', inventar: 'box', ausleihe: 'swap', druck: 'printer', wartung: 'wrench', tickets: 'ticket', netzwerk: 'wifi' };
    var res = [];
    ROUTES.forEach(function (g) {
      g.items.forEach(function (it) {
        res.push({ kind: 'page', id: it.id, icon: pageIcons[it.id], kindLabel: 'Seite', title: it.label, meta: g.group + ' · TEC Station', hay: (it.label + ' ' + g.group + ' ' + it.id).toLowerCase() });
      });
    });
    D.devices.forEach(function (d) {
      res.push({ kind: 'device', id: d.id, icon: 'box', kindLabel: 'Gerät', title: d.name, meta: d.inv + ' · ' + d.room + ' · ' + d.category, hay: (d.name + ' ' + d.inv + ' ' + d.room + ' ' + d.category + ' ' + d.place).toLowerCase() });
    });
    D.tickets.forEach(function (t) {
      res.push({ kind: 'ticket', id: t.id, icon: 'ticket', kindLabel: 'Ticket', title: t.title, meta: t.code + ' · ' + t.room + ' · ' + t.status, hay: (t.title + ' ' + t.code + ' ' + t.room + ' ' + t.category + ' ' + t.reporter).toLowerCase() });
    });
    D.network.rooms.forEach(function (r) {
      res.push({ kind: 'room', id: r.floor + '|' + r.name, icon: 'mapPin', kindLabel: 'Raum', title: 'Raum ' + r.name, meta: r.floor + ' · ' + r.use + ' · ' + r.score + '/100', hay: (r.name + ' ' + r.floor + ' ' + r.use).toLowerCase() });
    });
    var pool = q ? res.filter(function (r) { return r.hay.indexOf(q) > -1; }) : res.filter(function (r) { return r.kind === 'page'; });
    return pool.slice(0, 12);
  }
  function paletteListHtml() {
    var res = paletteResults(state.ui.palette.query);
    if (!res.length) return '<div class="empty">' + ico('search', 20) + '<b>Keine Treffer</b>Anderen Begriff versuchen.</div>';
    return (state.ui.palette.query.trim() ? '' : '<div class="palette__group">Seiten</div>') + res.map(function (r, i) {
      return '<button class="pres' + (i === state.ui.palette.index ? ' is-active' : '') + '" type="button" data-action="palette-go" data-index="' + i + '" data-focus="pres-' + i + '">' + ico(r.icon, 17) +
        '<span class="pres__main"><span class="pres__title">' + esc(r.title) + '</span><span class="pres__meta">' + esc(r.meta) + '</span></span><span class="pres__kind">' + esc(r.kindLabel) + '</span></button>';
    }).join('');
  }
  function paletteHtml() {
    var q = state.ui.palette.query;
    return '<div class="palette-wrap"><button class="scrim" type="button" data-action="palette-close" aria-label="Suche schließen" tabindex="-1"></button>' +
      '<div class="palette" role="dialog" aria-modal="true" aria-label="Suche"><div class="palette__field">' + ico('search', 18) + '<input class="palette__input" id="palette-input" type="text" data-input="palette" placeholder="Geräte, Tickets, Räume oder Seiten suchen …" value="' + esc(q) + '" autocomplete="off" spellcheck="false" aria-label="Suchbegriff" data-autofocus><kbd>Esc</kbd></div>' +
      '<div class="palette__results" id="palette-results">' + paletteListHtml() + '</div>' +
      '<div class="palette__hint"><span><kbd>↑</kbd><kbd>↓</kbd> Auswählen</span><span><kbd>Enter</kbd> Öffnen</span><span><kbd>Esc</kbd> Schließen</span></div></div></div>';
  }
  function notifHtml() {
    return '<div class="popover-wrap"><button class="scrim" type="button" data-action="notif-close" aria-label="Benachrichtigungen schließen" tabindex="-1"></button>' +
      '<div class="popover" role="dialog" aria-label="Benachrichtigungen"><div class="popover__head"><b>Benachrichtigungen</b><span class="panel__sub">' + D.notifications.length + ' neu</span></div>' +
      D.notifications.map(function (n, i) {
        return '<button class="notif-item" type="button" data-action="notif-go" data-index="' + i + '" data-focus="notif-' + i + '"' + (i === 0 ? ' data-autofocus' : '') + '><span class="traffic traffic--' + (n.tone === 'crit' ? 'crit' : 'warn') + '"></span><span class="notif-item__main"><span class="notif-item__title"><span>' + esc(n.title) + '</span><time>' + esc(n.time) + '</time></span><span class="notif-item__text">' + esc(n.text) + '</span></span></button>';
      }).join('') + '</div></div>';
  }
  function overlaysHtml() {
    var html = '';
    if (state.ui.drawer) {
      if (state.ui.drawer.type === 'device') { var d = findDevice(state.ui.drawer.id); if (d) html += deviceDrawer(d); }
      if (state.ui.drawer.type === 'ticket') { var t = findTicket(state.ui.drawer.id); if (t) html += ticketDrawer(t); }
    }
    if (state.ui.modal) html += modalHtml();
    if (state.ui.palette) html += paletteHtml();
    if (state.ui.notifOpen) html += notifHtml();
    return html;
  }

  /* ------------------------------------------------------------ Aktionen */
  function notify(text) {
    var root = document.getElementById('toasts');
    if (!root) return;
    var el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = ico('check', 16) + '<span>' + esc(text) + '</span>';
    root.appendChild(el);
    while (root.children.length > 3) root.removeChild(root.firstChild);
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 4200);
  }
  function takeFrom(arr, id) {
    for (var i = 0; i < arr.length; i++) { if (arr[i].id === id) return arr.splice(i, 1)[0]; }
    return null;
  }
  function openModal(modal, returnFocus) {
    state.ui.modal = modal;
    state.ui.modalReturn = returnFocus || null;
    render('overlay');
  }
  function afterLoanChange() {
    if (state.route === 'ausleihe') render('loan-tab-' + state.ui.loanTab);
    else render('view');
  }
  function paletteSelect(index) {
    var res = paletteResults(state.ui.palette ? state.ui.palette.query : '');
    var r = res[index];
    if (!r) return;
    state.ui.palette = null;
    if (r.kind === 'page') go(r.id, null, 'view');
    else if (r.kind === 'device') go('inventar', function () { state.ui.drawer = { type: 'device', id: r.id }; }, 'overlay');
    else if (r.kind === 'ticket') go('tickets', function () { state.ui.drawer = { type: 'ticket', id: r.id }; }, 'overlay');
    else if (r.kind === 'room') {
      var parts = r.id.split('|');
      go('netzwerk', function () { state.ui.floor = parts[0]; }, 'view');
    }
  }
  function updatePaletteSelection() {
    var box = $('#palette-results');
    if (!box) return;
    box.innerHTML = paletteListHtml();
    var active = $('.pres.is-active', box);
    if (active && active.scrollIntoView) active.scrollIntoView({ block: 'nearest' });
  }
  function trapFocus(e) {
    var root = null;
    if (state.ui.modal) root = $('.modal-wrap .modal');
    else if (state.ui.drawer) root = $('.drawer-wrap .drawer');
    else if (state.ui.palette) root = $('.palette-wrap .palette');
    else if (state.ui.notifOpen) root = $('.popover-wrap .popover');
    else if (state.ui.navOpen) root = $('#sidebar');
    if (!root) return;
    var f = $all('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])', root).filter(function (el) { return el.offsetParent !== null || el === document.activeElement; });
    if (!f.length) return;
    var first = f[0], last = f[f.length - 1];
    if (e.shiftKey && (document.activeElement === first || !root.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (document.activeElement === last || !root.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
  }

  var actions = {
    'nav-open': function () { state.ui.navOpen = true; render('overlay'); },
    'nav-close': function () { state.ui.navOpen = false; render('nav-open-btn'); },
    'palette-open': function () { state.ui.palette = { query: '', index: 0 }; render('overlay'); },
    'palette-close': function () { state.ui.palette = null; render('search-trigger'); },
    'palette-go': function (el) { paletteSelect(Number(el.getAttribute('data-index'))); },
    'notif-toggle': function () { state.ui.notifOpen = !state.ui.notifOpen; render(state.ui.notifOpen ? 'overlay' : 'notif-btn'); },
    'notif-close': function () { state.ui.notifOpen = false; render('notif-btn'); },
    'notif-go': function (el) {
      var n = D.notifications[Number(el.getAttribute('data-index'))]; if (!n) return;
      state.ui.notifOpen = false;
      go(n.route, function () { if (n.tab) state.ui.loanTab = n.tab; if (n.ticketId) state.ui.drawer = { type: 'ticket', id: n.ticketId }; }, n.ticketId ? 'overlay' : 'view');
    },
    'toast': function (el) { notify(el.getAttribute('data-text')); },
    'inv-filter': function (el) { state.ui.invFilter = el.getAttribute('data-value'); render('inv-chip-' + state.ui.invFilter); },
    'inv-start': function () { notify('Inventur R112 gestartet · mobiler Scan ist bereit'); },
    'device-open': function (el) { state.ui.drawer = { type: 'device', id: el.getAttribute('data-id') }; state.ui.drawerReturn = el.getAttribute('data-focus') || null; render('overlay'); },
    'ticket-open': function (el) { state.ui.drawer = { type: 'ticket', id: el.getAttribute('data-id') }; state.ui.drawerReturn = el.getAttribute('data-focus') || null; state.ui.replyDraft = ''; render('overlay'); },
    'drawer-close': function () { var ret = state.ui.drawerReturn; state.ui.drawer = null; state.ui.drawerReturn = null; state.ui.replyDraft = ''; render(ret || 'view'); },
    'device-reserve': function (el) {
      var d = findDevice(el.getAttribute('data-id')); if (!d) return;
      var ret = state.ui.drawerReturn; state.ui.drawer = null; state.ui.drawerReturn = null;
      d.note = 'vorgemerkt für ' + D.user.name;
      notify(d.name + ' für ' + D.user.name + ' vorgemerkt · Abholung in der nächsten Pause');
      render(ret || 'view');
    },
    'device-ticket': function (el) {
      var d = findDevice(el.getAttribute('data-id')); if (!d) return;
      state.ui.drawer = null; state.ui.replyDraft = '';
      state.ui.modal = { type: 'ticket', prefill: { title: 'Defekt: ' + d.name, category: d.category, room: d.room } };
      state.ui.modalReturn = state.ui.drawerReturn; state.ui.drawerReturn = null;
      render('overlay');
    },
    'ticket-new': function () { openModal({ type: 'ticket', prefill: {} }, 'btn-ticket-new'); },
    'print-new': function () { openModal({ type: 'print' }, 'btn-print-new'); },
    'maint-new': function () { openModal({ type: 'maint-new' }, 'btn-maint-new'); },
    'maint-done': function (el) { openModal({ type: 'maint', id: el.getAttribute('data-id') }, el.getAttribute('data-focus')); },
    'modal-close': function () { var ret = state.ui.modalReturn; state.ui.modal = null; state.ui.modalReturn = null; render(ret || 'view'); },
    'ticket-claim': function (el) {
      var t = findTicket(el.getAttribute('data-id')); if (!t) return;
      t.assignee = D.user.name; if (t.status === 'Offen') t.status = 'In Bearbeitung';
      notify('Ticket ' + t.code + ' übernommen'); render('drawer-close');
    },
    'ticket-resolve': function (el) {
      var t = findTicket(el.getAttribute('data-id')); if (!t) return;
      t.status = 'Gelöst'; t.sla = 'Abgeschlossen am ' + fmtIso(D.today);
      notify('Ticket ' + t.code + ' als gelöst markiert'); render('drawer-close');
    },
    'ticket-reopen': function (el) {
      var t = findTicket(el.getAttribute('data-id')); if (!t) return;
      t.status = 'Offen'; t.sla = 'Erste Antwort am selben Tag';
      notify('Ticket ' + t.code + ' wieder geöffnet'); render('drawer-close');
    },
    'ticket-filter': function (el) { state.ui.ticketFilter = el.getAttribute('data-value'); render('tk-chip-' + state.ui.ticketFilter); },
    'loan-tab': function (el) { state.ui.loanTab = el.getAttribute('data-value'); render('loan-tab-' + state.ui.loanTab); },
    'loan-start': function () {
      if (state.ui.loanTab !== 'today') { state.ui.loanTab = 'today'; render('loan-tab-today'); }
      notify('Bereit für die nächste Ausgabe · ' + D.loans.pickups.length + ' Abholungen offen');
    },
    'loan-approve': function (el) {
      var q = takeFrom(D.loans.requests, el.getAttribute('data-id')); if (!q) return;
      D.loans.pickups.push({ id: q.id, code: q.code, teacher: q.teacher, items: q.items, room: q.room, slot: q.slot });
      notify('Anfrage ' + q.code + ' freigegeben · ' + q.teacher + ' kann abholen'); afterLoanChange();
    },
    'loan-reject': function (el) {
      var q = takeFrom(D.loans.requests, el.getAttribute('data-id')); if (!q) return;
      notify('Anfrage ' + q.code + ' abgelehnt · ' + q.teacher + ' wurde informiert'); afterLoanChange();
    },
    'loan-issue': function (el) {
      var p = takeFrom(D.loans.pickups, el.getAttribute('data-id')); if (!p) return;
      D.loans.active.push({ id: p.id, code: p.code, teacher: p.teacher, items: p.items, room: p.room, due: 'Heute, 6. Stunde (13:20)' });
      notify('Ausgegeben · ' + p.code + ' · ' + p.items); afterLoanChange();
    },
    'loan-return': function (el) {
      var l = takeFrom(D.loans[el.getAttribute('data-from')] || [], el.getAttribute('data-id')); if (!l) return;
      notify('Rückgabe verbucht · ' + l.code + ' · ' + l.items); afterLoanChange();
    },
    'loan-remind': function (el) {
      var id = el.getAttribute('data-id');
      var l = D.loans.overdue.filter(function (x) { return x.id === id; })[0]; if (!l) return;
      l.reminded = true; notify('Erinnerung an ' + anWen(l.teacher) + ' gesendet'); afterLoanChange();
    },
    'goto-loans': function (el) { var tab = el.getAttribute('data-tab') || 'today'; go('ausleihe', function () { state.ui.loanTab = tab; }, 'view'); },
    'floor': function (el) { state.ui.floor = el.getAttribute('data-value'); render('floor-' + state.ui.floor); },
    'net-measure': function () { notify('Messung eingeplant · nächster Lauf um 09:30'); },
    'job-approve': function (el) {
      var j = findJob(el.getAttribute('data-id')); if (!j) return;
      j.status = 'waiting'; notify('Auftrag ' + j.code + ' freigegeben · wartet auf einen freien Drucker'); render('view');
    },
    'job-start': function (el) {
      var j = findJob(el.getAttribute('data-id')); if (!j) return;
      var p = D.printers.filter(function (x) { return x.id === j.printerId; })[0];
      if (!p || p.state !== 'idle') return;
      j.status = 'printing'; j.progress = 2; j.layer = '0 / 184'; j.eta = '11:05';
      p.state = 'printing'; p.jobId = j.id;
      notify('Druck gestartet · ' + j.code + ' auf ' + p.name); render('view');
    },
    'job-pickup': function (el) {
      var j = takeFrom(D.jobs, el.getAttribute('data-id')); if (!j) return;
      notify('Auftrag ' + j.code + ' als abgeholt verbucht'); render('view');
    }
  };

  /* ------------------------------------------------------------ Formulare */
  var forms = {
    'reply': function (data, form) {
      var t = findTicket(form.getAttribute('data-id'));
      var text = String(data.text || '').trim();
      if (!t || text.length < 3) return;
      t.replies.push({ from: 'staff', name: D.user.name, time: '09:12', text: text });
      if (!t.assignee) t.assignee = D.user.name;
      if (t.status !== 'Gelöst') t.status = 'Wartet auf Antwort';
      t.sla = 'Antwort an die Lehrkraft gesendet';
      state.ui.replyDraft = '';
      notify('Antwort an ' + anWen(t.reporter) + ' gesendet');
      render('reply-text');
    },
    'ticket-new': function (data) {
      var title = String(data.title || '').trim(), desc = String(data.description || '').trim();
      if (title.length < 4 || desc.length < 10) return;
      var maxN = D.tickets.reduce(function (m, t) { return Math.max(m, Number(t.code.replace('TIC-', '')) || 0); }, 2000);
      var code = 'TIC-' + (maxN + 1);
      var t = { id: 't' + Date.now(), code: code, title: title, category: data.category, room: data.room, priority: data.priority, status: 'Offen', reporter: D.user.name, assignee: null, created: 'Heute, 09:12', ago: 'gerade eben', sla: data.priority === 'Dringend' ? 'Erste Antwort fällig in 30 Min.' : 'Erste Antwort am selben Tag', description: desc, replies: [] };
      D.tickets.unshift(t);
      state.ui.modal = null; state.ui.modalReturn = null;
      notify('Ticket ' + code + ' angelegt');
      go('tickets', function () { state.ui.ticketFilter = 'open'; state.ui.ticketQuery = ''; state.ui.drawer = { type: 'ticket', id: t.id }; state.ui.drawerReturn = null; }, 'overlay');
    },
    'maint-done': function (data, form) {
      var t = findTask(form.getAttribute('data-id')); if (!t) return;
      var note = String(data.note || '').trim() || 'Ohne zusätzliche Notiz abgeschlossen.';
      t.due = addDays(D.today, t.interval);
      D.evidences.unshift({ task: t.title, note: note, by: D.user.name, date: D.today });
      state.ui.modal = null; state.ui.modalReturn = null;
      notify('Nachweis gespeichert · ' + t.title + ' ist wieder fällig am ' + fmtIso(t.due));
      render('view');
    },
    'maint-new': function (data) {
      var title = String(data.title || '').trim(); if (title.length < 4) return;
      var due = /^\d{4}-\d{2}-\d{2}$/.test(data.due || '') ? data.due : addDays(D.today, 14);
      var interval = Math.min(1095, Math.max(7, Number(data.interval) || 180));
      D.tasks.push({ id: 'w' + Date.now(), title: title, area: String(data.area || '').trim() || 'Allgemein', interval: interval, due: due, assignee: data.assignee || D.user.name });
      state.ui.modal = null; state.ui.modalReturn = null;
      notify('Aufgabe angelegt · fällig am ' + fmtIso(due));
      render('view');
    },
    'print-new': function (data) {
      var title = String(data.title || '').trim(); if (title.length < 3) return;
      var maxN = D.jobs.reduce(function (m, j) { return Math.max(m, Number(j.code.replace('DRK-', '')) || 0); }, 100);
      var code = 'DRK-' + (maxN + 1);
      D.jobs.push({ id: 'j' + Date.now(), code: code, title: title, teacher: data.teacher || 'Frau Schneider', printerId: null, status: 'pending', filament: data.filament || 'PLA Grün' });
      state.ui.modal = null; state.ui.modalReturn = null;
      notify('Auftrag ' + code + ' eingereicht · wartet auf Freigabe');
      render('view');
    }
  };

  /* ------------------------------------------------------------ Ereignisse */
  document.addEventListener('click', function (e) {
    var navLink = e.target.closest ? e.target.closest('a.nav__link') : null;
    if (navLink) {
      if (state.ui.navOpen) state.ui.navOpen = false;
      if (navLink.getAttribute('href') === location.hash) { e.preventDefault(); render('view'); }
      return;
    }
    var el = e.target.closest ? e.target.closest('[data-action]') : null;
    if (!el) return;
    var fn = actions[el.getAttribute('data-action')];
    if (!fn) return;
    e.preventDefault();
    fn(el, e);
  });

  document.addEventListener('input', function (e) {
    var el = e.target.closest ? e.target.closest('[data-input]') : null;
    if (!el) return;
    var kind = el.getAttribute('data-input');
    if (kind === 'inv-search') { state.ui.invQuery = el.value; refreshInvList(); }
    else if (kind === 'ticket-search') { state.ui.ticketQuery = el.value; refreshTicketList(); }
    else if (kind === 'reply-draft') { state.ui.replyDraft = el.value; }
    else if (kind === 'palette' && state.ui.palette) {
      state.ui.palette.query = el.value; state.ui.palette.index = 0;
      var box = $('#palette-results'); if (box) box.innerHTML = paletteListHtml();
    }
  });

  document.addEventListener('submit', function (e) {
    var form = e.target.closest ? e.target.closest('form[data-form]') : null;
    if (!form) return;
    e.preventDefault();
    var data = {};
    new FormData(form).forEach(function (v, k) { data[k] = v; });
    var fn = forms[form.getAttribute('data-form')];
    if (fn) fn(data, form);
  });

  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      if (state.ui.palette) { state.ui.palette = null; render('search-trigger'); }
      else { state.ui.palette = { query: '', index: 0 }; render('overlay'); }
      return;
    }
    if (state.ui.palette) {
      var res = paletteResults(state.ui.palette.query);
      if (e.key === 'Escape') { e.preventDefault(); state.ui.palette = null; render('search-trigger'); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); if (res.length) { state.ui.palette.index = (state.ui.palette.index + 1) % res.length; updatePaletteSelection(); } }
      else if (e.key === 'ArrowUp') { e.preventDefault(); if (res.length) { state.ui.palette.index = (state.ui.palette.index - 1 + res.length) % res.length; updatePaletteSelection(); } }
      else if (e.key === 'Enter' && document.activeElement && document.activeElement.id === 'palette-input') { e.preventDefault(); paletteSelect(state.ui.palette.index); }
      else if (e.key === 'Tab') { trapFocus(e); }
      return;
    }
    if (e.key === 'Escape') {
      if (state.ui.modal) { var mr = state.ui.modalReturn; state.ui.modal = null; state.ui.modalReturn = null; render(mr || 'view'); e.preventDefault(); }
      else if (state.ui.drawer) { var dr = state.ui.drawerReturn; state.ui.drawer = null; state.ui.drawerReturn = null; state.ui.replyDraft = ''; render(dr || 'view'); e.preventDefault(); }
      else if (state.ui.notifOpen) { state.ui.notifOpen = false; render('notif-btn'); e.preventDefault(); }
      else if (state.ui.navOpen) { state.ui.navOpen = false; render('nav-open-btn'); e.preventDefault(); }
    } else if (e.key === 'Tab' && (state.ui.modal || state.ui.drawer || state.ui.palette || state.ui.notifOpen || state.ui.navOpen)) {
      trapFocus(e);
    }
  });

  window.addEventListener('hashchange', function () {
    state.route = routeFromHash();
    state.ui = defaultUi();
    var pend = state.pending; state.pending = null;
    if (pend && pend.after) pend.after();
    window.scrollTo(0, 0);
    render(pend && pend.focus ? pend.focus : 'view');
  });

  /* ------------------------------------------------------------ Start */
  function init() {
    state.route = routeFromHash();
    state.ui = defaultUi();
    render();
    if (!location.hash) history.replaceState(null, '', '#/uebersicht');
  }
  init();
})();
