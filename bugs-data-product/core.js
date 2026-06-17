/*
 * core.js — logique pure, sans DOM ni reseau, donc testable hors navigateur.
 * Charge par app.html (expose window.MetricsCore) et par selftest.js (module.exports).
 *
 * Decisions calees sur le reel du projet DE (voir investigation) :
 *  - DE ne renseigne JAMAIS resolutiondate. La date de fermeture exploitable est
 *    statuscategorychangedate : passage du ticket en categorie "done".
 *  - On ne compte comme ferme que le statut "Termine" : la categorie "done" inclut
 *    aussi "Refuse", qu'on exclut (filtre positif status = "Termine").
 *  - Delai en jours ouvres = jours hors week-end et hors feries francais,
 *    sur l'intervalle [creation, fermeture) : ouvert et ferme le meme jour = 0 jour.
 */
(function (root) {
  "use strict";

  // Types reels observes sur l'instance. Certains projets (DSD, ENG) n'ont pas de
  // type "Bug" simple mais "Bug production" / "Bug hors production" : on couvre les
  // trois pour ne pas renvoyer 0 a tort. Tous les projets vises ont "Story".
  var BUG_TYPES = ["Bug", "Bug production", "Bug hors production"];
  var STORY_TYPES = ["Story"];
  function isBug(t) { return BUG_TYPES.indexOf(t) !== -1; }
  function isStory(t) { return STORY_TYPES.indexOf(t) !== -1; }

  // Cloture : la categorie "Done" englobe "Termine" ET "Refuse". On ne garde que
  // les vrais "Termine" (filtre positif), ce qui exclut "Refuse" et tout autre
  // statut "done" qui apparaitrait. Verifie sur le reel : seul "Termine" est un
  // statut de completion legitime sur les 6 projets vises.
  var DONE_STATUS = "Terminé";

  /* ---------- dates calendaires (on travaille sur la partie YYYY-MM-DD) ---------- */
  // Les timestamps Jira portent l'offset local (+0200 a Paris). On prend la date
  // telle qu'affichee a l'utilisateur, donc les 10 premiers caracteres suffisent.
  function ymd(iso) { return String(iso || "").slice(0, 10); }

  function utc(dateStr) { return new Date(dateStr + "T00:00:00Z"); }
  function addDays(d, n) { var x = new Date(d.getTime()); x.setUTCDate(x.getUTCDate() + n); return x; }
  function key(d) { return d.toISOString().slice(0, 10); }
  function nextDay(iso) { return key(addDays(utc(ymd(iso)), 1)); }

  /* ---------- feries francais ---------- */
  // Dimanche de Paques (algorithme gregorien anonyme).
  function easterSunday(year) {
    var a = year % 19, b = Math.floor(year / 100), c = year % 100,
        d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25),
        g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30,
        i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7,
        m = Math.floor((a + 11 * h + 22 * l) / 451),
        month = Math.floor((h + l - 7 * m + 114) / 31),
        day = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(Date.UTC(year, month - 1, day));
  }

  function frenchHolidays(year) {
    var s = new Set();
    ["01-01", "05-01", "05-08", "07-14", "08-15", "11-01", "11-11", "12-25"]
      .forEach(function (md) { s.add(year + "-" + md); });
    var easter = easterSunday(year);
    [1, 39, 50].forEach(function (off) { s.add(key(addDays(easter, off))); }); // Paques+1, Ascension, Pentecote+1
    return s;
  }

  function holidaysForRange(fromIso, toIso) {
    var y1 = parseInt(ymd(fromIso).slice(0, 4), 10);
    var y2 = parseInt(ymd(toIso).slice(0, 4), 10);
    var s = new Set();
    for (var y = y1; y <= y2; y++) frenchHolidays(y).forEach(function (k) { s.add(k); });
    return s;
  }

  // Jours ouvres ecoules sur [aIso, bIso) : hors week-end, hors feries (set fourni).
  function businessDaysBetween(aIso, bIso, holidays) {
    var a = ymd(aIso), b = ymd(bIso);
    if (b < a) { var t = a; a = b; b = t; }
    var d = utc(a), end = utc(b), n = 0;
    while (d < end) {
      var wd = d.getUTCDay(); // 0 dim ... 6 sam
      if (wd !== 0 && wd !== 6 && !(holidays && holidays.has(key(d)))) n++;
      d = addDays(d, 1);
    }
    return n;
  }

  /* ---------- statistiques ---------- */
  function mean(arr) {
    if (!arr.length) return null;
    return arr.reduce(function (s, x) { return s + x; }, 0) / arr.length;
  }
  function median(arr) {
    if (!arr.length) return null;
    var a = arr.slice().sort(function (x, y) { return x - y; });
    var n = a.length, m = n >> 1;
    return n % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }

  /* ---------- normalisation d'une issue brute Jira ---------- */
  function normIssue(raw) {
    var f = (raw && raw.fields) || {};
    return {
      key: raw && raw.key,
      type: f.issuetype && f.issuetype.name,
      created: f.created,
      closed: f.statuscategorychangedate,
      components: (f.components || []).map(function (c) { return c.name; })
    };
  }

  /* ---------- agregation des metriques ----------
   * createdBugs : issues normalisees = bugs crees dans la periode.
   * closedIssues : issues normalisees = Bug+Story passes en done dans la periode.
   * holidays : Set de "YYYY-MM-DD" (vide = comptage week-end uniquement).
   */
  function computeMetrics(createdBugs, closedIssues, holidays) {
    var closedBugs = closedIssues.filter(function (i) { return isBug(i.type); });
    var closedStories = closedIssues.filter(function (i) { return isStory(i.type); });
    var durs = closedBugs.map(function (i) { return businessDaysBetween(i.created, i.closed, holidays); });
    var total = closedBugs.length + closedStories.length;
    return {
      createdCount: createdBugs.length,
      mttrN: closedBugs.length,
      mttrMean: mean(durs),
      mttrMedian: median(durs),
      distribution: durs.slice().sort(function (a, b) { return a - b; }),
      closedBug: closedBugs.length,
      closedStory: closedStories.length,
      closedTotal: total,
      bugRatioPct: total ? (closedBugs.length / total * 100) : null
    };
  }

  /* ---------- construction des JQL ---------- */
  function jqlEscape(s) { return String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"'); }
  function quote(s) { return '"' + jqlEscape(s) + '"'; }
  function typesClause(names) {
    return "issuetype in (" + names.map(quote).join(", ") + ")";
  }

  // Filtre composant : on prefere l'id numerique (robuste : pas d'echappement,
  // immunise contre les caracteres invisibles vus dans certains noms, ex "Graph:ID").
  function componentClause(o) {
    if (o.componentId) return "component = " + Number(o.componentId);
    if (o.componentName) return 'component = "' + jqlEscape(o.componentName) + '"';
    return null;
  }

  function buildCreatedJql(o) {
    var p = ['project = "' + jqlEscape(o.projectKey) + '"', typesClause(BUG_TYPES),
             'created >= "' + ymd(o.from) + '"', 'created < "' + nextDay(o.to) + '"'];
    var c = componentClause(o); if (c) p.push(c);
    return p.join(" AND ") + " ORDER BY created DESC";
  }

  function buildClosedJql(o) {
    var p = ['project = "' + jqlEscape(o.projectKey) + '"', typesClause(BUG_TYPES.concat(STORY_TYPES)),
             'status = "' + jqlEscape(DONE_STATUS) + '"',
             'statusCategoryChangedDate >= "' + ymd(o.from) + '"',
             'statusCategoryChangedDate < "' + nextDay(o.to) + '"'];
    var c = componentClause(o); if (c) p.push(c);
    return p.join(" AND ") + " ORDER BY statusCategoryChangedDate DESC";
  }

  var api = {
    BUG_TYPES: BUG_TYPES, STORY_TYPES: STORY_TYPES, isBug: isBug, isStory: isStory,
    ymd: ymd, nextDay: nextDay,
    easterSunday: easterSunday, frenchHolidays: frenchHolidays, holidaysForRange: holidaysForRange,
    businessDaysBetween: businessDaysBetween,
    mean: mean, median: median,
    normIssue: normIssue, computeMetrics: computeMetrics,
    buildCreatedJql: buildCreatedJql, buildClosedJql: buildClosedJql
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.MetricsCore = api;
})(typeof window !== "undefined" ? window : this);
