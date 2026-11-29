(function (root) {
  "use strict";

  const core = typeof module === "object" && module.exports
    ? require("./statistics-overview-core.js") : root.LifesavingStatisticsOverviewCore;
  const points = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 6 });
  const pointsText = value => Number.isFinite(value) ? points.format(value) : "–";
  const dateText = date => /^\d{4}-\d{2}-\d{2}$/.test(date) ? date.split("-").reverse().join(".") : "–";
  const phaseOrder = row => row.round ?? 4;

  function groupCompetitions(rows, metadata) {
    const byCompetition = new Map();
    for (const row of rows) {
      if (!byCompetition.has(row.competitionId)) byCompetition.set(row.competitionId, []);
      byCompetition.get(row.competitionId).push(row);
    }
    return [...byCompetition].map(([id, results]) => {
      results.sort((a, b) => phaseOrder(a) - phaseOrder(b));
      const event = metadata.get(id) ?? {};
      const { overall, phaseCount } = core.groups(results);
      const total = results.findLast(row => core.classificationKind(row.classification) !== "single" &&
        (Number.isFinite(row.overallPoints) || Number.isFinite(row.place) || row.rankingStatus));
      return {
        id, name: event.name || event.fullName || "Wettkampf", date: event.date || "", results, total,
        ageGroup: (total ?? results.at(-1)).ageGroup || "–",
        rankStatus: total ? overall.get(total.athleteId) : null,
        phaseCount: Math.max(phaseCount, event.phaseCount ?? 0),
      };
    }).sort((a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name, "de") || a.id.localeCompare(b.id));
  }

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function tableWithColumns(className, columns) {
    const table = element("table", null, className);
    const header = table.createTHead().insertRow();
    for (const [label, compact = label] of columns) {
      const cell = element("th", label);
      cell.scope = "col";
      if (label !== compact) {
        cell.setAttribute("aria-label", label);
        cell.replaceChildren(element("span", label, "profile-header-wide"), element("span", compact, "profile-header-compact"));
      }
      header.append(cell);
    }
    return table;
  }

  function disciplineTable(result, names, label) {
    const entries = Object.entries(result.disciplines ?? {});
    if (!entries.length) return element("p", "Für diese Phase sind keine Disziplinergebnisse gespeichert.");
    const table = tableWithColumns("profile-discipline-table", [["Disziplin"], ["Platz"], ["Zeit"], ["Punkte"], ["Strafcode"], ["Strafe"]]);
    const body = table.createTBody();
    entries.sort(([a], [b]) => (names.get(a)?.sortOrder ?? 99) - (names.get(b)?.sortOrder ?? 99) || a.localeCompare(b));
    for (const [id, entry] of entries) {
      const row = body.insertRow();
      const name = element("th", names.get(id)?.name || id);
      name.scope = "row";
      row.append(name, ...[
        core.placing(entry.place, entry.rankingStatus), core.timeText(entry.timeMs), pointsText(entry.points),
        entry.faultCode || "–", core.penalties(entry, pointsText),
      ].map(value => element("td", value)));
    }
    const region = element("div", null, "profile-discipline-scroll");
    region.tabIndex = 0;
    region.setAttribute("role", "region");
    region.setAttribute("aria-label", `Disziplinergebnisse ${label}`);
    region.append(table);
    return region;
  }

  function create({ panel, getDatabase, isCurrentUser }) {
    const output = panel.querySelector("[data-profile-results]");
    let user = null, revision = 0, saved = null;

    function showMessage(message, container = output) {
      const status = element("p", message, "profile-results-status");
      status.setAttribute("role", "status");
      container.replaceChildren(status);
    }

    function showRetry(message, retry, container = output) {
      showMessage(message, container);
      const button = element("button", "Erneut laden", "button button-secondary");
      button.type = "button";
      button.addEventListener("click", retry);
      container.append(button);
    }

    async function loadCompetitions(db, athleteId, current) {
      const rows = [];
      const query = db.collection("statsResults").where("athleteId", "==", athleteId).limit(50);
      let cursor;
      for (;;) {
        const page = await (cursor ? query.startAfter(cursor) : query).get({ source: "server" });
        if (!current()) return null;
        rows.push(...page.docs.map(doc => doc.data()));
        if (page.docs.length < 50) break;
        cursor = page.docs.at(-1);
      }
      const ids = [...new Set(rows.map(row => row.competitionId))];
      const metadata = new Map();
      for (let offset = 0; offset < ids.length; offset += 20) {
        const snapshots = await Promise.all(ids.slice(offset, offset + 20).map(id => db.collection("statsCompetitions").doc(id).get({ source: "server" })));
        if (!current()) return null;
        snapshots.forEach(doc => metadata.set(doc.id, doc.data()));
      }
      return { athleteId, competitions: groupCompetitions(rows, metadata), disciplines: new Map() };
    }

    function renderCompetitions(db, data, current) {
      if (!data.competitions.length) {
        showMessage("Für dich sind noch keine Wettkampfergebnisse im Archiv gespeichert.");
        return;
      }
      const table = tableWithColumns("profile-competition-table", [["Datum"], ["Wettkampf"], ["Altersklasse", "AK"],
        ["Gesamtplatz", "Platz"], ["Mehrkampfpunkte", "Punkte"]]);
      const body = table.createTBody();
      for (const event of data.competitions) {
        const row = body.insertRow();
        const detail = body.insertRow();
        detail.hidden = true;
        const toggle = element("button", event.name, "profile-competition-toggle");
        const detailId = `profile-result-${event.id}`;
        toggle.type = "button";
        toggle.setAttribute("aria-expanded", "false");
        toggle.setAttribute("aria-controls", detailId);
        const title = element("th");
        title.scope = "row";
        title.append(toggle);
        const rank = element("td", event.total ? core.placing(event.total.place, event.rankStatus) : "–");
        if (event.total?.round && event.total.round < event.phaseCount) {
          rank.append(element("small", core.phaseLabel(event.total.round, event.phaseCount)));
        }
        row.append(element("td", dateText(event.date)), title, element("td", event.ageGroup), rank,
          element("td", pointsText(event.total?.overallPoints)));
        const cell = detail.insertCell();
        cell.colSpan = 5;
        cell.className = "profile-competition-detail";
        cell.id = detailId;
        let loaded = false, busy = false;

        async function loadDetails() {
          if (loaded || busy || !current()) return;
          busy = true;
          showMessage("Disziplinen werden geladen …", cell);
          try {
            const ids = [...new Set(event.results.flatMap(result => Object.keys(result.disciplines ?? {})))];
            const lookups = await Promise.all(ids.map(id => {
              if (!data.disciplines.has(id)) {
                data.disciplines.set(id, db.collection("statsDisciplines").doc(id).get({ source: "server" })
                  .then(doc => doc.data()).catch(error => { data.disciplines.delete(id); throw error; }));
              }
              return data.disciplines.get(id);
            }));
            if (!current()) return;
            const names = new Map(ids.map((id, index) => [id, lookups[index]]));
            cell.replaceChildren();
            for (const result of event.results) {
              const phase = core.phaseLabel(result.round, event.phaseCount);
              if (event.results.length > 1 || event.phaseCount > 1) cell.append(element("h3", phase));
              cell.append(disciplineTable(result, names, `${event.name} ${phase}`));
            }
            loaded = true;
          } catch {
            if (current()) showRetry("Die Disziplinen konnten nicht geladen werden.", loadDetails, cell);
          } finally { busy = false; }
        }

        toggle.addEventListener("click", () => {
          detail.hidden = !detail.hidden;
          toggle.setAttribute("aria-expanded", String(!detail.hidden));
          if (!detail.hidden) loadDetails();
        });
      }
      output.replaceChildren(table);
    }

    async function show() {
      if (!user || panel.hidden) return;
      const owner = user, token = ++revision;
      const current = () => token === revision && !panel.hidden && isCurrentUser(owner);
      showMessage("Deine Wettkämpfe werden geladen …");
      try {
        const db = getDatabase();
        const profile = await db.collection("users").doc(owner.uid).get({ source: "server" });
        if (!current()) return;
        const athleteId = root.LifesavingPersonLinks.archiveAthleteId(profile.data());
        if (!athleteId) {
          saved = null;
          showMessage("Dein Konto ist noch keiner Person im Wettkampfarchiv zugeordnet. Ein Admin kann es verknüpfen.");
          return;
        }
        const results = saved?.athleteId === athleteId ? saved : await loadCompetitions(db, athleteId, current);
        if (!current()) return;
        saved = results;
        renderCompetitions(db, saved, current);
      } catch {
        if (current()) showRetry("Deine Wettkämpfe konnten nicht geladen werden.", show);
      }
    }

    new MutationObserver(() => {
      if (panel.hidden) { revision++; output.replaceChildren(); }
      else show();
    }).observe(panel, { attributes: true, attributeFilter: ["hidden"] });

    return { setUser(next) {
      revision++;
      saved = null;
      user = next;
      output.replaceChildren();
      if (user) show();
    } };
  }

  const api = Object.freeze({ create, groupCompetitions });
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.LifesavingMemberProfileResults = api;
})(globalThis);
