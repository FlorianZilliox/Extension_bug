/* popup.js — orchestration UI. La logique de données vient de window.MetricsCore. */
"use strict";

var core = window.MetricsCore;
var content = document.getElementById("content");
var footFresh = document.getElementById("foot-fresh");
var footSrc = document.getElementById("foot-src");
var pulse = document.getElementById("pulse");

var elProject = document.getElementById("f-project");
var elComponent = document.getElementById("f-component");
var elCompHint = document.getElementById("comp-hint");
var elFrom = document.getElementById("f-from");
var elTo = document.getElementById("f-to");
var btnRun = document.getElementById("btn-run");
var btnTheme = document.getElementById("btn-theme");

var componentNames = {}; // id -> name

/* ---------- thème (clair / sombre) ---------- */
function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme === "light" ? "light" : "dark");
}
function toggleTheme() {
  var next = document.documentElement.getAttribute("data-theme") === "light" ? "dark" : "light";
  applyTheme(next);
  chrome.storage.local.set({ theme: next });
}
btnTheme.addEventListener("click", toggleTheme);

/* ---------- helpers DOM ---------- */
function el(tag, attrs, children) {
  var node = document.createElement(tag);
  if (attrs) Object.keys(attrs).forEach(function (k) {
    if (k === "class") node.className = attrs[k];
    else if (k === "text") node.textContent = attrs[k];
    else if (k === "html") node.innerHTML = attrs[k];
    else node.setAttribute(k, attrs[k]);
  });
  (children || []).forEach(function (c) {
    if (c) node.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
  });
  return node;
}
function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); }
function isoDay(d) {
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
function frDate(iso) {
  var p = core.ymd(iso).split("-");
  return p[2] + "/" + p[1] + "/" + p[0];
}
function fmt1(n) { return (Math.round(n * 10) / 10).toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }); }

/* ---------- préférences ---------- */
function loadPrefs() {
  return chrome.storage.local.get({ project: "DE", component: "", from: "", to: "", theme: "dark" });
}
function savePrefs() {
  chrome.storage.local.set({
    project: elProject.value,
    component: elComponent.value,
    from: elFrom.value, to: elTo.value
  });
}

/* ---------- composants (liste générée dynamiquement par projet) ---------- */
function setComponents(list, selected) {
  componentNames = {};
  clear(elComponent);
  elComponent.appendChild(el("option", { value: "", text: "Tous les composants" }));
  (list || []).slice().sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); })
    .forEach(function (c) {
      componentNames[String(c.id)] = c.name;
      elComponent.appendChild(el("option", { value: String(c.id), text: c.name }));
    });
  if (selected && componentNames[selected]) elComponent.value = selected;
  elCompHint.textContent = (list && list.length) ? (list.length + " composants") : "aucun composant";
}

function loadComponents(keepSelection) {
  var key = elProject.value;
  if (!key) return;
  elCompHint.textContent = "chargement…";
  var prevSel = keepSelection ? elComponent.value : "";
  chrome.runtime.sendMessage({ type: "GET", path: "/rest/api/3/project/" + encodeURIComponent(key) + "/components" })
    .then(function (resp) {
      if (resp && resp.ok && Array.isArray(resp.json)) { setComponents(resp.json, prevSel); }
      else {
        setComponents([], "");
        elCompHint.textContent = (resp && resp.error && resp.error.message) || "composants indisponibles";
      }
    });
}

/* ---------- pied ---------- */
function setFooter(source) {
  footFresh.textContent = "Analyse à " + new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  if (source === "service_worker") { footSrc.textContent = "via service worker"; footSrc.classList.remove("hidden"); }
  else if (source === "page_tab") { footSrc.textContent = "via onglet Jira"; footSrc.classList.remove("hidden"); }
  else footSrc.classList.add("hidden");
}

/* ---------- états ---------- */
function renderState(title, text, actions) {
  var box = el("div", { class: "state" }, [el("h3", { text: title }), el("p", { text: text })]);
  (actions || []).forEach(function (a) { box.appendChild(a); });
  clear(content); content.appendChild(box);
}
function openJiraTab() { chrome.tabs.create({ url: "https://e-tf1.atlassian.net" }); }

function showSkeletons() {
  clear(content);
  var g = el("div", { class: "cards" });
  for (var i = 0; i < 3; i++) g.appendChild(el("div", { class: "skel" }));
  content.appendChild(g);
}

/* ---------- rendu des cartes ---------- */
function distBars(dist) {
  if (!dist.length) return null;
  var max = Math.max.apply(null, dist) || 1;
  var wrap = el("div", { class: "dist" });
  dist.forEach(function (v) {
    var b = el("div", { class: "dist__bar" });
    b.style.height = Math.max(2, Math.round(v / max * 38)) + "px";
    b.title = v + " j ouvrés";
    wrap.appendChild(b);
  });
  return wrap;
}

function ratioTone(pct) {
  if (pct === null) return "idle";
  if (pct < 15) return "on";
  if (pct < 30) return "risk";
  return "off";
}

function renderCards(m, scope) {
  clear(content);

  var scopeLine = el("div", { class: "scope" }, [
    document.createTextNode("Projet "), el("strong", { text: scope.project }),
    el("span", { class: "chip", text: scope.componentLabel }),
    document.createTextNode("du " + frDate(scope.from) + " au " + frDate(scope.to))
  ]);
  content.appendChild(scopeLine);

  var cards = el("div", { class: "cards" });

  // 1. Bugs créés
  cards.appendChild(el("div", { class: "card" }, [
    el("div", { class: "card__label", text: "Bugs créés sur la période" }),
    el("div", { class: "card__big" }, [document.createTextNode(String(m.createdCount))]),
    el("div", { class: "card__sub", text: "tous types de bug, par date de création" })
  ]));

  // 2. MTTR
  var mttrCard = el("div", { class: "card" }, [
    el("div", { class: "card__label", text: "Délai de résolution (jours ouvrés)" })
  ]);
  if (m.mttrN) {
    mttrCard.appendChild(el("div", { class: "card__split" }, [
      el("div", {}, [el("span", { class: "k", text: "moyen" }), el("span", { class: "v t-accent", text: fmt1(m.mttrMean) })]),
      el("div", {}, [el("span", { class: "k", text: "médian" }), el("span", { class: "v", text: String(m.mttrMedian) })])
    ]));
    var bars = distBars(m.distribution);
    if (bars) { mttrCard.appendChild(bars); mttrCard.appendChild(el("div", { class: "dist__cap", text: "un trait = un bug, hauteur = durée" })); }
    mttrCard.appendChild(el("div", { class: "card__sub", text: m.mttrN + " bugs Terminé — ouverture jusqu'au passage en Terminé" }));
  } else {
    mttrCard.appendChild(el("div", { class: "card__big" }, [document.createTextNode("—")]));
    mttrCard.appendChild(el("div", { class: "card__sub", text: "aucun bug fermé sur la période" }));
  }
  cards.appendChild(mttrCard);

  // 3. Part de bugs
  var tone = ratioTone(m.bugRatioPct);
  var ratioCard = el("div", { class: "card" }, [
    el("div", { class: "card__label", text: "Part de bugs dans le terminé" })
  ]);
  if (m.closedTotal) {
    ratioCard.appendChild(el("div", { class: "card__big t-" + tone }, [
      document.createTextNode(fmt1(m.bugRatioPct)), el("small", { text: "%" })
    ]));
    ratioCard.appendChild(el("div", { class: "card__sub", text: m.closedBug + " bugs sur " + m.closedTotal + " terminés (bug + story)" }));
  } else {
    ratioCard.appendChild(el("div", { class: "card__big" }, [document.createTextNode("—")]));
    ratioCard.appendChild(el("div", { class: "card__sub", text: "aucun ticket terminé sur la période" }));
  }
  cards.appendChild(ratioCard);

  content.appendChild(cards);

  content.appendChild(el("div", { class: "note", html:
    "Carte 1 : tickets de type bug dont la <strong>création</strong> tombe dans la période. " +
    "Cartes 2 et 3 : tickets passés au statut <strong>Terminé</strong> pendant la période " +
    "(les tickets <strong>Refusé</strong> et autres statuts de clôture sont exclus). " +
    "La date de passage en Terminé sert de date de fermeture, fiable même quand la date de résolution n'est pas renseignée. " +
    "Jours ouvrés = hors week-end et hors jours fériés français ; un ticket ouvert et fermé le même jour compte 0 jour."
  }));

  // pulse = part de bugs
  pulse.style.background = tone === "on" ? "var(--on)" : tone === "risk" ? "var(--risk)" : tone === "off" ? "var(--off)" : "var(--idle)";
}

/* ---------- analyse ---------- */
function run() {
  var project = elProject.value;
  var componentId = elComponent.value || null;
  var from = elFrom.value, to = elTo.value;
  if (!project) { renderState("Projet manquant", "Choisis un projet."); return; }
  if (!from || !to) { renderState("Période manquante", "Choisis une date de début et de fin."); return; }
  if (from > to) { var t = from; from = to; to = t; elFrom.value = from; elTo.value = to; }
  savePrefs();

  var opts = { projectKey: project, componentId: componentId, from: from, to: to };
  var createdJql = core.buildCreatedJql(opts);
  var closedJql = core.buildClosedJql(opts);

  btnRun.disabled = true;
  footFresh.textContent = "Analyse…"; footSrc.classList.add("hidden");
  showSkeletons();

  var pCreated = chrome.runtime.sendMessage({ type: "SEARCH", jql: createdJql, fields: ["key"] });
  var pClosed = chrome.runtime.sendMessage({ type: "SEARCH", jql: closedJql, fields: ["key", "issuetype", "created", "statuscategorychangedate"] });

  Promise.all([pCreated, pClosed]).then(function (res) {
    btnRun.disabled = false;
    var rc = res[0], rl = res[1];

    var err = (rc && !rc.ok && rc.error) || (rl && !rl.ok && rl.error) || null;
    if (err && (err.kind === "session" || err.kind === "no_tab")) {
      var open = el("button", { class: "btn btn--primary", text: "Ouvrir Jira" });
      open.addEventListener("click", openJiraTab);
      var retry = el("button", { class: "linkish", text: "Réessayer" });
      retry.addEventListener("click", run);
      renderState(err.kind === "no_tab" ? "Session à emprunter" : "Session Jira requise",
        err.message + " Puis réessaie.", [open, el("div", { style: "height:10px" }), retry]);
      setFooter(null);
      return;
    }
    if (!rc || !rc.ok || !rl || !rl.ok) {
      var msg = (err && err.message) || "Échec de récupération.";
      renderState("Requête en échec", msg);
      setFooter(null);
      return;
    }

    var createdBugs = rc.issues.map(core.normIssue);
    var closedIssues = rl.issues.map(core.normIssue);
    var holidays = core.holidaysForRange(from, to);
    var m = core.computeMetrics(createdBugs, closedIssues, holidays);

    var compLabel = componentId ? (componentNames[componentId] || ("composant " + componentId)) : "tous composants";
    renderCards(m, { project: project, componentLabel: compLabel, from: from, to: to });

    var source = rc.source || rl.source;
    setFooter(source);
    if (rc.truncated || rl.truncated) {
      content.appendChild(el("div", { class: "note", text: "Résultats tronqués (volume élevé) : réduis la période pour un chiffre exact." }));
    }
  }).catch(function (e) {
    btnRun.disabled = false;
    renderState("Erreur", String(e));
  });
}

/* ---------- événements ---------- */
btnRun.addEventListener("click", run);
elProject.addEventListener("change", function () { savePrefs(); loadComponents(false); });
[elComponent, elFrom, elTo].forEach(function (e) { e.addEventListener("change", savePrefs); });
// Garantir l'ouverture du calendrier au clic sur tout le champ (pas seulement l'icône).
[elFrom, elTo].forEach(function (node) {
  node.addEventListener("click", function () { try { node.showPicker(); } catch (_) {} });
});
document.addEventListener("keydown", function (e) { if (e.key === "Enter" && !btnRun.disabled) run(); });

/* ---------- init ---------- */
loadPrefs().then(function (p) {
  applyTheme(p.theme);
  if (p.project && elProject.querySelector('option[value="' + p.project + '"]')) elProject.value = p.project;
  var today = new Date();
  var past = new Date(); past.setDate(past.getDate() - 90);
  elFrom.value = p.from || isoDay(past);
  elTo.value = p.to || isoDay(today);
  loadComponents(true);
  renderState("Prêt à analyser", "Choisis un projet, un composant et une période, puis lance l'analyse.");
});
