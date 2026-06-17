/*
 * background.js — couche reseau (service worker MV3).
 * Generique : il execute des recherches JQL (paginees) et des GET sur l'API REST
 * Jira de e-tf1.atlassian.net, en empruntant la session du navigateur.
 *
 * Strategie cookies, calquee sur le POC Goals Pulse :
 *  1) fetch direct depuis le service worker (marche si la session est SameSite=None) ;
 *  2) repli par injection dans un onglet e-tf1.atlassian.net ouvert (first-party garanti).
 * On renvoie au front le chemin emprunte (service_worker / page_tab) pour diagnostic.
 *
 * Toute la logique metier (JQL, normalisation, metriques) vit dans core.js / popup.js.
 * Ici : seulement transporter des octets.
 */
"use strict";

var BASE = "https://e-tf1.atlassian.net";
var SEARCH_PATH = "/rest/api/3/search/jql";
var PAGE_SIZE = 100;
var MAX_PAGES = 25; // garde-fou

/* ---------- helpers reponse ---------- */
function parse(text) { try { return JSON.parse(text); } catch (e) { return null; } }
function looksLikeLogin(text) { return /^\s*</.test(text || ""); }

function classify(res) {
  if (!res) return { kind: "network", message: "Pas de réponse du serveur." };
  if (res.status === 401 || res.status === 403)
    return { kind: "session", message: "Session Atlassian requise ou expirée." };
  if (looksLikeLogin(res.text))
    return { kind: "session", message: "Page de connexion reçue : session non active." };
  var json = parse(res.text);
  if (!json) return { kind: "network", message: "Réponse illisible (statut " + res.status + ")." };
  if (json.errorMessages && json.errorMessages.length)
    return { kind: "jql", message: json.errorMessages[0] };
  return null;
}

/* ---------- transport direct (service worker) ---------- */
function swFetch(path, init) {
  return fetch(BASE + path, Object.assign({ credentials: "include" }, init || {}))
    .then(function (res) {
      return res.text().then(function (text) { return { ok: res.ok, status: res.status, text: text }; });
    })
    .catch(function (e) { return { ok: false, status: 0, text: String(e) }; });
}

/* ---------- transport via onglet first-party ---------- */
// Fonction injectee : autonome, tout passe par les arguments.
function fetchInPage(base, path, init) {
  return fetch(base + path, Object.assign({ credentials: "include" }, init || {}))
    .then(function (res) {
      return res.text().then(function (text) { return { ok: res.ok, status: res.status, text: text }; });
    })
    .catch(function (e) { return { ok: false, status: 0, text: String(e) }; });
}

function findJiraTab() {
  return chrome.tabs.query({ url: BASE + "/*" }).then(function (tabs) {
    return tabs && tabs.length ? tabs[0] : null;
  });
}

function tabFetch(tabId, path, init) {
  return chrome.scripting
    .executeScript({ target: { tabId: tabId }, func: fetchInPage, args: [BASE, path, init || {}] })
    .then(function (out) { return out && out[0] ? out[0].result : null; })
    .catch(function () { return null; });
}

/* ---------- POST helpers ---------- */
function postInit(bodyObj) {
  return {
    method: "POST",
    headers: { "content-type": "application/json", "accept": "application/json" },
    body: JSON.stringify(bodyObj)
  };
}
function getInit() { return { method: "GET", headers: { "accept": "application/json" } }; }

/* ---------- recherche JQL paginee, transport au choix ---------- */
// caller(path, init) -> Promise<{ok,status,text}>
function paginateSearch(caller, jql, fields) {
  var all = [];
  function nextPage(token, page) {
    var body = { jql: jql, maxResults: PAGE_SIZE, fields: fields || ["key"] };
    if (token) body.nextPageToken = token;
    return caller(SEARCH_PATH, postInit(body)).then(function (res) {
      var json = res && parse(res.text);
      if (!res || !res.ok || !json || !Array.isArray(json.issues)) {
        return { ok: false, res: res };
      }
      all = all.concat(json.issues);
      if (json.isLast || !json.nextPageToken || page + 1 >= MAX_PAGES) {
        return { ok: true, issues: all, truncated: !json.isLast && page + 1 >= MAX_PAGES };
      }
      return nextPage(json.nextPageToken, page + 1);
    });
  }
  return nextPage(null, 0);
}

function handleSearch(jql, fields) {
  // 1) direct
  return paginateSearch(swFetch, jql, fields).then(function (direct) {
    if (direct.ok) return { ok: true, source: "service_worker", issues: direct.issues, truncated: direct.truncated };
    // 2) onglet
    return findJiraTab().then(function (tab) {
      if (tab) {
        return paginateSearch(function (p, i) { return tabFetch(tab.id, p, i); }, jql, fields)
          .then(function (viaTab) {
            if (viaTab.ok)
              return { ok: true, source: "page_tab", issues: viaTab.issues, truncated: viaTab.truncated };
            var diag = classify(viaTab.res) || classify(direct.res) ||
              { kind: "network", message: "Échec via l'onglet Jira." };
            return { ok: false, source: "page_tab", error: diag };
          });
      }
      var d = classify(direct.res);
      if (d && d.kind === "session") return { ok: false, source: "service_worker", error: d };
      return { ok: false, source: "none",
        error: { kind: "no_tab", message: "Ouvre un onglet e-tf1.atlassian.net pour emprunter ta session." } };
    });
  });
}

/* ---------- GET simple (composants), meme strategie ---------- */
function handleGet(path) {
  return swFetch(path, getInit()).then(function (direct) {
    var json = direct && direct.ok && parse(direct.text);
    if (json) return { ok: true, source: "service_worker", json: json };
    return findJiraTab().then(function (tab) {
      if (tab) {
        return tabFetch(tab.id, path, getInit()).then(function (viaTab) {
          var j = viaTab && viaTab.ok && parse(viaTab.text);
          if (j) return { ok: true, source: "page_tab", json: j };
          var diag = classify(viaTab) || classify(direct) ||
            { kind: "network", message: "Échec via l'onglet Jira." };
          return { ok: false, source: "page_tab", error: diag };
        });
      }
      var d = classify(direct);
      if (d && d.kind === "session") return { ok: false, source: "service_worker", error: d };
      return { ok: false, source: "none",
        error: { kind: "no_tab", message: "Ouvre un onglet e-tf1.atlassian.net pour emprunter ta session." } };
    });
  });
}

/* ---------- ouverture de l'app pleine page ---------- */
var APP_URL = chrome.runtime.getURL("app.html");
chrome.action.onClicked.addListener(function () {
  chrome.tabs.query({ url: APP_URL }).then(function (tabs) {
    if (tabs && tabs.length) {
      chrome.tabs.update(tabs[0].id, { active: true });
      if (tabs[0].windowId !== undefined) chrome.windows.update(tabs[0].windowId, { focused: true });
    } else {
      chrome.tabs.create({ url: APP_URL });
    }
  });
});

/* ---------- routeur de messages ---------- */
chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (!msg) return;
  if (msg.type === "SEARCH" && typeof msg.jql === "string") {
    handleSearch(msg.jql, msg.fields)
      .then(sendResponse)
      .catch(function (e) { sendResponse({ ok: false, source: "none", error: { kind: "network", message: String(e) } }); });
    return true;
  }
  if (msg.type === "GET" && typeof msg.path === "string") {
    handleGet(msg.path)
      .then(sendResponse)
      .catch(function (e) { sendResponse({ ok: false, source: "none", error: { kind: "network", message: String(e) } }); });
    return true;
  }
});
