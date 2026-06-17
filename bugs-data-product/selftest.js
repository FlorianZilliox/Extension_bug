/* selftest.js — confronte core.js au reel (node selftest.js).
 * Le test fort : sur la fixture extraite de la vraie reponse Jira (mai-juin 2026,
 * projet DE), le calcul JS doit reproduire EXACTEMENT les chiffres obtenus
 * independamment en Python lors de l'investigation :
 *   9 bugs termines, distribution jours ouvres [0,1,1,1,2,3,4,4,18],
 *   moyenne 3.8 (arrondi), mediane 2, 9/56 = 16.1% de bugs.
 */
var core = require("./core.js");
var fs = require("fs");

var fails = 0;
function check(label, cond) {
  if (cond) console.log("  ok   " + label);
  else { console.log("  FAIL " + label); fails++; }
}
function approx(a, b, eps) { return Math.abs(a - b) <= (eps || 1e-9); }

console.log("1. businessDaysBetween (sans feries)");
var none = new Set();
check("lun->ven meme semaine = 4", core.businessDaysBetween("2026-06-15", "2026-06-19", none) === 4);
check("ven->lun = 1 (week-end saute)", core.businessDaysBetween("2026-06-19", "2026-06-22", none) === 1);
check("meme jour = 0", core.businessDaysBetween("2026-06-15", "2026-06-15", none) === 0);
check("ordre inverse tolere", core.businessDaysBetween("2026-06-22", "2026-06-19", none) === 1);

console.log("2. feries francais");
var h2026 = core.frenchHolidays(2026);
check("Ascension 2026 = 14 mai", h2026.has("2026-05-14"));
check("Lundi de Pentecote 2026 = 25 mai", h2026.has("2026-05-25"));
check("1er mai present", h2026.has("2026-05-01"));
// lun 11 mai 2026 -> ven 15 mai : 5 jours civils, mais jeu 14 (Ascension) ferie -> 4 ouvres
check("feries retranches dans l'intervalle", core.businessDaysBetween("2026-05-11", "2026-05-16", h2026) === 4);

console.log("3. mediane / moyenne");
check("mediane impair", core.median([0, 1, 1, 1, 2, 3, 4, 4, 18]) === 2);
check("mediane pair", core.median([1, 3]) === 2);
check("moyenne", approx(core.mean([0, 1, 1, 1, 2, 3, 4, 4, 18]), 34 / 9));
check("vide -> null", core.median([]) === null && core.mean([]) === null);

console.log("4. construction JQL (borne de fin exclusive = lendemain)");
var jc = core.buildCreatedJql({ projectKey: "DE", from: "2026-05-01", to: "2026-06-30" });
check("created borne haute = 2026-07-01", /created < "2026-07-01"/.test(jc));
check("created: tous types de bug", /issuetype in \("Bug", "Bug production", "Bug hors production"\)/.test(jc));
var jcl = core.buildClosedJql({ projectKey: "DSD", from: "2026-05-01", to: "2026-06-30", componentId: 11451 });
check("closed: status = Terminé (Refusé exclu)", /status = "Terminé"/.test(jcl));
check("closed: filtre statusCategoryChangedDate", /statusCategoryChangedDate >= "2026-05-01"/.test(jcl));
check("closed: composant par id numerique", /component = 11451/.test(jcl));
check("closed: bugs + story", /issuetype in \("Bug", "Bug production", "Bug hors production", "Story"\)/.test(jcl));

console.log("4b. classification : Bug production compte comme bug (projets DSD/ENG)");
var mp = core.computeMetrics([], [
  { type: "Bug production", created: "2026-06-01", closed: "2026-06-02" },
  { type: "Bug hors production", created: "2026-06-01", closed: "2026-06-01" },
  { type: "Story", created: "2026-06-01", closed: "2026-06-03" }
], new Set());
check("2 bugs (prod + hors prod)", mp.closedBug === 2);
check("1 story", mp.closedStory === 1);
check("ratio 2/3 = 66.7%", Math.round(mp.bugRatioPct * 10) / 10 === 66.7);

console.log("5. CONFRONTATION REEL — fixture Jira mai-juin 2026, projet DE");
var fixture = JSON.parse(fs.readFileSync(__dirname + "/fixture_real.json", "utf8"))
  .map(function (i) { return { type: i.issuetype, created: i.created, closed: i.closed }; });
// La fixture vient de la requete "fermes dans la periode" (Bug+Story). On la passe
// telle quelle comme closedIssues. Comptage week-end seul pour matcher la ref Python.
var m = core.computeMetrics([], fixture, new Set());
check("9 bugs termines", m.closedBug === 9);
check("47 stories terminees", m.closedStory === 47);
check("56 termines au total", m.closedTotal === 56);
check("distribution = [0,1,1,1,2,3,4,4,18]",
  JSON.stringify(m.distribution) === JSON.stringify([0, 1, 1, 1, 2, 3, 4, 4, 18]));
check("MTTR median = 2 j ouvres", m.mttrMedian === 2);
check("MTTR moyen ~ 3.8 j ouvres", approx(Math.round(m.mttrMean * 10) / 10, 3.8, 1e-9));
check("% bugs sur termines = 16.1%", approx(Math.round(m.bugRatioPct * 10) / 10, 16.1, 1e-9));

console.log("6. La prise en compte des feries change bien le resultat");
// Avec feries FR, l'outlier DE-582 (cree 2026-05-05, ferme 2026-05-29) perd
// 3 feries en semaine (8 mai, 14 mai, 25 mai) : 18 -> 15.
var hol = core.holidaysForRange("2026-05-01", "2026-06-30");
var mh = core.computeMetrics([], fixture, hol);
check("outlier 18 -> 15 avec feries", mh.distribution[mh.distribution.length - 1] === 15);
check("mediane inchangee (2)", mh.mttrMedian === 2);

console.log("");
if (fails === 0) console.log("TOUS LES TESTS PASSENT");
else { console.log(fails + " test(s) en echec"); process.exit(1); }
