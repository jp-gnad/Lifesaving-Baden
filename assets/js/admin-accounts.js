(function (root) {
  "use strict";

  // UI and administration only. Authorization remains enforced by firestore.rules.
  function create(dependencies) {
    const {
      updateAdminAccountCardRole, setAdminAccountRoleAppearance, clearUserDocCache, formatBirthDate, formatFullName, formatProfileFieldValue, formatSortableName, getAccountRole, getNameDetailsFromData, getLinkRequestIdentityHint, hasOpenLinkIssue, hasPendingLinkRequest, isCurrentUser, isPersonLinked, normalizeDlrgBranchName, requireCurrentUser, setAdminAccountMessage, translateFirestoreError, writeUserDocCache
    } = dependencies;

    function getTimestampMillis(value) {
      if (!value) {
        return 0;
      }

      if (typeof value.toMillis === "function") {
        return value.toMillis();
      }

      if (typeof value.toDate === "function") {
        return value.toDate().getTime();
      }

      if (value instanceof Date) {
        return value.getTime();
      }

      const parsed = Date.parse(value);
      return Number.isNaN(parsed) ? 0 : parsed;
    }

    function getAdminRequestTimestamp(data) {
      return getTimestampMillis(data?.personLinkRequest?.requestedAt);
    }


    function getShortBirthYear(value) {
      if (!value) {
        return "--";
      }

      if (typeof value.toDate === "function") {
        return String(value.toDate().getFullYear()).slice(-2);
      }

      if (value instanceof Date && !Number.isNaN(value.getTime())) {
        return String(value.getFullYear()).slice(-2);
      }

      const text = String(value).trim();
      const yearMatch = text.match(/^(\d{4})/);

      if (yearMatch) {
        return yearMatch[1].slice(-2);
      }

      const parsed = new Date(text);

      if (!Number.isNaN(parsed.getTime())) {
        return String(parsed.getFullYear()).slice(-2);
      }

      return "--";
    }

    function getAdminAccountBirthYear(data) {
      return getShortBirthYear(data?.birthDate);
    }

    function appendAdminRequestDetail(list, label, value) {
      if (!value) {
        return;
      }

      const term = document.createElement("dt");
      const description = document.createElement("dd");

      term.textContent = label;
      description.textContent = value;
      list.append(term, description);
    }

    function getAdminAccountControls() {
      return {
        panel: document.querySelector("[data-admin-accounts]"),
        list: document.querySelector("[data-admin-account-list]"),
        summary: document.querySelector("[data-admin-account-summary]"),
        refreshButton: document.querySelector("[data-admin-accounts-refresh]")
      };
    }

    function setAdminAccountSummary(text) {
      const { summary } = getAdminAccountControls();

      if (summary) {
        summary.textContent = text;
      }
      const label = document.querySelector("[data-admin-account-count-label]");
      if (label) label.textContent = text === "1" ? "Konto" : "Konten";
    }

    function getAdminAccountName(data) {
      return formatSortableName(data) || data?.personLinkRequest?.accountName || data?.email || "Unbenanntes Konto";
    }

    function getAdminAccountBranch(data) {
      return normalizeDlrgBranchName(data?.dlrgBranch);
    }

    function getAdminAccountRoleValue(data) {
      return getAccountRole(data, {}).value;
    }

    function getAdminAccountRoleLabel(value) {
      return getAccountRole({ role: value }, {}).label;
    }

    function getAdminAccountFilters() {
      return {
        role: document.querySelector("[data-admin-account-role-filter]")?.value || "",
        status: document.querySelector("[data-admin-account-status-filter]")?.value || "",
        terms: window.LifesavingAdminAccountPages.terms(document.querySelector("[data-admin-account-search]")?.value),
      };
    }

    function matchesAdminAccount(filters, data, role) {
      const { isNew, hasRequest } = window.LifesavingAccountNotifications.state(data);
      const linked = window.LifesavingPersonLinks.linkedPerson(data);
      const request = data.personLinkRequest;
      const search = [getAdminAccountName(data), data.firstName, data.lastName, data.displayName, data.email, data.googleEmail,
        getAdminAccountBranch(data), request?.firstName, request?.lastName, request?.accountEmail, data.personLinkIssue?.accountEmail,
        linked?.id, linked?.name, linked?.birthYear, linked ? String(linked.birthYear).slice(-2) : "", linked?.organization,
        window.LifesavingPersonLinks.archiveAthleteId(data),
        getAdminAccountRoleLabel(role)].join(" ");
      return window.LifesavingAdminAccountPages.matches(filters, { role, isNew, hasRequest, linked: isPersonLinked(data), search });
    }

    function getAdminAttentionTimestamp(data) {
      return getAdminRequestTimestamp(data) || getTimestampMillis(data?.createdAt);
    }

    function getAdminAccountSortRank(item) {
      return window.LifesavingAdminAccountPages.rank(item.role, window.LifesavingAccountNotifications.state(item.data));
    }

    function getAdminAccountCardSortData(card) {
      return {
        rank: window.LifesavingAdminAccountPages.rank(
          card?.dataset.accountRoleValue || "standard",
          { isNew: card?.dataset.newAccount === "true", hasRequest: card?.dataset.hasPendingRequest === "true" }
        ),
        name: card?.dataset.accountName || ""
      };
    }

    function reorderAdminAccountCard(card) {
      const list = card?.parentElement;

      if (!card || !list) {
        return;
      }

      const current = getAdminAccountCardSortData(card);
      const target = Array.from(list.querySelectorAll("[data-admin-account-card]"))
        .find((otherCard) => {
          if (otherCard === card) {
            return false;
          }

          const other = getAdminAccountCardSortData(otherCard);

          if (current.rank !== other.rank) {
            return current.rank < other.rank;
          }

          return current.name.localeCompare(other.name, "de", { sensitivity: "base" }) < 0;
        });

      list.insertBefore(card, target || null);
    }

    function createAdminAccountRoleSelect(item) {
      const data = item.data || {};
      const roleValue = getAdminAccountRoleValue(data);
      if (roleValue === "admin") return null;
      const control = document.createElement("select");

      control.className = "admin-role-control";
      setAdminAccountRoleAppearance(control, roleValue);

      control.dataset.adminAccountRole = "";
      control.dataset.previousValue = roleValue;

      [
        { value: "organizer", label: "Organisator" },
        { value: "trainer", label: "Trainer" },
        { value: "athlete", label: "Sportler" },
        { value: "standard", label: "Standard" }
      ].forEach((role) => {
        const option = document.createElement("option");

        option.value = role.value;
        option.textContent = role.label;
        control.append(option);
      });

      control.value = roleValue;
      return control;
    }

    function createAdminAccountRoleDisplay(roleValue) {
      const display = document.createElement("span");

      display.className = "admin-role-display";
      display.dataset.adminAccountRoleDisplay = "";
      display.textContent = getAdminAccountRoleLabel(roleValue);
      setAdminAccountRoleAppearance(display, roleValue);

      return display;
    }

    function formatPersonNameWithYear(name, birthYear) {
      return `${name} (${String(birthYear).slice(-2).padStart(2, "0")})`;
    }

    function formatLinkedPerson(person) {
      return person ? `${formatPersonNameWithYear(person.name, person.birthYear)} · ${person.organization || "Keine Gliederung"}` : "Nicht verknüpft";
    }

    function formatArchiveAthlete(data) {
      const suffix = data.discriminator ? ` (${data.discriminator})` : "";
      const gender = data.gender === "w" ? "weiblich" : "männlich";
      return `${data.lastName}, ${data.firstName}${suffix} · ${data.birthYear} · ${gender}`;
    }

    function archiveNameSpellings(name) {
      const lower = name.toLocaleLowerCase("de");
      const capitalized = lower.replace(/(^|[ -])\p{L}/gu, text => text.toLocaleUpperCase("de"));
      return [...new Set([name, capitalized, lower])];
    }

    function showArchiveAthlete(id, label, updateAccessibleName) {
      const owner = accountOwner, pages = accountPages;
      const update = (text) => {
        if (pages !== accountPages || !isCurrentUser(owner) || !label.isConnected) return;
        label.textContent = text;
        updateAccessibleName();
      };
      adminSearchCache.read(`athlete:${id}`, () => window.firebase.firestore().collection("statsAthletes")
        .doc(id).get({ source: "server" }))
        .then(doc => {
          if (!doc.exists) { update("Archivathlet fehlt"); return; }
          const { firstName, lastName, discriminator, birthYear } = doc.data();
          const suffix = discriminator ? ` (${discriminator})` : "";
          update(formatPersonNameWithYear(`${firstName} ${lastName}${suffix}`, birthYear));
        })
        .catch(() => update("Archivathlet konnte nicht geladen werden"));
    }

    function setAdminAccountRoleDisplay(card, roleValue) {
      const display = card?.querySelector("[data-admin-account-role-display]");
      const select = card?.querySelector("[data-admin-account-role]");

      if (display) {
        display.textContent = getAdminAccountRoleLabel(roleValue);
        setAdminAccountRoleAppearance(display, roleValue);
      }

      if (select) {
        select.value = roleValue;
        select.dataset.previousValue = roleValue;
        setAdminAccountRoleAppearance(select, roleValue);
      }
    }

    function setAdminAccountEditMode(card, shouldOpen, { restoreFocus = true } = {}) {
      if (!card) return;
      card.classList.toggle("is-editing", shouldOpen);
      const summary = card.querySelector("[data-admin-account-edit]");
      const editor = card.querySelector("[data-admin-account-editor]");
      summary?.setAttribute("aria-expanded", String(shouldOpen));
      if (editor) editor.hidden = !shouldOpen;
      if (!shouldOpen && restoreFocus) summary?.focus();
    }

    function resetAdminAccountEditValues(card) {
      const select = card?.querySelector("[data-admin-account-role]");
      if (select) select.value = card.dataset.accountRoleValue || "standard";
    }

    let adminPersonSearch = null;
    let adminPersonSearchSequence = 0;
    let adminPersonSearchTimer;

    function openAdminPersonSearch(auth, card) {
      const dialog = document.querySelector("[data-admin-person-dialog]");
      if (!dialog || !card || !auth.currentUser) return;
      window.clearTimeout(adminPersonSearchTimer);
      adminPersonSearchSequence += 1;
      adminPersonSearch = { user: auth.currentUser, uid: card.dataset.targetUid, selected: null, busy: false };
      dialog.querySelector("[data-admin-person-email]").textContent = card.dataset.accountEmail;
      dialog.querySelector("[data-admin-person-search]").value = "";
      dialog.querySelector("[data-admin-person-note]").textContent = "Nachname oder Nachname, Vorname eingeben.";
      dialog.querySelector("[data-admin-person-results]").replaceChildren();
      dialog.querySelector("[data-admin-person-selection]").hidden = true;
      dialog.querySelector("[data-admin-person-confirm]").disabled = true;
      if (!dialog.open) dialog.showModal();
      dialog.querySelector("[data-admin-person-search]").focus();
    }

    function initAdminPersonSearch(auth) {
      const dialog = document.querySelector("[data-admin-person-dialog]");
      if (!dialog || dialog.dataset.listenerAttached) return;
      dialog.dataset.listenerAttached = "true";
      const search = dialog.querySelector("[data-admin-person-search]");
      const note = dialog.querySelector("[data-admin-person-note]");
      const results = dialog.querySelector("[data-admin-person-results]");
      const selection = dialog.querySelector("[data-admin-person-selection]");
      const confirm = dialog.querySelector("[data-admin-person-confirm]");
      const active = (state, sequence) => dialog.open && adminPersonSearch === state
        && isCurrentUser(state?.user) && sequence === adminPersonSearchSequence;
      const close = () => { if (!adminPersonSearch?.busy) dialog.close(); };
      dialog.querySelectorAll("[data-admin-person-close]").forEach((button) => button.addEventListener("click", close));
      dialog.addEventListener("cancel", (event) => { if (adminPersonSearch?.busy) event.preventDefault(); });
      dialog.addEventListener("close", () => {
        if (dialog.open) return;
        window.clearTimeout(adminPersonSearchTimer);
        adminPersonSearchSequence += 1;
        adminPersonSearch = null;
      });
      search.addEventListener("input", () => {
        window.clearTimeout(adminPersonSearchTimer);
        const state = adminPersonSearch;
        if (!state || state.busy) return;
        const sequence = ++adminPersonSearchSequence;
        state.selected = null;
        selection.hidden = true;
        confirm.disabled = true;
        results.replaceChildren();
        const prefix = search.value.normalize("NFC").trim().replace(/\s+/gu, " ");
        const [lastName, firstName] = prefix.split(",", 2).map(name => name.trim());
        note.textContent = lastName ? "Suche im Wettkampfarchiv …" : "Nachname oder Nachname, Vorname eingeben.";
        if (!lastName) return;
        adminPersonSearchTimer = window.setTimeout(async () => {
          try {
            const read = async () => {
              const db = window.firebase.firestore();
              const athletes = db.collection("statsAthletes");
              const query = firstName ? athletes.where("lastName", "in", archiveNameSpellings(lastName)).orderBy("firstName")
                : athletes.orderBy("lastName");
              const pages = await Promise.all(archiveNameSpellings(firstName || lastName)
                .map(name => query.startAt(name).endAt(`${name}\uf8ff`).limit(10).get({ source: "server" })));
              requireCurrentUser(state.user);
              const found = new Map(pages.flatMap(page => page.docs.map(doc => [doc.id, formatArchiveAthlete(doc.data())])));
              const matches = [...found].sort(([, a], [, b]) => a.localeCompare(b, "de")).slice(0, 10);
              const ids = matches.map(([id]) => id);
              const links = ids.length ? await db.collection("statsAthleteAccountLinks")
                .where(window.firebase.firestore.FieldPath.documentId(), "in", ids).limit(10).get({ source: "server" }) : { docs: [] };
              return { matches, links };
            };
            const found = await (adminSearchCache ? adminSearchCache.read(`search:${prefix}`, read) : read());
            if (!active(state, sequence)) return;
            const { matches, links } = found;
            const owners = new Map(links.docs.map(link => [link.id, link.data().uid]));
            note.textContent = matches.length ? (matches.length === 10 ? "Bis zu 10 Treffer. Suche bei Bedarf nach Nachname, Vorname." : "Athlet auswählen.") : "Keine Person im Wettkampfarchiv gefunden.";
            results.replaceChildren(...matches.map(([id, name]) => {
              const button = document.createElement("button");
              button.type = "button";
              button.className = "admin-person-candidate";
              button.disabled = owners.has(id) && owners.get(id) !== state.uid;
              button.dataset.occupied = String(button.disabled);
              button.textContent = name + (button.disabled ? " · Bereits mit einem anderen Konto verknüpft" : "");
              button.addEventListener("click", () => {
                if (!active(state, sequence) || state.busy) return;
                state.selected = id;
                results.querySelectorAll("button").forEach((item) => item.setAttribute("aria-pressed", String(item === button)));
                selection.textContent = `Ausgewählt: ${name}`;
                selection.hidden = false;
                confirm.disabled = false;
              });
              button.setAttribute("aria-pressed", "false");
              return button;
            }));
          } catch (error) {
            if (active(state, sequence)) note.textContent = `Suche fehlgeschlagen. ${translateFirestoreError(error)}`;
          }
        }, 220);
      });
      confirm.addEventListener("click", async () => {
        const state = adminPersonSearch;
        if (!state?.selected || state.busy || !isCurrentUser(state.user)) return;
        state.busy = true;
        dialog.querySelectorAll("button, input").forEach((item) => { item.disabled = true; });
        note.textContent = "Verknüpfung wird gespeichert …";
        let saved = false;
        try {
          await window.LifesavingPersonLinks.commitArchive(window.firebase.firestore(), state.uid, state.selected,
            window.firebase.firestore.FieldValue, () => requireCurrentUser(state.user));
          requireCurrentUser(state.user);
          if (state.uid === state.user.uid) clearUserDocCache(state.uid);
          saved = true;
        } catch (error) { note.textContent = translateFirestoreError(error); }
        finally {
          state.busy = false;
          dialog.querySelectorAll("button, input").forEach((item) => { item.disabled = false; });
          results.querySelectorAll("button").forEach((item) => {
            item.disabled = item.dataset.occupied === "true";
          });
        }
        if (saved) {
          dialog.close();
          await refreshAdminAccount(auth, state.uid);
          setAdminAccountMessage("Konto mit dem ausgewählten Archivathleten verknüpft.", true);
        }
      });
    }

    async function unlinkAdminPerson(auth, button) {
      const user = auth.currentUser;
      const card = button.closest("[data-admin-account-card]");
      const archive = button.dataset.adminAccountUnlink === "archive";
      const label = archive ? "Archiv-Verknüpfung" : "Bisherige Personenverknüpfung";
      if (!user || !card || !window.confirm(`${label} für ${card.dataset.accountEmail} aufheben?`)) return;
      try {
        button.disabled = true;
        const links = window.LifesavingPersonLinks, db = window.firebase.firestore(), fields = window.firebase.firestore.FieldValue;
        const checkSession = () => requireCurrentUser(user);
        if (archive) await links.commitArchive(db, card.dataset.targetUid, null, fields, checkSession);
        else await links.commit(db, card.dataset.targetUid, null, user, fields, checkSession);
        requireCurrentUser(user);
        if (card.dataset.targetUid === user.uid) clearUserDocCache(user.uid);
        await refreshAdminAccount(auth, card.dataset.targetUid);
        setAdminAccountMessage("Verknüpfung aufgehoben.", true);
      } catch (error) { setAdminAccountMessage(translateFirestoreError(error), false); }
      finally { button.disabled = false; }
    }

    function createAdminAccountCard(item) {
      const pending = pendingReviews.get(item.uid);
      const data = pending?.pages === accountPages && pending?.actorUid === accountOwner?.uid
        ? { ...item.data, adminReviewPending: false } : item.data || {};
      const request = data.personLinkRequest || {};
      const issue = data.personLinkIssue || {};
      const linkedPerson = window.LifesavingPersonLinks.linkedPerson(data);
      const archiveId = window.LifesavingPersonLinks.archiveAthleteId(data);
      const roleValue = getAdminAccountRoleValue(data);
      const notifications = window.LifesavingAccountNotifications.state(data);
      const { isNew, hasRequest: hasOpenRequest, hasIssue: hasOpenIssue } = notifications;
      const hasAttention = notifications.count > 0;
      const profile = getNameDetailsFromData(data);
      const profileName = profile.displayName || formatFullName(profile.firstName, profile.lastName) || "Kein Name hinterlegt";
      const accountEmail = data.googleEmail || data.email || "Keine E-Mail gespeichert";
      const accountOrganization = getAdminAccountBranch(data);
      const accountBranch = accountOrganization || "Keine Gliederung hinterlegt";
      const editorId = `admin-account-editor-${item.uid.replace(/[^a-z0-9_-]/gi, "")}`;
      const element = (tag, className, text) => {
        const result = document.createElement(tag);
        result.className = className;
        if (text !== undefined) result.textContent = text;
        return result;
      };
      const action = (label, name) => {
        const button = element("button", "admin-account-small-button", label);
        button.type = "button";
        button.dataset[name] = "";
        return button;
      };
      const iconAction = (label, name, path) => {
        const button = action(label, name);
        button.className = "admin-account-icon-button";
        button.setAttribute("aria-label", label);
        button.title = label;
        button.textContent = "";
        button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${path}"/></svg>`;
        return button;
      };
      const card = element("article", "admin-account-card");
      card.dataset.adminAccountCard = "";
      card.dataset.targetUid = item.uid;
      card.dataset.hasPendingRequest = String(hasOpenRequest);
      card.dataset.hasLinkIssue = String(hasOpenIssue);
      card.dataset.hasAdminAttention = String(hasAttention);
      card.dataset.newAccount = String(isNew);
      card.dataset.accountName = getAdminAccountName(data);
      card.dataset.accountEmail = accountEmail;
      card.classList.toggle("has-open-request", hasAttention);
      card.classList.toggle("has-link-issue", hasOpenIssue);
      updateAdminAccountCardRole(card, roleValue);

      // One native button makes the complete summary a keyboard-accessible edit target.
      const summary = element("button", "admin-account-summary");
      summary.type = "button";
      summary.dataset.adminAccountEdit = "";
      summary.setAttribute("aria-expanded", "false");
      summary.setAttribute("aria-controls", editorId);
      const account = element("span", "admin-account-source admin-account-profile");
      const profileTitle = element("strong", "admin-account-person-name", `${profileName} (${getAdminAccountBirthYear(data)})`);
      account.append(profileTitle,
        element("span", "admin-account-club", accountBranch),
        element("span", "admin-account-email", accountEmail));
      const database = element("span", "admin-account-source admin-account-database");
      const databaseName = element("strong", "admin-account-person-name", archiveId ? "Archivathlet wird geladen …"
        : linkedPerson ? formatPersonNameWithYear(linkedPerson.name, linkedPerson.birthYear) : "");
      const databaseBranch = element("span", "admin-account-club", archiveId ? accountBranch
        : linkedPerson?.organization || "Keine Gliederung hinterlegt");
      if (archiveId || linkedPerson) {
        if (archiveId && accountOrganization) databaseBranch.title = "Gliederung aus dem Kontoprofil";
        database.append(databaseName, databaseBranch);
      }
      const updateAccessibleName = () => {
        const linkSummary = archiveId || linkedPerson ? `${databaseName.textContent} · ${databaseBranch.textContent}` : "Nicht verknüpft";
        summary.setAttribute("aria-label", `Konto: ${profileName} (${getAdminAccountBirthYear(data)}), ${accountBranch}, ${accountEmail}. Ergebnisdatenbank: ${linkSummary}. Bearbeiten`);
      };
      updateAccessibleName();
      if (archiveId) showArchiveAthlete(archiveId, databaseName, updateAccessibleName);
      summary.append(account, database);

      const editor = element("div", "admin-account-editor");
      editor.dataset.adminAccountEditor = "";
      editor.id = editorId;
      editor.hidden = true;
      const toolbar = element("div", "admin-account-editor-toolbar");
      const roleLabel = element("label", "admin-account-field admin-account-role-field");
      roleLabel.append(element("span", "", "Rolle"));
      const roleSelect = createAdminAccountRoleSelect(item);
      if (roleSelect) {
        roleLabel.append(roleSelect);
        toolbar.append(roleLabel, iconAction("Speichern", "adminAccountSave", "m5 12 4 4L19 6"));
      } else {
        roleLabel.append(createAdminAccountRoleDisplay(roleValue));
        toolbar.append(roleLabel);
      }
      toolbar.append(iconAction(archiveId ? "Archivathlet ändern" : "Archivathlet verknüpfen", "adminAccountLink",
        "M8 5H5v14h14v-3M14 4l6 6M10 14l2-6 5-5 4 4-5 5-6 2Z"));
      for (const [kind, label] of [["archive", archiveId && "Archiv-Verknüpfung aufheben"],
        ["legacy", linkedPerson && "Bisherige Personenverknüpfung aufheben"]]) {
        if (!label) continue;
        const unlink = iconAction(label, "adminAccountUnlink",
          "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71M3 3l18 18");
        unlink.dataset.adminAccountUnlink = kind;
        unlink.className += " is-danger";
        toolbar.append(unlink);
      }
      editor.append(toolbar);
      if (archiveId && linkedPerson) {
        const details = element("dl", "admin-request-details");
        appendAdminRequestDetail(details, "Bisherige Personenverknüpfung", formatLinkedPerson(linkedPerson));
        editor.append(details);
      }
      if (hasOpenRequest || hasOpenIssue) {
        const details = element("dl", "admin-request-details");
        if (hasOpenIssue) {
          appendAdminRequestDetail(details, "Fehlermeldung", issue.message || "Die Zuordnung stimmt nicht.");
        } else {
          appendAdminRequestDetail(details, "Beantragte Person", `${request.firstName || ""} ${request.lastName || ""}`.trim());
          appendAdminRequestDetail(details, "Gliederung", request.dlrgBranch || "Nicht angegeben");
          appendAdminRequestDetail(details, "Geburtsdatum", formatBirthDate(request.birthDate));
          appendAdminRequestDetail(details, "Geschlecht", formatProfileFieldValue("gender", request.gender));
          appendAdminRequestDetail(details, "Identitätsinfo", getLinkRequestIdentityHint(request, data) || "Nicht angegeben");
        }
        editor.append(details);
        const decisions = element("div", "admin-account-link-actions");
        if (hasOpenIssue) {
          const resolve = iconAction("Erledigt", "adminAccountIssueAction", "m5 12 4 4L19 6");
          resolve.dataset.adminAccountIssueAction = "resolve";
          decisions.append(resolve);
        } else {
          const reject = action("Antrag ablehnen", "adminAccountRequestAction");
          reject.dataset.adminAccountRequestAction = "reject";
          reject.className += " is-danger";
          decisions.append(reject);
        }
        editor.append(decisions);
      }
      card.append(summary, editor);
      updateCardNotification(card, data);
      return card;
    }

    const cardSignatures = new WeakMap();
    const cardData = new WeakMap();
    const pendingReviews = new Map();

    function updateCardNotification(card, data) {
      const { isNew, count, descriptions } = window.LifesavingAccountNotifications.state(data);
      cardData.set(card, data);
      cardSignatures.set(card, JSON.stringify(data));
      card.dataset.newAccount = String(isNew);
      card.dataset.hasAdminAttention = String(count > 0);
      card.classList.toggle("has-open-request", count > 0);
      let badge = card.querySelector(".admin-account-notification");
      if (!count) { badge?.remove(); return; }
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "admin-account-notification";
        badge.setAttribute("role", "status");
        card.append(badge);
      }
      badge.textContent = String(count);
      badge.title = descriptions.join(", ");
      badge.setAttribute("aria-label", count === 1 ? descriptions[0] : `${count} Meldungen: ${badge.title}`);
    }

    function projectAccountRead(card, isNew) {
      const uid = card.dataset.targetUid;
      const stored = accountPages?.docs.find((doc) => doc.id === uid)?.data() || cardData.get(card) || {};
      const data = { ...stored, adminReviewPending: isNew };
      accountPages?.replace({ id: uid, exists: true, data: () => data });
      const list = getAdminAccountControls().list;
      const current = Array.from(list?.querySelectorAll("[data-admin-account-card]") || [])
        .find((node) => node.dataset.targetUid === uid) || card;
      updateCardNotification(current, data);
    }

    function renderAdminAccounts(accounts, emptyMessage) {
      const { list } = getAdminAccountControls();

      if (!list) {
        return;
      }

      const existingCards = new Map(Array.from(list.querySelectorAll("[data-admin-account-card]")).map((card) => [card.dataset.targetUid, card]));

      if (!accounts.length) {
        const emptyState = document.createElement("p");

        emptyState.className = "admin-request-empty";
        emptyState.textContent = emptyMessage;
        list.replaceChildren(emptyState);
        return;
      }

      const cards = accounts.map((account) => {
        const signature = JSON.stringify(account.data);
        const previous = existingCards.get(account.uid);
        if (previous && cardSignatures.get(previous) === signature) return previous;
        const card = createAdminAccountCard(account);
        cardSignatures.set(card, signature);
        return card;
      });
      const keep = new Set(cards);
      for (const child of Array.from(list.children)) if (!keep.has(child)) child.remove();
      cards.forEach((card, index) => { if (list.children[index] !== card) list.insertBefore(card, list.children[index] || null); });
    }

    let accountPages = null, accountOwner = null, accountLoad = null, accountRequest = 0;
    let accountTotal = null, visibleLimit = 10, searchTimer;
    let adminSearchCache = null;

    function accountRows(filters) {
      const cutoff = hasUnloadedAccounts(filters) ? accountPages.cutoff(filters.role, filters.status) : 5;
      return accountPages.docs.map((doc) => {
        const data = doc.data() || {};
        const item = { uid: doc.id, data, role: getAdminAccountRoleValue(data) };
        return { ...item, rank: getAdminAccountSortRank(item) };
      }).filter(({ data, role, rank }) => rank <= cutoff && matchesAdminAccount(filters, data, role))
        .sort((first, second) => first.rank - second.rank
          || (first.rank === 1 ? getAdminAttentionTimestamp(second.data) - getAdminAttentionTimestamp(first.data) : 0)
          || getAdminAccountName(first.data).localeCompare(getAdminAccountName(second.data), "de", { sensitivity: "base" })
          || first.uid.localeCompare(second.uid));
    }

    function hasUnloadedAccounts({ role, status }) {
      return accountPages.hasMore(role, status) && (accountTotal === null || accountPages.docs.length < accountTotal);
    }

    function showAccountPages() {
      if (!accountPages || !isCurrentUser(accountOwner)) return;
      const filters = getAdminAccountFilters();
      const toggle = document.querySelector("[data-admin-account-filter-toggle]");
      if (toggle) {
        const filtered = Boolean(filters.role || filters.status || filters.terms.length);
        toggle.classList.toggle("has-active-filters", filtered);
        toggle.setAttribute("aria-label", filtered ? "Suche und Filter (aktiv)" : "Suche und Filter");
      }
      const accounts = accountRows(filters);
      const visible = accounts.slice(0, visibleLimit);
      const unloaded = hasUnloadedAccounts(filters);
      const more = document.querySelector("[data-admin-accounts-more]");
      if (more) more.hidden = accounts.length <= visibleLimit && !unloaded;
      renderAdminAccounts(visible, unloaded ? "Bisher keine Treffer." : "Keine Konten gefunden.");
    }

    function loadAccountWindow(auth, { more = false } = {}) {
      const { list, refreshButton } = getAdminAccountControls();
      const user = auth.currentUser;
      if (!list || !user || user.uid !== accountOwner?.uid || !accountPages) return;
      const pages = accountPages;
      const request = ++accountRequest;
      const current = () => isCurrentUser(user) && pages === accountPages && request === accountRequest;
      const filters = getAdminAccountFilters();
      const { pageSize } = window.LifesavingAdminAccountPages;
      visibleLimit = more ? Math.min(visibleLimit, accountRows(filters).length) + pageSize : pageSize;
      const previous = accountLoad;
      const moreButton = document.querySelector("[data-admin-accounts-more]");
      list.setAttribute("aria-busy", "true");
      if (refreshButton) refreshButton.disabled = true;
      if (moreButton) moreButton.disabled = true;
      setAdminAccountMessage("", true);
      const pending = (async () => {
        await previous;
        if (!current()) return;
        try {
          let read = 0;
          for (let queries = 0; queries < 16 && read < 40 && current() && hasUnloadedAccounts(filters)
            && accountRows(filters).length < visibleLimit; queries++) {
            if (!more && filters.role && filters.role !== "standard" && pages.fallback(filters.role, filters.status)) break;
            read += await pages.next(filters.role, filters.status);
          }
        } catch (error) {
          if (current()) setAdminAccountMessage(translateFirestoreError(error), false);
        } finally {
          if (current()) {
            list.setAttribute("aria-busy", "false");
            if (refreshButton) refreshButton.disabled = false;
            if (moreButton) moreButton.disabled = false;
            showAccountPages();
          }
        }
      })();
      accountLoad = pending;
      return pending.finally(() => { if (accountLoad === pending) accountLoad = null; });
    }

    function filterAdminAccounts(auth, { debounce = false } = {}) {
      if (!accountPages || !isCurrentUser(accountOwner)) return;
      window.clearTimeout(searchTimer);
      visibleLimit = window.LifesavingAdminAccountPages.pageSize;
      showAccountPages();
      if (debounce) searchTimer = window.setTimeout(() => loadAccountWindow(auth), 300);
      else return loadAccountWindow(auth);
    }

    async function loadAdminAccounts(auth) {
      const { list } = getAdminAccountControls();
      const user = auth.currentUser;
      if (!list || !user || !window.firebase.firestore) return;
      window.clearTimeout(searchTimer);
      if (accountOwner?.uid !== user.uid) {
        list.replaceChildren();
        setAdminAccountSummary("–");
      }
      accountOwner = user;
      accountTotal = null;
      const pages = window.LifesavingAdminAccountPages.create({ collection: window.firebase.firestore().collection("users"),
        documentId: window.firebase.firestore.FieldPath.documentId(), createPages: window.CollectionPages.create,
        check() { requireCurrentUser(user); if (pages !== accountPages) throw new Error("Ansicht wurde geändert."); } });
      accountPages = pages;
      adminSearchCache = window.CollectionPages.searchCache({ check: () => requireCurrentUser(user) });
      const current = () => isCurrentUser(user) && pages === accountPages;
      const count = window.LifesavingAdminNotifications.create({ isCurrentUser }).countAllAccounts(user).then((total) => {
        if (!current()) return;
        accountTotal = total;
        setAdminAccountSummary(total.toLocaleString("de-DE"));
        if (!accountLoad) showAccountPages();
      }).catch(() => {
        if (current()) setAdminAccountSummary("–");
      });
      await Promise.all([loadAccountWindow(auth), count]);
    }

    // A mutation refreshes only its account, preserving loaded pages and editors.
    async function refreshAdminAccount(auth, uid) {
      const user = auth.currentUser, pages = accountPages;
      if (!user || !pages) return;
      const doc = await window.firebase.firestore().collection("users").doc(uid).get({ source: "server" });
      requireCurrentUser(user);
      if (pages !== accountPages) return;
      pages.replace(doc);
      adminSearchCache?.clear();
      showAccountPages();
    }

    async function saveAdminAccountChanges(auth, button) {
      const card = button.closest("[data-admin-account-card]");
      const user = auth.currentUser;
      const select = card?.querySelector("[data-admin-account-role]");
      const previousRole = card?.dataset.accountRoleValue;
      if (!user || !select || previousRole === "admin") return;
      if (!["standard", "athlete", "trainer", "organizer"].includes(select.value)) return;
      if (select.value === previousRole) { setAdminAccountEditMode(card, false); return; }
      try {
        button.disabled = true;
        requireCurrentUser(user);
        const nextRole = select.value;
        const fieldValue = window.firebase.firestore.FieldValue;
        const db = window.firebase.firestore();
        const uid = card.dataset.targetUid;
        if (!["trainer", "organizer", "admin"].includes(nextRole)) {
          await window.ClubsStore.prepareAccountChange(db, uid, window.firebase.firestore, () => requireCurrentUser(user));
        }
        await db.runTransaction(async (transaction) => {
          const ref = db.collection("users").doc(uid);
          const account = await transaction.get(ref);
          requireCurrentUser(user);
          if (!account.exists) throw Object.assign(new Error("Konto fehlt."), { code: "person-link/account-missing" });
          transaction.update(ref, {
            role: nextRole, kader: fieldValue.delete(), isKaderAthlete: fieldValue.delete(), updatedAt: fieldValue.serverTimestamp(),
          });
          const data = { ...account.data(), role: nextRole, kader: false, isKaderAthlete: false };
          window.LifesavingPersonLinks.syncClubProfile(transaction, db, uid, data);
        });
        requireCurrentUser(user);
        setAdminAccountRoleDisplay(card, nextRole);
        updateAdminAccountCardRole(card, nextRole);
        reorderAdminAccountCard(card);
        setAdminAccountEditMode(card, false);
        if (card.dataset.targetUid === user.uid) clearUserDocCache(user.uid);
        await refreshAdminAccount(auth, uid);
        setAdminAccountMessage("Rolle gespeichert.", true);
      } catch (error) {
        resetAdminAccountEditValues(card);
        setAdminAccountMessage(translateFirestoreError(error), false);
      } finally { button.disabled = false; }
    }

    async function decideAdminAccountRequest(auth, button) {
      const card = button.closest("[data-admin-account-card]");
      if (button.dataset.adminAccountRequestAction === "approve") {
        openAdminPersonSearch(auth, card);
        return;
      }
      const user = auth.currentUser;
      if (!user || !card) return;
      try {
        button.disabled = true;
        const fieldValue = window.firebase.firestore.FieldValue;
        const ref = window.firebase.firestore().collection("users").doc(card.dataset.targetUid);
        await window.firebase.firestore().runTransaction(async (transaction) => {
          const snapshot = await transaction.get(ref);
          requireCurrentUser(user);
          if (!snapshot.exists || isPersonLinked(snapshot.data()) || !hasPendingLinkRequest(snapshot.data())) {
            throw Object.assign(new Error("Request changed"), { code: "person-link/already-decided" });
          }
          transaction.update(ref, {
            ...(snapshot.data().adminReviewPending === true ? { adminReviewPending: false } : {}),
            personLinkStatus: "rejected", personLinkRequest: fieldValue.delete(), personLinkIdentityHint: fieldValue.delete(),
            personLinkDecision: { status: "rejected", decidedByUid: user.uid, decidedByEmail: user.email || "", decidedAt: fieldValue.serverTimestamp() },
            updatedAt: fieldValue.serverTimestamp(),
          });
        });
        requireCurrentUser(user);
        await refreshAdminAccount(auth, card.dataset.targetUid);
        setAdminAccountMessage("Antrag abgelehnt.", true);
      } catch (error) { setAdminAccountMessage(translateFirestoreError(error), false); }
      finally { button.disabled = false; }
    }

    async function decideAdminAccountIssue(auth, button) {
      const user = auth.currentUser;
      const card = button.closest("[data-admin-account-card]");
      const targetUid = card?.dataset.targetUid;
      if (button.dataset.adminAccountIssueAction !== "resolve") return;
      const status = "resolved";

      if (!user || !targetUid || !window.firebase.firestore) {
        setAdminAccountMessage("Aktion nicht möglich. Bitte lade die Seite neu.", false);
        return;
      }

      const fieldValue = window.firebase.firestore.FieldValue;

      try {
        card.querySelectorAll("button, input, select").forEach((control) => {
          control.disabled = true;
        });
        setAdminAccountMessage(
          "Fehlermeldung wird erledigt...",
          true
        );

        await window.firebase.firestore().collection("users").doc(targetUid).update({
          "personLinkIssue.status": status,
          "personLinkIssue.decidedByUid": user.uid,
          "personLinkIssue.decidedByEmail": user.email || "",
          "personLinkIssue.decidedAt": fieldValue.serverTimestamp(),
          "personLinkIssue.updatedAt": fieldValue.serverTimestamp(),
          updatedAt: fieldValue.serverTimestamp()
        });

        if (targetUid === user.uid) {
          clearUserDocCache(user.uid);
        }

        await refreshAdminAccount(auth, targetUid);
        setAdminAccountMessage(
          "Fehlermeldung erledigt.",
          true
        );
      } catch (error) {
        card.querySelectorAll("button, input, select").forEach((control) => {
          control.disabled = false;
        });
        setAdminAccountMessage(translateFirestoreError(error), false);
      }
    }

    async function acknowledgeNewAccount(auth, card) {
      const user = auth.currentUser;
      const uid = card?.dataset.targetUid;
      if (!user || !uid || card.dataset.newAccount !== "true") return;
      const pages = accountPages;
      const pending = pendingReviews.get(uid);
      if (pending?.actorUid === user.uid && pending.pages === pages) return;
      const operation = { actorUid: user.uid, pages };
      pendingReviews.set(uid, operation);
      projectAccountRead(card, false);
      try {
        const db = window.firebase.firestore();
        const ref = db.collection("users").doc(uid);
        await db.runTransaction(async (transaction) => {
          const snapshot = await transaction.get(ref);
          requireCurrentUser(user);
          if (!snapshot.exists) throw Object.assign(new Error("Konto fehlt."), { code: "person-link/account-missing" });
          if (snapshot.data().adminReviewPending === true) transaction.update(ref, {
            adminReviewPending: false, updatedAt: window.firebase.firestore.FieldValue.serverTimestamp(),
          });
        });
        requireCurrentUser(user);
        if (pages !== accountPages) return;
        projectAccountRead(card, false);
      } catch (error) {
        if (isCurrentUser(user) && pages === accountPages) {
          projectAccountRead(card, true);
          setAdminAccountMessage(`Die Gelesen-Markierung konnte nicht gespeichert werden. ${translateFirestoreError(error)}`, false);
        }
      } finally { if (pendingReviews.get(uid) === operation) pendingReviews.delete(uid); }
    }

    async function initAdminAccounts(auth, role) {
      const { panel, list, refreshButton } = getAdminAccountControls();

      if (!panel || !list || !role?.isAdmin) {
        return;
      }

      initAdminPersonSearch(auth);
      if (!list.dataset.listenerAttached) {
        list.dataset.listenerAttached = "true";
        const filterForm = document.querySelector("[data-admin-account-filters]");
        const filterToggle = document.querySelector("[data-admin-account-filter-toggle]");
        filterToggle?.addEventListener("click", () => {
          if (!filterForm) return;
          const expanded = filterForm.hidden;
          filterForm.hidden = !expanded;
          filterToggle.setAttribute("aria-expanded", String(expanded));
        });
        document.querySelector("[data-admin-account-search]")?.addEventListener("input", () => filterAdminAccounts(auth, { debounce: true }));
        document.querySelector("[data-admin-account-role-filter]")?.addEventListener("change", () => filterAdminAccounts(auth));
        document.querySelector("[data-admin-account-status-filter]")?.addEventListener("change", () => filterAdminAccounts(auth));
        filterForm?.addEventListener("submit", (event) => {
          event.preventDefault();
          filterAdminAccounts(auth);
        });
        list.addEventListener("click", (event) => {
          const linkButton = event.target.closest("[data-admin-account-link]");
          const unlinkButton = event.target.closest("[data-admin-account-unlink]");
          if (linkButton) { openAdminPersonSearch(auth, linkButton.closest("[data-admin-account-card]")); return; }
          if (unlinkButton) { unlinkAdminPerson(auth, unlinkButton); return; }
          const actionButton = event.target.closest("[data-admin-account-request-action]");
          const issueActionButton = event.target.closest("[data-admin-account-issue-action]");
          const editAccountButton = event.target.closest("[data-admin-account-edit]");
          const saveAccountButton = event.target.closest("[data-admin-account-save]");

          if (editAccountButton) {
            const card = editAccountButton.closest("[data-admin-account-card]");

            list.querySelectorAll("[data-admin-account-card].is-editing").forEach((openCard) => {
              if (openCard !== card) {
                resetAdminAccountEditValues(openCard);
                setAdminAccountEditMode(openCard, false, { restoreFocus: false });
              }
            });
            const shouldOpen = editAccountButton.getAttribute("aria-expanded") !== "true";
            resetAdminAccountEditValues(card);
            setAdminAccountEditMode(card, shouldOpen);
            if (shouldOpen) acknowledgeNewAccount(auth, card);
            return;
          }

          if (saveAccountButton) {
            saveAdminAccountChanges(auth, saveAccountButton);
            return;
          }

          if (actionButton) {
            decideAdminAccountRequest(auth, actionButton);
            return;
          }

          if (issueActionButton) {
            decideAdminAccountIssue(auth, issueActionButton);
          }
        });

      }

      if (refreshButton && !refreshButton.dataset.listenerAttached) {
        refreshButton.dataset.listenerAttached = "true";
        refreshButton.addEventListener("click", () => loadAdminAccounts(auth));
      }

      const more = document.querySelector("[data-admin-accounts-more]");
      if (more && !more.dataset.listenerAttached) {
        more.dataset.listenerAttached = "true";
        more.addEventListener("click", () => {
          window.clearTimeout(searchTimer);
          loadAccountWindow(auth, { more: true });
        });
      }
      await loadAdminAccounts(auth);
    }

    return Object.freeze({
      initAdminAccounts, updateAdminAccountCardRole, setAdminAccountRoleAppearance, formatLinkedPerson, createAdminAccountCard, createAdminAccountRoleSelect, setAdminAccountEditMode, saveAdminAccountChanges, decideAdminAccountRequest, acknowledgeNewAccount, filterAdminAccounts
    });
  }

  root.LifesavingAdminAccounts = Object.freeze({ create });
})(window);
