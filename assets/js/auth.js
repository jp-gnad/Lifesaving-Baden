(function () {
  const page = document.body.dataset.page;
  const trainerApp = {
    worktime: "LifesavingWorktime",
    clubs: "LifesavingClubs",
    gliederungen: "LifesavingClubsAdmin",
  }[page];
  const {
    initFirebase, ensureLocalAuthPersistence, reloadUser, isCurrentUser, requireCurrentUser, hasVerifiedAccess, withRetry, loadUserContext, initPasswordVisibilityToggles,
    normalizeNamePart, formatFullName, normalizeNameDetails, getNameDetailsFromData,
    getDefaultAccountRole, getAccountRole, isAdminAccount,
    getLoginRedirectUrl, getVerificationRedirectUrl, redirectToApp, redirectToLogin, setLoading, translateAuthError,
  } = window.LifesavingAuth;
  const memberViewCache = window.LifesavingMemberViewCache?.create({ getStorage: () => window.sessionStorage });
  const accountIndicators = window.LifesavingAccountIndicators;
  const clubNotifications = window.LifesavingClubNotifications?.create({ isCurrentUser });
  const {
    initAdminAccounts, createAdminAccountCard, createAdminAccountRoleSelect, setAdminAccountEditMode, saveAdminAccountChanges, decideAdminAccountRequest, acknowledgeNewAccount, filterAdminAccounts
  } = window.LifesavingAdminAccounts?.create({
    updateAdminAccountCardRole, setAdminAccountRoleAppearance, clearUserDocCache, formatBirthDate, formatFullName, formatProfileFieldValue, formatSortableName, getAccountRole, getNameDetailsFromData, getLinkRequestIdentityHint, hasOpenLinkIssue, hasPendingLinkRequest, isCurrentUser, isPersonLinked, normalizeDlrgBranchName, requireCurrentUser, setAdminAccountMessage, setLoading, translateFirestoreError, writeUserDocCache
  }) || {};
  const { initAdminAccountBadge, stopAdminAccountBadge, countAdminNotifications } = window.LifesavingAdminNotifications?.create({ isCurrentUser }) || {};
  function formatLinkedPerson(person) {
    return person ? `${person.name} (${String(person.birthYear).slice(-2).padStart(2, "0")}) · ${person.organization || "Keine Gliederung"}` : "Nicht verknüpft";
  }
  // Shared member/profile styling must be available without the admin UI.
  function updateAdminAccountCardRole(card, roleValue) {
    if (!card) {
      return;
    }

    card.dataset.accountRoleValue = roleValue;
    card.classList.toggle("is-admin-account", roleValue === "admin");
    card.classList.toggle("is-organizer-account", roleValue === "organizer");
    card.classList.toggle("is-athlete-account", roleValue === "athlete");
    card.classList.toggle("is-trainer-account", roleValue === "trainer");
  }

  function setAdminAccountRoleAppearance(element, value) {
    if (!element) {
      return;
    }

    element.classList.toggle("is-role-admin", value === "admin");
    element.classList.toggle("is-role-organizer", value === "organizer");
    element.classList.toggle("is-role-athlete", value === "athlete");
    element.classList.toggle("is-role-standard", value === "standard");
    element.classList.toggle("is-role-trainer", value === "trainer");
  }

  function translateFirestoreError(error) {
    const messages = {
      "permission-denied": "Firestore-Regeln erlauben diese Aktion noch nicht.",
      "unavailable": "Firestore ist gerade nicht erreichbar.",
      "unauthenticated": "Bitte logge dich erneut ein.",
      "person-link/already-linked": "Diese Person ist bereits mit einem anderen Konto verknüpft.",
      "person-link/person-missing": "Diese Person ist nicht mehr in der Personenliste vorhanden.",
      "person-link/account-missing": "Dieses Konto ist nicht mehr vorhanden.",
      "person-link/already-decided": "Die Zuordnung wurde inzwischen geändert. Bitte aktualisiere die Kontenübersicht.",
      "person-link/invalid-person": "Die Personendaten sind unvollständig.",
      "person-link/account-already-linked": "Dieses Konto wurde inzwischen verknüpft. Bitte lade die Seite neu.",
      "person-link/profile-incomplete": "Bitte ergänze zuerst Vorname, Nachname, Geschlecht, Geburtsdatum und DLRG-Gliederung unter Persönliche Daten.",
      "person-link/hint-too-long": "Der Hinweistext darf höchstens 200 Zeichen enthalten.",
      "app/admin-account-protected": "Admin-Konten können nicht über die Web-App gelöscht werden.",
      "clubs/last-manager": "Das Konto ist letzter Verantwortlicher einer Gliederung. Zuerst Ersatz zuordnen oder die Gliederung löschen."
    };

    return messages[error.code] || "Die Einstellung konnte nicht gespeichert werden.";
  }

  function translateProfileSaveError(error) {
    return String(error?.code || "").startsWith("auth/")
      ? translateAuthError(error)
      : translateFirestoreError(error);
  }

  function setSettingsMessage(text, isSuccess) {
    const message = document.querySelector("[data-settings-message]");

    if (!message) {
      return;
    }

    message.textContent = text;
    message.classList.toggle("success", Boolean(isSuccess));
  }

  function setDeleteMessage(text, isSuccess) {
    const message = document.querySelector("[data-delete-message]");

    if (!message) {
      return;
    }

    message.textContent = text;
    message.classList.toggle("success", Boolean(isSuccess));
  }

  function setLinkManagementMessage(text, isSuccess) {
    const message = document.querySelector("[data-link-management-message]");

    if (!message) {
      return;
    }

    message.textContent = text;
    message.classList.toggle("success", Boolean(isSuccess));
  }

  function setAdminAccountMessage(text, isSuccess) {
    const message = document.querySelector("[data-admin-account-message]");

    if (!message) {
      return;
    }

    message.textContent = text;
    message.classList.toggle("success", Boolean(isSuccess));
  }

  function setProfileMessage(text, isSuccess) {
    const message = document.querySelector("[data-profile-message]");

    if (!message) {
      return;
    }

    message.textContent = text;
    message.classList.toggle("success", Boolean(isSuccess));
  }

  function setPasswordMessage(text, isSuccess) {
    const message = document.querySelector("[data-password-message]");

    if (!message) {
      return;
    }

    message.textContent = text;
    message.classList.toggle("success", Boolean(isSuccess));
  }

  function setGoogleAccountMessage(text, isSuccess) {
    const message = document.querySelector("[data-google-account-message]");

    if (!message) {
      return;
    }

    message.textContent = text;
    message.classList.toggle("success", Boolean(isSuccess));
  }

  async function loadFreshUserContext(user) {
    const { userData, claims, fromCache } = await loadUserContext(user);
    const data = await withRetry(() => synchronizeUserDocument(user, userData, { updateIndicators: !fromCache }));
    requireCurrentUser(user);
    const role = getAccountRole(data, claims);
    if (!fromCache) {
      window.LifesavingAccountAvatar?.setName?.(user.uid, getAccountName(user, data));
      memberViewCache?.write(user.uid, data, role.value);
      accountIndicators?.setRole(user.uid, role.isAdmin);
    }
    return { userData: data, claims, fromCache };
  }

  async function requireDeletableAccount(user) {
    requireCurrentUser(user);
    const { userData, claims } = await loadUserContext(user);
    if (isAdminAccount(userData, claims)) {
      const error = new Error("Admin-Konten können nicht über die Web-App gelöscht werden.");
      error.code = "app/admin-account-protected";
      throw error;
    }
    requireCurrentUser(user);
  }

  const userDocCachePrefix = "lifesaving-baden:user-doc:";
  const userDocCacheTtlMs = 5 * 60 * 1000;
  const pendingUserDocCacheTtlMs = 30 * 1000;
  let activeUserDocCache = null;

  function getUserDocCacheKey(uid) {
    return `${userDocCachePrefix}${uid}`;
  }

  function isFreshUserDocCache(entry) {
    const ttl = hasPendingLinkRequest(entry?.data) ? pendingUserDocCacheTtlMs : userDocCacheTtlMs;

    return Boolean(
      entry
      && entry.uid
      && entry.data
      && Date.now() - Number(entry.cachedAt || 0) < ttl
    );
  }

  function readUserDocCache(uid) {
    if (!uid) {
      return null;
    }

    if (activeUserDocCache?.uid === uid && isFreshUserDocCache(activeUserDocCache)) {
      return activeUserDocCache.data;
    }

    try {
      const raw = window.sessionStorage?.getItem(getUserDocCacheKey(uid));

      if (!raw) {
        return null;
      }

      const entry = JSON.parse(raw);

      if (entry?.uid !== uid || !isFreshUserDocCache(entry)) {
        window.sessionStorage?.removeItem(getUserDocCacheKey(uid));
        return null;
      }

      activeUserDocCache = entry;
      return entry.data;
    } catch (error) {
      return null;
    }
  }

  function writeUserDocCache(uid, data, { updateIndicators = true } = {}) {
    if (!uid || !data) {
      return data || null;
    }

    const entry = {
      uid,
      cachedAt: Date.now(),
      data
    };

    activeUserDocCache = entry;

    if (updateIndicators) {
      memberViewCache?.updateProfile(uid, data);
      accountIndicators?.setProfile(uid, getMissingAccountCounts(data));
    }

    try {
      window.sessionStorage?.setItem(getUserDocCacheKey(uid), JSON.stringify(entry));
    } catch (error) {
      // sessionStorage can be blocked; the in-memory cache still helps during this page view.
    }

    return data;
  }

  function mergeUserDocCache(uid, patch) {
    if (!uid || !patch) {
      return null;
    }

    return writeUserDocCache(uid, {
      ...(readUserDocCache(uid) || {}),
      ...patch
    });
  }

  function clearUserDocCache(uid) {
    if (uid) memberViewCache?.clear(uid);
    if (!uid || activeUserDocCache?.uid === uid) {
      activeUserDocCache = null;
    }

    if (!uid) {
      return;
    }

    try {
      window.sessionStorage?.removeItem(getUserDocCacheKey(uid));
    } catch (error) {
      // Nothing to do if storage is unavailable.
    }
  }

  function clearAllUserDocCaches() {
    activeUserDocCache = null;
    memberViewCache?.clearAll();
    window.LifesavingAccountAvatar?.clear();
    accountIndicators?.setAccount(null);

    try {
      const storage = window.sessionStorage;

      if (!storage) {
        return;
      }

      for (let index = storage.length - 1; index >= 0; index -= 1) {
        const key = storage.key(index);

        if (key?.startsWith(userDocCachePrefix)) {
          storage.removeItem(key);
        }
      }
    } catch (error) {
      // Nothing to do if storage is unavailable.
    }
  }

  function getAuthUser(target) {
    return target?.currentUser || target || null;
  }

  async function loadCurrentUserData(target, options = {}) {
    const user = getAuthUser(target);

    if (!user || !window.firebase.firestore) {
      return null;
    }

    if (!options.forceRefresh) {
      const cachedData = readUserDocCache(user.uid);

      if (cachedData) {
        return cachedData;
      }
    }

    const snapshot = await window.firebase.firestore().collection("users").doc(user.uid).get();
    const data = snapshot.exists ? snapshot.data() || {} : null;

    if (data) {
      writeUserDocCache(user.uid, data);
    } else {
      clearUserDocCache(user.uid);
    }

    return data;
  }

  function arraysContainSameValues(first = [], second = []) {
    if (first.length !== second.length) {
      return false;
    }

    return first.every((value) => second.includes(value));
  }

  function formatSortableName(data = {}, user = null) {
    const nameDetails = getNameDetailsFromData(data, user);

    if (nameDetails.firstName && nameDetails.lastName) {
      return `${nameDetails.lastName}, ${nameDetails.firstName}`;
    }

    return nameDetails.displayName || data?.email || user?.email || "";
  }

  function normalizeDlrgBranchName(value) {
    let text = String(value || "").replace(/\s+/g, " ").trim();

    if (!text) {
      return "";
    }

    text = text.replace(/[.,;]+$/g, "").trim();

    let previousText = "";

    while (text && text !== previousText) {
      previousText = text;
      text = text
        .replace(/^(?:dlrg|deutsche\s+lebens[-\s]*rettungs[-\s]*gesellschaft)\b[\s\-:,.]*/i, "")
        .replace(/^(?:ortsgruppe|og|ortsverband|ov|kreisgruppe|kg|bezirk|bez\.?|bz|landesverband|lv)\b[\s\-:,.]*/i, "")
        .replace(/\s+/g, " ")
        .trim();
    }

    return text
      .replace(/(?:\s*,?\s*(?:e\.?\s*v\.?|eingetragener\s+verein))\.?$/i, "")
      .replace(/[.,;]+$/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function getUserIdentityData(user, nameDetails) {
    return {
      uid: user.uid,
      email: user.email || "",
      googleEmail: getGoogleEmail(user),
      ...nameDetails,
      emailVerified: Boolean(user.emailVerified),
      providerIds: getProviderIds(user)
    };
  }

  function getChangedIdentityFields(data, identity) {
    const changes = {};

    Object.entries(identity).forEach(([key, value]) => {
      if (key === "googleEmail" && !value && !data?.googleEmail) return;
      if (Array.isArray(value)) {
        if (!arraysContainSameValues(value, Array.isArray(data?.[key]) ? data[key] : [])) {
          changes[key] = value;
        }

        return;
      }

      if (data?.[key] !== value) {
        changes[key] = value;
      }
    });

    return changes;
  }

  initPasswordVisibilityToggles();

  if (["app", "settings", "admin-accounts", "worktime", "clubs", "gliederungen", "training"].includes(page)) {
    if (window.location.protocol === "file:" || !window.isFirebaseConfigured || !window.firebase?.auth) {
      redirectToLogin();
      return;
    }

    initAppPage(initFirebase());
  }

  if (page === "settings") {
    initSettingsMenu();
  }

  function initSettingsMenu() {
    const menuItems = Array.from(document.querySelectorAll(".settings-menu-item"));
    const categories = Array.from(document.querySelectorAll(".settings-category"));
    const mobileBackButtons = document.querySelectorAll("[data-settings-mobile-back]");
    const mobileSettingsQuery = window.matchMedia("(max-width: 860px)");

    if (!menuItems.length || !categories.length) {
      return;
    }

    function isMobileSettingsView() {
      return mobileSettingsQuery.matches;
    }

    function getVisibleItems() {
      return menuItems.filter((item) => !item.classList.contains("is-hidden"));
    }

    function updateResponsiveSettingsView(hasValidHash) {
      const isMobile = isMobileSettingsView();
      const showContent = !isMobile || hasValidHash;

      document.body.classList.toggle("settings-mobile-menu-view", isMobile && !showContent);
      document.body.classList.toggle("settings-mobile-content-view", isMobile && showContent);
    }

    function setActiveItem(hash, options = {}) {
      const visibleItems = getVisibleItems();
      const fallbackItem = visibleItems[0] || menuItems[0];
      const hashTargetItem = visibleItems.find((item) => item.getAttribute("href") === hash);
      const targetItem = hashTargetItem || fallbackItem;
      const activeHash = targetItem?.getAttribute("href") || "";
      const hasValidHash = Boolean(hashTargetItem);

      menuItems.forEach((item) => {
        item.classList.toggle("is-active", item === targetItem);
      });

      categories.forEach((category) => {
        const isActive = `#${category.id}` === activeHash;

        category.classList.toggle("is-hidden", !isActive);
        category.hidden = !isActive;
        category.setAttribute("aria-hidden", String(!isActive));
      });

      updateResponsiveSettingsView(hasValidHash);

      if (!options.keepHash && activeHash && window.location.hash !== activeHash
        && (!isMobileSettingsView() || hasValidHash)) {
        if (options.pushHash) {
          window.history.pushState(null, "", activeHash);
        } else {
          window.history.replaceState(null, "", activeHash);
        }
      }
    }

    function showMobileSettingsMenu() {
      if (!isMobileSettingsView()) {
        return;
      }

      if (window.location.hash) {
        window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
      }

      setActiveItem("", { keepHash: true });
    }

    menuItems.forEach((item) => {
      item.addEventListener("click", (event) => {
        event.preventDefault();
        const targetHash = item.getAttribute("href");

        if (isMobileSettingsView()) {
          setActiveItem(targetHash, { pushHash: true });
          return;
        }

        setActiveItem(targetHash);
      });
    });

    document.querySelectorAll("[data-sign-in-email]").forEach((link) => {
      link.addEventListener("click", (event) => {
        event.preventDefault();
        const provider = link.dataset.emailSection;
        const section = provider ? document.querySelector(`[data-${provider}-provider-item]`) : null;
        setActiveItem("#sicherheit", { pushHash: isMobileSettingsView() });
        if (section) {
          section.open = true;
          section.querySelector("summary")?.focus();
        } else {
          document.querySelectorAll(".security-field-item").forEach((item) => { item.open = false; });
          document.querySelector("#settings-security-title")?.focus();
        }
      });
    });

    mobileBackButtons.forEach((button) => {
      button.addEventListener("click", () => showMobileSettingsMenu());
    });

    window.refreshSettingsMenu = (options = {}) => setActiveItem(window.location.hash, options);

    setActiveItem(window.location.hash, { keepHash: true });
    window.addEventListener("hashchange", () => setActiveItem(window.location.hash, { keepHash: true }));
    window.addEventListener("popstate", () => setActiveItem(window.location.hash, { keepHash: true }));

    if (typeof mobileSettingsQuery.addEventListener === "function") {
      mobileSettingsQuery.addEventListener("change", () => setActiveItem(window.location.hash, { keepHash: true }));
    } else if (typeof mobileSettingsQuery.addListener === "function") {
      mobileSettingsQuery.addListener(() => setActiveItem(window.location.hash, { keepHash: true }));
    }
  }

  function initAppPage(auth) {
    const profilePanel = document.querySelector("#member-panel-profile");
    const profileResults = profilePanel && window.LifesavingMemberProfileResults?.create({
      panel: profilePanel, getDatabase: () => window.firebase.firestore(), isCurrentUser,
    });
    const logoutButtons = document.querySelectorAll("[data-logout]");
    const accountOpenButton = document.querySelector("[data-account-open]");
    const accountOverlay = document.querySelector("[data-account-overlay]");
    const accountCloseButton = document.querySelector("[data-account-close]");
    const deleteAccountButton = document.querySelector("[data-delete-account]");
    let settingsLoadedForUser = null;
    let bootstrapPromise = null;
    let bootstrapUid = null;
    let displayedUid = null;

    function showCachedDashboard(user) {
      if (page !== "app" || !user?.emailVerified || !isCurrentUser(user) || window.LifesavingAppLaunch?.active) return;
      const cached = memberViewCache?.read(user.uid);
      if (!cached) return;
      updateAccountProfile(user, cached.profile, { preserveGreeting: true });
      updateRoleUi(getAccountRole({ role: cached.role }));
      updateLinkStatusUi(cached.profile, { preview: true });
      displayedUid = user.uid;
      document.body.classList.remove("auth-context-loading");
      document.querySelector("main")?.removeAttribute?.("inert");
      document.querySelector("main")?.setAttribute?.("aria-busy", "false");
    }

    function resetDashboard(user) {
      if (page !== "app") return;
      displayedUid = null;
      document.body.classList.add("auth-context-loading");
      document.querySelector("main")?.setAttribute?.("inert", "");
      document.querySelector("main")?.setAttribute?.("aria-busy", "true");
      updateRoleUi(getDefaultAccountRole());
      updateLinkStatusUi(null);
      updateAccountProfile(user || { providerData: [] });
    }

    accountOpenButton?.addEventListener("click", () => openAccountModal());
    accountCloseButton?.addEventListener("click", () => closeAccountModal());
    accountOverlay?.addEventListener("click", (event) => {
      if (event.target === accountOverlay) {
        closeAccountModal();
      }
    });

    window.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        closeAccountModal();
      }
    });

    deleteAccountButton?.addEventListener("click", () => deleteCurrentAccount(auth, deleteAccountButton));

    async function initializeSignedInUser(user) {
      if (!user) {
        if (page === "app") window.LifesavingAppLaunch?.hold();
        redirectToLogin();
        return;
      }

      if (bootstrapPromise && bootstrapUid === user.uid) {
        return bootstrapPromise;
      }

      if (page === "app") window.LifesavingAppLaunch?.hold();
      bootstrapUid = user.uid;
      const pending = (async () => {
        await ensureLocalAuthPersistence(auth);
        const activeUser = await reloadUser(user);
        if (!isCurrentUser(activeUser)) return;

        const verified = await hasVerifiedAccess(activeUser);
        if (!isCurrentUser(activeUser)) return;
        if (!verified) {
          window.LifesavingAccountAvatar?.setName?.(activeUser.uid, "");
          accountIndicators?.setAccount(null);
          redirectToLogin("needsVerification");
          return;
        }

        updateGoogleProviderStatus(activeUser);
        window.LifesavingAccountAvatar?.setUser(activeUser, getInitials(activeUser));

        if (settingsLoadedForUser !== activeUser.uid) {
          const { userData, claims, fromCache } = await loadFreshUserContext(activeUser);
          if (!isCurrentUser(activeUser)) return;
          updateLinkStatusUi(userData, { preview: fromCache });
          const role = getAccountRole(userData, claims);
          if (page === "training" && !role.isAthlete) {
            redirectToApp();
            return;
          }
          if (["admin-accounts", "gliederungen"].includes(page) && !role.isAdmin) {
            redirectToApp();
            return;
          }
          if (trainerApp && !role.isTrainer) {
            redirectToApp();
            return;
          }
          updateAccountProfile(activeUser, undefined, { preserveGreeting: fromCache });
          fillAccountManagementForms(activeUser);
          updateRoleUi(role);
          if (page === "app") displayedUid = activeUser.uid;
          await Promise.all([initAccountManagement(auth, userData), initUserSettings(auth, userData)]);
          if (!isCurrentUser(activeUser)) return;
          const initializers = [initLinkManagement, initAdminStatus];
          for (const initialize of initializers) {
            if (!isCurrentUser(activeUser)) return;
            await initialize(auth, userData, claims);
          }
          if (!isCurrentUser(activeUser)) return;
          if (trainerApp) window[trainerApp].start(auth, activeUser, role);
          settingsLoadedForUser = activeUser.uid;
        }

        document.body.classList.remove("auth-context-loading");
        profileResults?.setUser(activeUser);
        if (page === "app" && window.LifesavingAppLaunch) {
          const ready = await window.LifesavingAppLaunch.ready(() => isCurrentUser(activeUser));
          if (!ready || !isCurrentUser(activeUser)) return;
        }
        document.querySelector("main")?.removeAttribute?.("inert");
        document.querySelector("main")?.setAttribute?.("aria-busy", "false");
        if (page === "settings") {
          document.querySelectorAll("[data-settings-loading]").forEach((element) => element.removeAttribute("inert"));
          document.querySelector(".settings-content")?.setAttribute?.("aria-busy", "false");
        }
      })();
      bootstrapPromise = pending;

      try {
        await pending;
      } catch (error) {
        if (!isCurrentUser(user)) return;
        if (["auth/user-disabled", "auth/user-not-found", "auth/user-token-expired", "auth/invalid-user-token"].includes(error?.code)) {
          clearAllUserDocCaches();
          resetDashboard();
          await auth.signOut();
          redirectToLogin();
          return;
        }
        console.warn("Kontodaten konnten nicht geladen werden.", error);
        settingsLoadedForUser = null;
        document.body.classList.remove("auth-context-loading");
        if (!(page === "app" && window.LifesavingAppLaunch?.active)) {
          document.querySelector("main")?.removeAttribute?.("inert");
          document.querySelector("main")?.setAttribute?.("aria-busy", "false");
        }
        if (page === "settings") {
          document.querySelectorAll("[data-settings-loading]").forEach((element) => element.removeAttribute("inert"));
          document.querySelector(".settings-content")?.setAttribute?.("aria-busy", "false");
        }
        const message = document.querySelector("[data-auth-error]");
        if (message) {
          message.hidden = false;
          const detail = error?.code ? `${translateProfileSaveError(error)} ` : "";
          message.textContent = `Kontodaten konnten nicht geladen werden. ${detail}Bitte lade die Seite erneut.`;
        }
        if (page === "app") window.LifesavingAppLaunch?.fail();
      } finally {
        if (bootstrapPromise === pending) bootstrapPromise = null;
      }
    }

    function handleAuthState(user) {
      if (user && !isCurrentUser(user)) return;
      profileResults?.setUser(null);
      window.LifesavingAccountAvatar?.setUser(user, user ? getInitials(user) : "?");
      accountIndicators?.setAccount(user?.uid);
      if (!user) clearAllUserDocCaches();
      if (page === "app") {
        if (displayedUid && displayedUid !== user?.uid) resetDashboard(user);
        if (user && !displayedUid) showCachedDashboard(user);
      }
      if (user && !accountIndicators?.hasProfile()) {
        // Older sessions can already have a same-account profile snapshot.
        const cached = readUserDocCache(user.uid);
        if (cached) updateLinkStatusUi(cached, { preview: true });
      }
      const form = document.querySelector("[data-profile-form]");
      if (form) delete form.dataset.profileSaving;
      document.querySelector("[data-profile-field-list]")?.removeAttribute?.("inert");
      document.querySelector("[data-profile-field-list]")?.setAttribute?.("aria-busy", "false");
      if (trainerApp) {
        window[trainerApp]?.stop();
        settingsLoadedForUser = null;
      }
      initializeSignedInUser(user).catch((error) => {
        console.warn("Firebase-Konto konnte nicht initialisiert werden.", error);
      });
    }
    auth.onAuthStateChanged(handleAuthState);
    window.addEventListener("pageshow", (event) => {
      if (!event.persisted) return;
      if (page === "app") {
        settingsLoadedForUser = null;
        handleAuthState(auth.currentUser);
      } else if (!bootstrapPromise && auth.currentUser) {
        const user = auth.currentUser;
        const currentCache = activeUserDocCache;
        loadUserContext(user).then(({ userData, claims, fromCache }) => {
          if (fromCache || !isCurrentUser(user) || currentCache !== activeUserDocCache) return;
          accountIndicators?.setRole(user.uid, getAccountRole(userData, claims).isAdmin);
          accountIndicators?.setProfile(user.uid, getMissingAccountCounts(userData));
        }).catch(() => { /* Keep the current indicators while offline. */ });
      }
    });

    logoutButtons.forEach((button) => button.addEventListener("click", async () => {
      clearAllUserDocCaches();
      await auth.signOut();
      redirectToLogin();
    }));
  }

  function openAccountModal() {
    const accountOverlay = document.querySelector("[data-account-overlay]");

    if (!accountOverlay) {
      return;
    }

    const scrollbarWidth = Math.max(0, window.innerWidth - document.documentElement.clientWidth);

    document.body.style.setProperty("--scrollbar-compensation", `${scrollbarWidth}px`);
    accountOverlay.classList.remove("is-hidden");
    accountOverlay.setAttribute("aria-hidden", "false");
    document.body.classList.add("modal-open");
  }

  function closeAccountModal() {
    const accountOverlay = document.querySelector("[data-account-overlay]");

    if (!accountOverlay) {
      return;
    }

    accountOverlay.classList.add("is-hidden");
    accountOverlay.setAttribute("aria-hidden", "true");
    document.body.classList.remove("modal-open");
    document.body.style.removeProperty("--scrollbar-compensation");
  }

  function setTextForAll(selector, text) {
    document.querySelectorAll(selector).forEach((element) => {
      if (element.textContent !== text) element.textContent = text;
    });
  }

  function getAccountName(user, data) {
    const cachedData = data || (user?.uid ? readUserDocCache(user.uid) : null);
    return getNameDetailsFromData(cachedData, user).displayName;
  }

  function getInitials(user, data) {
    const source = getAccountName(user, data);
    const parts = source.replace(/[^a-z0-9]+/gi, " ").trim().split(/\s+/).filter(Boolean);

    if (!parts.length) {
      return "?";
    }

    if (parts.length === 1) {
      return parts[0].slice(0, 2).toUpperCase();
    }

    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }

  function updateAvatar(photoSelector, initialsSelector, user, data) {
    const photos = Array.from(document.querySelectorAll(photoSelector));
    const initialsList = Array.from(document.querySelectorAll(initialsSelector));

    if (!photos.length || !initialsList.length) {
      return;
    }

    photos.forEach((photo, index) => {
      const initials = initialsList[index];

      if (!initials) {
        return;
      }

      if (user.photoURL) {
        photo.src = user.photoURL;
        photo.classList.remove("is-hidden");
        initials.classList.add("is-hidden");
        return;
      }

      photo.removeAttribute("src");
      photo.classList.add("is-hidden");
      initials.textContent = getInitials(user, data);
      initials.classList.remove("is-hidden");
    });
  }

  function updateAccountProfile(user, data, { preserveGreeting = false } = {}) {
    const accountName = getAccountName(user, data);
    const preview = preserveGreeting ? window.LifesavingAccountAvatar?.snapshot?.() : null;
    const greeting = preview?.uid === user.uid && typeof preview?.name === "string" ? preview.name : accountName;
    const googleEmail = getGoogleEmail(user);
    const passwordEmail = hasProvider(user, "password") ? user.email || "" : "";
    const separateEmails = Boolean(googleEmail && passwordEmail && passwordEmail.toLowerCase() !== googleEmail.toLowerCase());
    const accountEmail = googleEmail || passwordEmail
      || (hasProvider(user, "google.com") ? "" : user.email) || "Keine E-Mail geladen.";

    setTextForAll("[data-account-email]", accountEmail);
    updateSignInEmailRow("google", googleEmail, separateEmails);
    updateSignInEmailRow("password", googleEmail && !separateEmails ? "" : passwordEmail, separateEmails);
    setTextForAll("[data-account-name]", accountName);
    setTextForAll("[data-account-greeting-name]", accountName);
    setTextForAll("[data-user-name-separator]", greeting ? "," : "");
    if (window.LifesavingDashboardHeader?.setName) {
      window.LifesavingDashboardHeader.setName(greeting, { immediate: Boolean(data) || Boolean(preview) });
    } else {
      setTextForAll("[data-user-name]", greeting);
    }
    setTextForAll("[data-link-account-email]", user.email || "Keine E-Mail geladen.");
    if (window.LifesavingAccountAvatar) {
      window.LifesavingAccountAvatar.setUser(user, getInitials(user, data));
    } else {
      updateAvatar("[data-account-photo-small]", "[data-account-initials-small]", user, data);
      updateAvatar("[data-account-photo-large]", "[data-account-initials-large]", user, data);
    }
  }

  function updateSignInEmailRow(provider, email, separateEmails) {
    const row = document.querySelector(`[data-sign-in-email="${provider}"]`);
    if (!row) return;
    row.hidden = !email;
    row.dataset.emailSection = separateEmails ? provider : "";
    row.querySelector("strong").textContent = separateEmails
      ? (provider === "google" ? "Google-Mail" : "Passwort-Mail")
      : "E-Mail";
    row.querySelector("[data-sign-in-email-value]").textContent = email;
  }

  async function synchronizeUserDocument(user, data, cacheOptions) {
    requireCurrentUser(user);
    const db = window.firebase.firestore();
    const fieldValue = window.firebase.firestore.FieldValue;
    const userDoc = db.collection("users").doc(user.uid);

    const nameDetails = getNameDetailsFromData(data, user);

    if (nameDetails.displayName && nameDetails.displayName !== (user.displayName || "")) {
      try {
        await user.updateProfile({ displayName: nameDetails.displayName });
      } catch (error) {
        console.warn("Firebase Auth-Anzeigename konnte nicht aktualisiert werden.", error);
      }
    }

    const identity = getUserIdentityData(user, nameDetails);

    requireCurrentUser(user);
    const updatePayload = getChangedIdentityFields(data, identity);
    const shouldClearPendingEmail = Boolean(
      data?.pendingEmail
      && (!hasProvider(user, "password")
        || !data.pendingEmailFrom
        || String(data.pendingEmailFrom).toLowerCase() !== identity.email.toLowerCase()
        || String(data.pendingEmail).trim().toLowerCase() === identity.email.toLowerCase())
    );

    const shouldDeleteLinkedRequest = isPersonLinked(data)
      && Object.prototype.hasOwnProperty.call(data, "personLinkRequest");

    if (shouldClearPendingEmail) {
      updatePayload.pendingEmail = fieldValue.delete();
      updatePayload.pendingEmailFrom = fieldValue.delete();
    }

    if (shouldDeleteLinkedRequest) {
      updatePayload.personLinkRequest = fieldValue.delete();
    }

    if (Object.keys(updatePayload).length) {
      const payload = {
        ...updatePayload,
        updatedAt: fieldValue.serverTimestamp()
      };
      let pendingEmailReplaced = false;
      let currentData;
      if (shouldClearPendingEmail) {
        await db.runTransaction(async (transaction) => {
          const current = await transaction.get(userDoc);
          requireCurrentUser(user);
          currentData = current.data() || {};
          pendingEmailReplaced = currentData.pendingEmail !== data.pendingEmail
            || currentData.pendingEmailFrom !== data.pendingEmailFrom;
          const latestPayload = { ...payload };
          if (pendingEmailReplaced) {
            delete latestPayload.pendingEmail;
            delete latestPayload.pendingEmailFrom;
          }
          transaction.set(userDoc, latestPayload, { merge: true });
        });
      } else {
        await userDoc.set(payload, { merge: true });
      }

      const cacheData = {
        ...(currentData || data),
        ...getChangedIdentityFields(data, identity)
      };

      if (shouldDeleteLinkedRequest) {
        delete cacheData.personLinkRequest;
      }

      if (shouldClearPendingEmail && !pendingEmailReplaced) {
        delete cacheData.pendingEmail;
        delete cacheData.pendingEmailFrom;
      }

      return writeUserDocCache(user.uid, cacheData, cacheOptions);
    }

    return writeUserDocCache(user.uid, data, cacheOptions);
  }

  async function initLinkStatus(auth, userData) {
    const user = auth.currentUser;

    if (!user || !window.firebase.firestore) {
      updateLinkStatusUi(null);
      return;
    }

    try {
      const data = userData || await loadCurrentUserData(user);
      if (isCurrentUser(user)) updateLinkStatusUi(data);
    } catch (error) {
      // Keep the previous indicators on a failed refresh.
    }
  }

  function isPersonLinked(data) {
    return window.LifesavingPersonLinks.hasAccountLink(data);
  }

  function hasPendingLinkRequest(data) {
    const requestStatus = data?.personLinkRequest?.status;

    return Boolean(data?.personLinkStatus === "requested" || requestStatus === "requested");
  }

  function hasOpenLinkIssue(data) {
    return data?.personLinkIssue?.status === "reported";
  }

  function hasRejectedLinkRequest(data) {
    const requestStatus = data?.personLinkRequest?.status;

    return Boolean(data?.personLinkStatus === "rejected" || requestStatus === "rejected");
  }

  function hasChecklistValue(value) {
    return typeof value === "string" ? value.trim().length > 0 : Boolean(value);
  }

  function getAccountChecklistItems(data) {
    const linked = isPersonLinked(data);
    const requestSubmitted = linked || hasPendingLinkRequest(data);
    const dlrgBranchAdded = hasChecklistValue(data?.dlrgBranch);
    const birthDateAdded = hasChecklistValue(data?.birthDate);
    const genderAdded = hasChecklistValue(data?.gender);

    return [
      { key: "name", complete: hasChecklistValue(getNameDetailsFromData(data).displayName) },
      { key: "linkRequest", complete: requestSubmitted },
      { key: "dlrgBranch", complete: dlrgBranchAdded },
      { key: "birthDate", complete: birthDateAdded },
      { key: "gender", complete: genderAdded }
    ];
  }

  function isAccountChecklistComplete(data) {
    if (!data) {
      return false;
    }

    const items = getAccountChecklistItems(data);

    return items.length > 0 && items.every((item) => item.complete);
  }

  function getMissingAccountCounts(data) {
    return accountIndicators?.profileCounts(data, isPersonLinked(data));
  }

  function updateAccountChecklist(data) {
    const hasLoadedData = Boolean(data);
    const items = getAccountChecklistItems(data || {});
    const completed = items.filter((item) => item.complete).length;
    const total = items.length;
    const percentage = total ? Math.round((completed / total) * 100) : 0;
    const isComplete = hasLoadedData && isAccountChecklistComplete(data);

    document.querySelectorAll("[data-account-checklist]").forEach((checklist) => {
      if (!hasLoadedData) {
        checklist.classList.add("is-hidden");
        checklist.hidden = true;
        checklist.setAttribute("aria-hidden", "true");
        return;
      }

      const count = checklist.querySelector("[data-checklist-count]");
      const progress = checklist.querySelector("[data-checklist-progress]");

      if (count) {
        count.textContent = `${percentage} %`;
      }

      if (progress) {
        progress.style.width = `${percentage}%`;
        progress.parentElement.setAttribute("aria-valuenow", String(percentage));
      }

      const shouldHide = isComplete;
      checklist.classList.toggle("is-hidden", shouldHide);
      checklist.hidden = shouldHide;
      checklist.setAttribute("aria-hidden", String(shouldHide));

      items.forEach((item) => {
        const element = checklist.querySelector(`[data-check-item="${item.key}"]`);

        if (element) {
          element.hidden = item.complete;
          element.setAttribute("aria-hidden", String(item.complete));
        }
      });
    });
  }

  function updateText(selector, text) {
    document.querySelectorAll(selector).forEach((element) => {
      element.textContent = text;
    });
  }

  function updateLinkStatusUi(data, { preview = false } = {}) {
    // A preview without a link can predate an archive match or omit its ID.
    if (preview && page === "app" && !isPersonLinked(data)) return;
    if (!preview || !accountIndicators?.hasProfile()) accountIndicators?.renderProfile(data && getMissingAccountCounts(data));
    updateAccountChecklist(data);
  }

  async function initAdminStatus(auth, userData, claims = {}) {
    const user = auth.currentUser;

    if (!user) {
      updateRoleUi(getDefaultAccountRole());
      return;
    }

    const data = userData || await loadCurrentUserData(user) || {};
    if (!isCurrentUser(user)) return;
    const role = getAccountRole(data, claims);
    updateRoleUi(role);
    if (page === "admin-accounts") await initAdminAccounts(auth, role);
    if (page === "app" && role.isAdmin) {
      initAdminAccountBadge?.(auth);
      clubNotifications?.start(auth);
    }
  }

  function updateRoleUi(role = getDefaultAccountRole()) {
    if (!role.isAdmin) {
      clubNotifications?.stop();
      stopAdminAccountBadge?.();
    }
    const visibility = {
      "data-admin-only": role.isAdmin,
      "data-non-admin-only": !role.isAdmin,
      "data-organizer-only": role.isOrganizer,
      "data-trainer-only": role.isTrainer,
      "data-athlete-only": role.isAthlete,
    };
    Object.entries(visibility).forEach(([attribute, visible]) => {
      document.querySelectorAll(`[${attribute}]`).forEach((element) => {
        element.classList.toggle("is-hidden", !visible);
      });
    });
    document.querySelectorAll("[data-account-type-card]").forEach((element) => {
      updateAdminAccountCardRole(element, role.value);
    });
    document.querySelectorAll(".dashboard-header, [data-account-role]").forEach((element) => {
      setAdminAccountRoleAppearance(element, role.value);
    });
    updateText("[data-account-role]", role.label);
    if (typeof window.refreshSettingsMenu === "function") window.refreshSettingsMenu();
  }

  function getLinkRequestIdentityHint(request = {}, data = {}) {
    return String(
      request.identityHint
      || data?.personLinkRequest?.identityHint
      || data?.personLinkIdentityHint
      || ""
    ).trim();
  }

  function hasLegacyLinkRequestFields(request = {}) {
    return [
      "firstCompetition",
      "lastCompetition",
      "decidedByUid",
      "decidedByEmail",
      "decidedAt",
      ...(request.status === "requested" ? [] : ["birthDate", "dlrgBranch"])
    ].some((fieldName) => Object.prototype.hasOwnProperty.call(request, fieldName));
  }

  async function cleanupLegacyLinkRequestFields(user, data = {}) {
    const request = data?.personLinkRequest || null;

    if (!user || !request || !window.firebase.firestore || !hasLegacyLinkRequestFields(request)) {
      return data || {};
    }

    const fieldValue = window.firebase.firestore.FieldValue;
    const cleanupPayload = {
      "personLinkRequest.firstCompetition": fieldValue.delete(),
      "personLinkRequest.lastCompetition": fieldValue.delete(),
      "personLinkRequest.decidedByUid": fieldValue.delete(),
      "personLinkRequest.decidedByEmail": fieldValue.delete(),
      "personLinkRequest.decidedAt": fieldValue.delete(),
      ...(request.status === "requested" ? {} : {
        "personLinkRequest.birthDate": fieldValue.delete(),
        "personLinkRequest.dlrgBranch": fieldValue.delete()
      }),
      updatedAt: fieldValue.serverTimestamp()
    };
    const cleanedRequest = { ...request };

    delete cleanedRequest.firstCompetition;
    delete cleanedRequest.lastCompetition;
    delete cleanedRequest.decidedByUid;
    delete cleanedRequest.decidedByEmail;
    delete cleanedRequest.decidedAt;

    if (request.status !== "requested") {
      delete cleanedRequest.birthDate;
      delete cleanedRequest.dlrgBranch;
    }

    await window.firebase.firestore().collection("users").doc(user.uid).update(cleanupPayload);

    return writeUserDocCache(user.uid, {
      ...data,
      personLinkRequest: cleanedRequest
    });
  }

  function hasInactiveLinkRequestData(data = {}) {
    const requestStatus = data?.personLinkRequest?.status;
    const accountStatus = data?.personLinkStatus;
    const hasActiveRequest = accountStatus === "requested" || requestStatus === "requested";

    return Boolean(
      !hasActiveRequest
      && (data?.personLinkRequest || data?.personLinkIdentityHint)
    );
  }

  async function cleanupInactiveLinkRequestData(user, data = {}) {
    if (!user || !window.firebase.firestore || !hasInactiveLinkRequestData(data)) {
      return data || {};
    }

    const fieldValue = window.firebase.firestore.FieldValue;

    await window.firebase.firestore().collection("users").doc(user.uid).update({
      personLinkRequest: fieldValue.delete(),
      personLinkIdentityHint: fieldValue.delete(),
      updatedAt: fieldValue.serverTimestamp()
    });

    const cleanedData = { ...data };

    delete cleanedData.personLinkRequest;
    delete cleanedData.personLinkIdentityHint;

    return writeUserDocCache(user.uid, cleanedData);
  }

  function hasFreshLogin(user) {
    const lastSignIn = Date.parse(user.metadata?.lastSignInTime || "");

    if (Number.isNaN(lastSignIn)) {
      return true;
    }

    return Date.now() - lastSignIn < 5 * 60 * 1000;
  }

  async function deleteCurrentAccount(auth, deleteButton) {
    const user = auth.currentUser;

    if (!user) {
      setDeleteMessage("Bitte logge dich erneut ein.", false);
      return;
    }

    if (!hasFreshLogin(user)) {
      setDeleteMessage("Bitte melde dich neu an und lösche das Konto direkt danach.", false);
      return;
    }

    const confirmed = window.confirm(
      "Konto wirklich löschen? Dein Konto und deine Einstellungen werden entfernt."
    );

    if (!confirmed) {
      return;
    }

    try {
      await requireDeletableAccount(user);
      setLoading(deleteButton, true, "Löschen...");

      if (window.firebase.firestore) {
        await window.ClubsStore.prepareAccountDeletion(window.firebase.firestore(), user.uid, window.firebase.firestore, () => requireCurrentUser(user));
        await window.LifesavingPersonLinks.deleteAccount(window.firebase.firestore(), user.uid, () => requireCurrentUser(user));
      }

      clearUserDocCache(user.uid);
      await user.delete();
      redirectToLogin();
    } catch (error) {
      setDeleteMessage(translateProfileSaveError(error), false);
    } finally {
      setLoading(deleteButton, false);
    }
  }

  function getProviderIds(user) {
    return (user.providerData || []).map((provider) => provider.providerId);
  }

  function hasProvider(user, providerId) {
    return getProviderIds(user).includes(providerId);
  }

  function getGoogleEmail(user) {
    return user.providerData?.find((provider) => provider.providerId === "google.com")?.email || "";
  }

  const profileFieldConfig = {
    displayName: {
      label: "Name",
      type: "name-parts",
      required: true,
      emptyLabel: "Nicht angegeben"
    },
    dlrgBranch: {
      label: "Gliederung",
      type: "text",
      autocomplete: "organization",
      emptyLabel: "Nicht angegeben"
    },
    birthDate: {
      label: "Geburtsdatum",
      type: "date",
      canDelete: true,
      emptyLabel: "Nicht angegeben"
    },
    gender: {
      label: "Geschlecht",
      type: "radio",
      canDelete: true,
      emptyLabel: "Nicht angegeben",
      options: [
        { value: "weiblich", label: "Weiblich" },
        { value: "maennlich", label: "Männlich" },
        { value: "", label: "Keine Angabe" }
      ]
    }
  };

  function getProfileFormValue(form, fieldName) {
    if (fieldName === "displayName") {
      return form?.elements.displayName?.value
        || formatFullName(form?.elements.firstName?.value, form?.elements.lastName?.value);
    }

    return form?.elements[fieldName]?.value || "";
  }

  function formatBirthDate(value) {
    if (!value) {
      return "";
    }

    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(year, month - 1, day);

    if (Number.isNaN(date.getTime())) {
      return value;
    }

    return date.toLocaleDateString("de-DE", {
      day: "2-digit",
      month: "long",
      year: "numeric"
    });
  }

  function formatProfileFieldValue(fieldName, value) {
    const config = profileFieldConfig[fieldName];
    const trimmedValue = String(value || "").trim();

    if (!trimmedValue) {
      return config?.emptyLabel || "Nicht angegeben";
    }

    if (fieldName === "birthDate") {
      return formatBirthDate(trimmedValue);
    }

    if (fieldName === "gender") {
      return config.options.find((option) => option.value === trimmedValue)?.label || trimmedValue;
    }

    return trimmedValue;
  }

  function updateProfileFieldList(form = document.querySelector("[data-profile-form]")) {
    if (!form) {
      return;
    }

    document.querySelectorAll("[data-profile-value]").forEach((element) => {
      const fieldName = element.dataset.profileValue;
      const value = getProfileFormValue(form, fieldName);

      element.textContent = formatProfileFieldValue(fieldName, value);
    });

    document.querySelectorAll("[data-profile-edit]").forEach((row) => {
      const fieldName = row.dataset.profileEdit;
      const shouldHighlight = form.dataset.profileDetailsLoaded === "true"
        && row.hasAttribute("data-highlight-field-when-empty")
        && !getProfileFormValue(form, fieldName).trim();

      row.classList.toggle("is-empty-highlight", shouldHighlight);
    });
  }

  function closeProfileFieldEditor() {
    const editor = document.querySelector("[data-profile-editor]");

    if (!editor) {
      return;
    }

    delete editor.dataset.activeField;
    editor.classList.add("is-hidden");
    editor.hidden = true;
    editor.setAttribute("aria-hidden", "true");

    document.querySelectorAll("[data-profile-edit]").forEach((row) => {
      row.classList.remove("is-active");
      row.setAttribute("aria-expanded", "false");
    });
  }

  function createProfileFieldControl(fieldName, form) {
    const config = profileFieldConfig[fieldName];
    const value = getProfileFormValue(form, fieldName);

    if (config.type === "name-parts") {
      const group = document.createElement("div");
      const firstNameInput = document.createElement("input");
      const lastNameInput = document.createElement("input");
      const firstNameField = document.createElement("span");
      const lastNameField = document.createElement("span");
      const firstNameLabel = document.createElement("span");
      const lastNameLabel = document.createElement("span");

      group.className = "profile-name-parts";
      group.dataset.profileNameParts = "";
      firstNameField.className = "profile-name-part";
      lastNameField.className = "profile-name-part";
      firstNameLabel.className = "profile-name-part-label";
      lastNameLabel.className = "profile-name-part-label";
      firstNameLabel.textContent = "Vorname";
      lastNameLabel.textContent = "Nachname";

      firstNameInput.name = "firstName";
      firstNameInput.type = "text";
      firstNameInput.value = normalizeNamePart(form?.elements.firstName?.value);
      firstNameInput.placeholder = "Vorname";
      firstNameInput.autocomplete = "given-name";
      firstNameInput.required = true;
      firstNameInput.minLength = 2;
      firstNameInput.setAttribute("aria-label", "Vorname");

      lastNameInput.name = "lastName";
      lastNameInput.type = "text";
      lastNameInput.value = normalizeNamePart(form?.elements.lastName?.value);
      lastNameInput.placeholder = "Nachname";
      lastNameInput.autocomplete = "family-name";
      lastNameInput.required = true;
      lastNameInput.minLength = 2;
      lastNameInput.setAttribute("aria-label", "Nachname");

      firstNameField.append(firstNameLabel, firstNameInput);
      lastNameField.append(lastNameLabel, lastNameInput);
      group.append(firstNameField, lastNameField);
      return group;
    }

    if (config.type === "radio") {
      const list = document.createElement("div");

      list.className = "profile-radio-list";
      list.setAttribute("role", "radiogroup");
      list.setAttribute("aria-label", config.label);
      list.addEventListener("change", () => {
        const editorForm = list.closest("form");

        if (editorForm?.requestSubmit) {
          editorForm.requestSubmit();
          return;
        }

        editorForm?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });

      config.options.forEach((option) => {
        const optionLabel = document.createElement("label");
        const radio = document.createElement("input");
        const marker = document.createElement("span");
        const text = document.createElement("span");

        optionLabel.className = "profile-radio-option";
        radio.type = "radio";
        radio.name = "profileFieldValue";
        radio.value = option.value;
        radio.checked = option.value === value;
        marker.className = "profile-radio-marker";
        marker.setAttribute("aria-hidden", "true");
        text.textContent = option.label;
        optionLabel.append(radio, marker, text);
        list.append(optionLabel);
      });

      return list;
    }

    if (config.type === "select") {
      const select = document.createElement("select");
      select.name = "profileFieldValue";

      config.options.forEach((option) => {
        const optionElement = document.createElement("option");
        optionElement.value = option.value;
        optionElement.textContent = option.label;
        select.appendChild(optionElement);
      });

      select.value = value;
      return select;
    }

    const input = document.createElement("input");
    input.name = "profileFieldValue";
    input.type = config.type;
    input.value = value;

    if (config.autocomplete) {
      input.autocomplete = config.autocomplete;
    }

    if (config.required) {
      input.required = true;
    }

    if (fieldName === "displayName") {
      input.minLength = 2;
    }

    return input;
  }

  function getProfileEditorValue(control, config) {
    if (config.type === "radio") {
      return document.querySelector('[name="profileFieldValue"]:checked')?.value || "";
    }

    return config.type === "text" || config.type === "email"
      ? control.value.trim()
      : control.value;
  }

  function openProfileFieldEditor(fieldName, form) {
    const config = profileFieldConfig[fieldName];
    const editor = document.querySelector("[data-profile-editor]");
    const editorLabel = document.querySelector("[data-profile-editor-label]");
    const editorControl = document.querySelector("[data-profile-editor-control]");
    const editorHelp = document.querySelector("[data-profile-editor-help]");
    const deleteButton = document.querySelector("[data-profile-edit-delete]");
    const activeRow = document.querySelector(`[data-profile-edit="${fieldName}"]`);

    if (!config || !editor || !editorLabel || !editorControl || !deleteButton || !activeRow) {
      return;
    }

    activeRow.insertAdjacentElement("afterend", editor);
    editor.dataset.activeField = fieldName;
    editor.classList.toggle("is-choice-editor", config.type === "radio");
    editor.classList.toggle("is-name-editor", config.type === "name-parts");
    editorLabel.textContent = config.label;
    if (editorHelp) {
      editorHelp.textContent = config.help || "";
      editorHelp.classList.toggle("is-hidden", !config.help);
    }
    editorControl.replaceChildren(createProfileFieldControl(fieldName, form));
    deleteButton.hidden = !config.canDelete;
    deleteButton.disabled = !config.canDelete;

    editor.classList.remove("is-hidden");
    editor.hidden = false;
    editor.setAttribute("aria-hidden", "false");

    document.querySelectorAll("[data-profile-edit]").forEach((row) => {
      const isActive = row.dataset.profileEdit === fieldName;

      row.classList.toggle("is-active", isActive);
      row.setAttribute("aria-expanded", String(isActive));
    });

    editorControl.querySelector("input, select")?.focus();
  }

  function initProfileFieldEditor(profileForm, auth) {
    const editorForm = document.querySelector("[data-profile-field-form]");
    const cancelButton = document.querySelector("[data-profile-edit-cancel]");
    const deleteButton = document.querySelector("[data-profile-edit-delete]");

    if (!profileForm || !editorForm || profileForm.dataset.fieldEditorAttached) {
      return;
    }

    profileForm.dataset.fieldEditorAttached = "true";

    document.querySelectorAll("[data-profile-edit]").forEach((row) => {
      row.addEventListener("click", () => {
        const editor = document.querySelector("[data-profile-editor]");
        const isSameOpenField = editor?.dataset.activeField === row.dataset.profileEdit && !editor.hidden;

        if (isSameOpenField) {
          closeProfileFieldEditor();
          return;
        }

        openProfileFieldEditor(row.dataset.profileEdit, profileForm);
      });
    });

    editorForm.addEventListener("submit", (event) => saveProfileField(event, auth, profileForm));
    cancelButton?.addEventListener("click", () => closeProfileFieldEditor());
    deleteButton?.addEventListener("click", () => deleteProfileField(auth, profileForm));
  }

  async function saveProfileField(event, auth, profileForm) {
    event.preventDefault();
    const editingUser = auth.currentUser;

    const editor = document.querySelector("[data-profile-editor]");
    const saveButton = document.querySelector("[data-profile-edit-save]");
    const fieldName = editor?.dataset.activeField;
    const config = profileFieldConfig[fieldName];
    const control = config?.type === "name-parts"
      ? document.querySelector("[data-profile-name-parts]")
      : document.querySelector('[name="profileFieldValue"]');

    if (!fieldName || !config || !control || !profileForm.elements[fieldName]) {
      return;
    }

    if (config.type === "name-parts") {
      const firstNameInput = control.querySelector('[name="firstName"]');
      const lastNameInput = control.querySelector('[name="lastName"]');

      if (firstNameInput?.reportValidity && !firstNameInput.reportValidity()) {
        return;
      }

      if (lastNameInput?.reportValidity && !lastNameInput.reportValidity()) {
        return;
      }

      const nextNameDetails = normalizeNameDetails({
        firstName: firstNameInput?.value,
        lastName: lastNameInput?.value
      });

      if (!nextNameDetails.firstName || !nextNameDetails.lastName) {
        setProfileMessage("Vorname und Nachname dürfen nicht leer sein.", false);
        return;
      }

      const previousNameDetails = {
        firstName: profileForm.elements.firstName?.value || "",
        lastName: profileForm.elements.lastName?.value || "",
        displayName: profileForm.elements.displayName.value
      };

      profileForm.elements.firstName.value = nextNameDetails.firstName;
      profileForm.elements.lastName.value = nextNameDetails.lastName;
      profileForm.elements.displayName.value = nextNameDetails.displayName;

      const saved = await persistProfileDetails(auth, profileForm, saveButton);
      if (!isCurrentUser(editingUser)) return;
      if (saved) {
        closeProfileFieldEditor();
      } else {
        profileForm.elements.firstName.value = previousNameDetails.firstName;
        profileForm.elements.lastName.value = previousNameDetails.lastName;
        profileForm.elements.displayName.value = previousNameDetails.displayName;
        updateProfileFieldList(profileForm);
      }

      return;
    }

    if (control.reportValidity && !control.reportValidity()) {
      return;
    }

    const value = getProfileEditorValue(control, config);

    if (config.required && !value) {
      setProfileMessage(`${config.label} darf nicht leer sein.`, false);
      return;
    }

    const previousValue = profileForm.elements[fieldName].value;

    profileForm.elements[fieldName].value = value;

    const saved = await persistProfileDetails(auth, profileForm, saveButton);
    if (!isCurrentUser(editingUser)) return;
    if (saved) {
      closeProfileFieldEditor();
    } else {
      profileForm.elements[fieldName].value = previousValue;
      updateProfileFieldList(profileForm);
    }
  }

  async function deleteProfileField(auth, profileForm) {
    const editingUser = auth.currentUser;
    const editor = document.querySelector("[data-profile-editor]");
    const deleteButton = document.querySelector("[data-profile-edit-delete]");
    const fieldName = editor?.dataset.activeField;
    const config = profileFieldConfig[fieldName];

    if (!fieldName || !config?.canDelete || !profileForm.elements[fieldName]) {
      return;
    }

    const previousValue = profileForm.elements[fieldName].value;

    profileForm.elements[fieldName].value = "";

    const saved = await persistProfileDetails(auth, profileForm, deleteButton);
    if (!isCurrentUser(editingUser)) return;
    if (saved) {
      closeProfileFieldEditor();
    } else {
      profileForm.elements[fieldName].value = previousValue;
      updateProfileFieldList(profileForm);
    }
  }

  function fillAccountManagementForms(user) {
    const profileForm = document.querySelector("[data-profile-form]");

    if (!profileForm) {
      return;
    }

    const nameDetails = getNameDetailsFromData(readUserDocCache(user.uid), user);

    if (profileForm.elements.firstName) {
      profileForm.elements.firstName.value = nameDetails.firstName;
    }

    if (profileForm.elements.lastName) {
      profileForm.elements.lastName.value = nameDetails.lastName;
    }

    profileForm.elements.displayName.value = nameDetails.displayName;
    updateProfileFieldList(profileForm);
  }

  function updateEmptyProfileFieldHighlights(form = document.querySelector("[data-profile-form]")) {
    if (!form || form.dataset.profileDetailsLoaded !== "true") {
      return;
    }

    form.querySelectorAll("[data-highlight-when-empty]").forEach((input) => {
      input.classList.toggle("is-empty-highlight", !input.value.trim());
    });

    updateProfileFieldList(form);
  }

  function clearEmptyProfileFieldHighlights(form = document.querySelector("[data-profile-form]")) {
    if (!form) {
      return;
    }

    form.querySelectorAll("[data-highlight-when-empty]").forEach((input) => {
      input.classList.remove("is-empty-highlight");
    });

    document.querySelectorAll("[data-highlight-field-when-empty]").forEach((row) => {
      row.classList.remove("is-empty-highlight");
    });
  }

  function updateGoogleProviderStatus(user) {
    const status = document.querySelector("[data-google-provider-status]");
    const button = document.querySelector("[data-google-link]");
    const unlinkButton = document.querySelector("[data-google-unlink]");
    const googleProviderItem = document.querySelector("[data-google-provider-item]");

    if (!status || !button || !user) {
      return;
    }

    const googleLinked = hasProvider(user, "google.com");
    const passwordLinked = hasProvider(user, "password");
    const hasEmailFallback = passwordLinked && Boolean(user.emailVerified);

    setProviderStatusClass(googleProviderItem, googleLinked ? "active" : "inactive");
    button.disabled = googleLinked && !hasEmailFallback;
    updatePasswordProviderStatus(user);
    if (unlinkButton) {
      unlinkButton.classList.toggle("is-hidden", !googleLinked);
      unlinkButton.disabled = !hasEmailFallback;
      unlinkButton.title = hasEmailFallback
        ? ""
        : "Erst möglich, wenn ein bestätigtes E-Mail-Konto vorhanden ist.";
      unlinkButton.setAttribute("aria-disabled", String(!hasEmailFallback));
      unlinkButton.textContent = "Google-Konto abmelden";
      unlinkButton.dataset.defaultHtml = "Google-Konto abmelden";
    }

    if (googleLinked) {
      updateText("[data-google-provider-summary]", getGoogleEmail(user) || "Google-Konto aktiv");
      status.textContent = hasEmailFallback
        ? "Google ist aktiv. Du kannst das Google-Konto wechseln oder abmelden, weil ein bestätigtes E-Mail-Konto vorhanden ist."
        : "Google ist aktiv. Zum Wechseln oder Abmelden brauchst du zuerst ein bestätigtes E-Mail-Konto.";
      button.textContent = "Google-Konto wechseln";
      button.dataset.defaultHtml = "Google-Konto wechseln";
      return;
    }

    updateText("[data-google-provider-summary]", "Nicht verbunden");
    status.textContent = "Dieses Konto ist noch nicht mit Google verbunden.";
    button.textContent = "Google-Konto hinzufügen";
    button.dataset.defaultHtml = "Google-Konto hinzufügen";
  }

  function setProviderStatusClass(element, status) {
    if (!element) {
      return;
    }

    element.classList.toggle("is-provider-active", status === "active");
    element.classList.toggle("is-provider-warning", status === "warning");
    element.classList.toggle("is-provider-inactive", status === "inactive");
  }

  function setPasswordFormOpen(form, isOpen) {
    if (!form) {
      return;
    }

    form.dataset.editing = String(isOpen);
    form.classList.toggle("is-hidden", !isOpen);
    form.hidden = !isOpen;
    form.setAttribute("aria-hidden", String(!isOpen));
  }

  function updatePasswordProviderStatus(user) {
    const form = document.querySelector("[data-password-form]");
    const help = document.querySelector("[data-password-provider-help]");
    const passwordProviderItem = document.querySelector("[data-password-provider-item]");
    const currentPasswordRow = document.querySelector("[data-current-password-row]");
    const editButton = document.querySelector("[data-password-edit]");
    const submitButton = form?.querySelector('button[type="submit"]');
    const currentPasswordInput = form?.elements.currentPassword;
    const emailInput = form?.elements.email;
    const emailRow = document.querySelector("[data-password-email-row]");
    const emailEditButton = document.querySelector("[data-password-email-edit]");
    const verificationButton = document.querySelector("[data-password-verification]");
    const unlinkButton = document.querySelector("[data-password-unlink]");

    if (!user) {
      return;
    }

    const passwordLinked = hasProvider(user, "password");
    const googleLinked = hasProvider(user, "google.com");
    const emailLabel = user.email || "keine E-Mail-Adresse";
    const passwordVerified = passwordLinked && Boolean(user.emailVerified);
    const editLabel = passwordLinked ? "Passwort ändern" : "E-Mail-Konto hinzufügen";
    const submitLabel = passwordLinked ? "Passwort speichern" : "E-Mail-Konto hinzufügen";
    const formIsOpen = form?.dataset.editing === "true";
    const pendingEmail = passwordLinked ? String(readUserDocCache(user.uid)?.pendingEmail || "").trim() : "";
    const emailChangePending = pendingEmail && pendingEmail.toLowerCase() !== user.email?.toLowerCase();
    const passwordStatus = !passwordLinked ? "inactive" : (passwordVerified && !emailChangePending ? "active" : "warning");

    setProviderStatusClass(passwordProviderItem, passwordStatus);
    updateText(
      "[data-password-provider-summary]",
      passwordLinked ? emailLabel : "Nicht eingerichtet"
    );

    if (help) {
      help.hidden = passwordVerified && !emailChangePending;
      if (!passwordLinked) {
        help.textContent = "Gib eine E-Mail-Adresse und ein Passwort ein, um eine weitere Anmeldemethode hinzuzufügen.";
      } else if (emailChangePending) {
        help.textContent = `Neue Adresse: ${pendingEmail} · Bestätigung ausstehend.`;
      } else {
        help.textContent = "Bitte bestätige deine Passwort-Mail über den Link in deinem Postfach.";
      }
    }

    if (emailRow) emailRow.hidden = passwordLinked;
    if (emailInput) {
      emailInput.disabled = passwordLinked;
      emailInput.required = !passwordLinked;
    }
    if (emailEditButton) {
      emailEditButton.hidden = !passwordLinked || formIsOpen;
      if (!passwordLinked) setPasswordEmailFormOpen(false);
    }

    if (currentPasswordRow) {
      currentPasswordRow.hidden = !passwordLinked;
    }

    if (currentPasswordInput) {
      currentPasswordInput.required = passwordLinked;

      if (!passwordLinked) {
        currentPasswordInput.value = "";
      }
    }

    if (submitButton) {
      submitButton.textContent = submitLabel;
      submitButton.dataset.defaultHtml = submitLabel;
    }

    if (editButton) {
      editButton.textContent = editLabel;
      editButton.dataset.defaultHtml = editLabel;
      editButton.classList.toggle("is-hidden", formIsOpen);
    }

    setPasswordFormOpen(form, formIsOpen);
    verificationButton?.classList.toggle("is-hidden", formIsOpen || !passwordLinked || passwordVerified);
    unlinkButton?.classList.toggle("is-hidden", formIsOpen || !passwordLinked || !googleLinked);
  }

  function openPasswordForm(auth) {
    const form = document.querySelector("[data-password-form]");

    setPasswordEmailFormOpen(false);
    setPasswordFormOpen(form, true);
    updatePasswordProviderStatus(auth.currentUser);

    const firstVisibleInput = Array.from(form?.querySelectorAll("input") || [])
      .find((input) => !input.closest("[hidden]"));

    firstVisibleInput?.focus({ preventScroll: true });
  }

  function setPasswordEmailFormOpen(isOpen, email = "") {
    const form = document.querySelector("[data-password-email-form]");
    if (!form) return;
    form.hidden = !isOpen;
    form.elements.email.value = email;
    document.querySelector("[data-password-email-edit]")?.setAttribute("aria-expanded", String(isOpen));
    if (isOpen) form.elements.email.focus();
  }

  async function savePasswordEmail(event, auth) {
    event.preventDefault();
    const user = auth.currentUser;
    if (!user || !hasProvider(user, "password")) return;
    const form = event.currentTarget;
    const email = form.elements.email.value.trim();
    if (!email) return;
    const button = form.querySelector('button[type="submit"]');
    if (button?.disabled) return;
    try {
      setLoading(button, true, "Speichern...");
      await user.reload();
      requireCurrentUser(user);
      if (email.toLowerCase() === user.email?.toLowerCase()) {
        await saveIdentitySnapshot(user, null);
        setPasswordEmailFormOpen(false);
        updatePasswordProviderStatus(user);
        setPasswordMessage("Ausstehende E-Mail-Änderung verworfen.", true);
        return;
      }
      await user.verifyBeforeUpdateEmail(email, { url: getVerificationRedirectUrl() });
      requireCurrentUser(user);
      await saveIdentitySnapshot(user, email);
      setPasswordEmailFormOpen(false);
      updatePasswordProviderStatus(user);
      setPasswordMessage(`Bestätige die neue Passwort-Mail über den Link an ${email}.`, true);
    } catch (error) {
      setPasswordMessage(translateProfileSaveError(error), false);
    } finally {
      setLoading(button, false);
    }
  }

  function closePasswordForm(auth) {
    const form = document.querySelector("[data-password-form]");

    form?.reset();
    setPasswordFormOpen(form, false);
    updatePasswordProviderStatus(auth.currentUser);
  }

  function initSecurityAccordion() {
    const items = Array.from(document.querySelectorAll(".security-field-item"));

    items.forEach((item) => {
      if (item.dataset.accordionAttached) {
        return;
      }

      item.dataset.accordionAttached = "true";
      item.addEventListener("toggle", () => {
        if (!item.open) {
          return;
        }

        items.forEach((otherItem) => {
          if (otherItem !== item) {
            otherItem.open = false;
          }
        });
      });
    });
  }

  async function initAccountManagement(auth, userData) {
    const profileForm = document.querySelector("[data-profile-form]");
    const passwordForm = document.querySelector("[data-password-form]");
    const googleLinkButton = document.querySelector("[data-google-link]");
    const googleUnlinkButton = document.querySelector("[data-google-unlink]");
    const passwordEditButton = document.querySelector("[data-password-edit]");
    const passwordCancelButton = document.querySelector("[data-password-cancel]");
    const passwordVerificationButton = document.querySelector("[data-password-verification]");
    const passwordUnlinkButton = document.querySelector("[data-password-unlink]");

    initSecurityAccordion();

    if (profileForm && !profileForm.dataset.listenerAttached) {
      profileForm.dataset.listenerAttached = "true";
      profileForm.addEventListener("submit", (event) => saveProfileDetails(event, auth));
      initProfileFieldEditor(profileForm, auth);
      profileForm.querySelectorAll("[data-highlight-when-empty]").forEach((input) => {
        input.addEventListener("input", () => {
          if (profileForm.dataset.profileDetailsLoaded === "true") {
            updateEmptyProfileFieldHighlights(profileForm);
          }
        });
        input.addEventListener("change", () => {
          if (profileForm.dataset.profileDetailsLoaded === "true") {
            updateEmptyProfileFieldHighlights(profileForm);
          }
        });
      });
    }

    if (passwordForm && !passwordForm.dataset.listenerAttached) {
      passwordForm.dataset.listenerAttached = "true";
      passwordForm.addEventListener("submit", (event) => changeAccountPassword(event, auth));
      document.querySelector("[data-password-email-form]")?.addEventListener("submit", (event) => savePasswordEmail(event, auth));
      document.querySelector("[data-password-email-edit]")?.addEventListener("click", () => {
        const user = auth.currentUser;
        if (!user || !hasProvider(user, "password")) return;
        const isOpen = document.querySelector("[data-password-email-form]")?.hidden;
        setPasswordMessage("");
        setPasswordEmailFormOpen(isOpen, isOpen ? readUserDocCache(user.uid)?.pendingEmail || user.email : "");
      });
      document.querySelector("[data-password-email-cancel]")?.addEventListener("click", () => {
        setPasswordEmailFormOpen(false);
        document.querySelector("[data-password-email-edit]")?.focus();
      });
    }

    if (passwordEditButton && !passwordEditButton.dataset.listenerAttached) {
      passwordEditButton.dataset.listenerAttached = "true";
      passwordEditButton.addEventListener("click", () => openPasswordForm(auth));
    }

    if (passwordCancelButton && !passwordCancelButton.dataset.listenerAttached) {
      passwordCancelButton.dataset.listenerAttached = "true";
      passwordCancelButton.addEventListener("click", () => closePasswordForm(auth));
    }

    if (googleLinkButton && !googleLinkButton.dataset.listenerAttached) {
      googleLinkButton.dataset.listenerAttached = "true";
      googleLinkButton.addEventListener("click", () => manageGoogleAccount(auth, googleLinkButton));
    }

    if (googleUnlinkButton && !googleUnlinkButton.dataset.listenerAttached) {
      googleUnlinkButton.dataset.listenerAttached = "true";
      googleUnlinkButton.addEventListener("click", () => unlinkGoogleAccount(auth, googleUnlinkButton));
    }

    if (passwordVerificationButton && !passwordVerificationButton.dataset.listenerAttached) {
      passwordVerificationButton.dataset.listenerAttached = "true";
      passwordVerificationButton.addEventListener("click", () => sendPasswordVerification(auth, passwordVerificationButton));
    }

    if (passwordUnlinkButton && !passwordUnlinkButton.dataset.listenerAttached) {
      passwordUnlinkButton.dataset.listenerAttached = "true";
      passwordUnlinkButton.addEventListener("click", () => unlinkPasswordAccount(auth, passwordUnlinkButton));
    }

    await loadAccountProfileDetails(auth, userData);
    updatePasswordProviderStatus(auth.currentUser);
  }

  function getOptionalProfileDetails(form) {
    return {
      dlrgBranch: normalizeDlrgBranchName(form.elements.dlrgBranch?.value),
      birthDate: form.elements.birthDate?.value || "",
      gender: form.elements.gender?.value || ""
    };
  }

  function haveOptionalProfileDetailsChanged(user, details) {
    const cachedData = readUserDocCache(user.uid);

    if (!cachedData) {
      return true;
    }

    const storedDetails = getProfileDetailsFromData(cachedData);

    const storedRawBranch = String(cachedData.dlrgBranch || "").trim();

    return details.dlrgBranch !== storedDetails.dlrgBranch
      || (storedRawBranch && details.dlrgBranch !== storedRawBranch)
      || details.birthDate !== storedDetails.birthDate
      || details.gender !== storedDetails.gender;
  }

  function haveNameDetailsChanged(user, nameDetails) {
    const cachedData = readUserDocCache(user.uid);

    if (!cachedData) {
      return true;
    }

    const storedNameDetails = getNameDetailsFromData(cachedData, user);

    return nameDetails.firstName !== storedNameDetails.firstName
      || nameDetails.lastName !== storedNameDetails.lastName
      || nameDetails.displayName !== storedNameDetails.displayName;
  }

  async function loadAccountProfileDetails(auth, userData) {
    const user = auth.currentUser;
    const profileForm = document.querySelector("[data-profile-form]");

    if (!user || !profileForm || !window.firebase.firestore) {
      return;
    }

    try {
      profileForm.dataset.profileDetailsLoaded = "false";
      clearEmptyProfileFieldHighlights(profileForm);

      const data = userData || await loadCurrentUserData(user) || {};
      const details = await syncProfileDetailsFromLinkRequest(user, data);
      const nameDetails = getNameDetailsFromData(data, user);
      if (profileForm.elements.firstName) {
        profileForm.elements.firstName.value = nameDetails.firstName;
      }

      if (profileForm.elements.lastName) {
        profileForm.elements.lastName.value = nameDetails.lastName;
      }

      if (profileForm.elements.displayName) {
        profileForm.elements.displayName.value = nameDetails.displayName;
      }

      if (profileForm.elements.dlrgBranch) {
        profileForm.elements.dlrgBranch.value = details.dlrgBranch;
      }

      if (profileForm.elements.birthDate) {
        profileForm.elements.birthDate.value = details.birthDate;
      }

      if (profileForm.elements.gender) {
        profileForm.elements.gender.value = details.gender;
      }

      profileForm.dataset.profileDetailsLoaded = "true";
      updateEmptyProfileFieldHighlights(profileForm);
      openRequestedProfileField(profileForm);
    } catch (error) {
      profileForm.dataset.profileDetailsLoaded = "false";
      setProfileMessage(translateFirestoreError(error), false);
    }
  }

  function openRequestedProfileField(profileForm) {
    if (profileForm.dataset.profileDetailsLoaded !== "true" || profileForm.dataset.requestedFieldOpened
      || window.location.hash !== "#persoenliche-daten") return;
    const field = new URLSearchParams(window.location.search).get("field");
    if (!["displayName", "dlrgBranch", "birthDate", "gender"].includes(field)) return;
    profileForm.dataset.requestedFieldOpened = "true";
    openProfileFieldEditor(field, profileForm);
  }

  function getProfileDetailsFromData(data) {
    return {
      dlrgBranch: normalizeDlrgBranchName(data.dlrgBranch),
      birthDate: data.birthDate || "",
      gender: data.gender || ""
    };
  }

  async function syncProfileDetailsFromLinkRequest(user, data) {
    return getProfileDetailsFromData(data);
  }

  async function persistProfileDetails(auth, form, button) {
    const user = auth.currentUser;
    const nameDetails = normalizeNameDetails({
      firstName: form.elements.firstName?.value,
      lastName: form.elements.lastName?.value,
      displayName: form.elements.displayName?.value
    });
    const displayName = nameDetails.displayName;
    const optionalProfileDetails = getOptionalProfileDetails(form);

    if (!user) {
      setProfileMessage("Bitte logge dich erneut ein.", false);
      return false;
    }

    if (form.elements.displayName) {
      form.elements.displayName.value = displayName;
    }

    const displayNameChanged = Boolean(displayName && displayName !== (user.displayName || ""));
    const nameDetailsChanged = haveNameDetailsChanged(user, nameDetails);
    const profileDetailsChanged = haveOptionalProfileDetailsChanged(user, optionalProfileDetails);

    if (!displayNameChanged && !nameDetailsChanged && !profileDetailsChanged) {
      setProfileMessage("Keine Ã„nderung zu speichern.", true);
      updateEmptyProfileFieldHighlights(form);
      return true;
    }

    if (form.dataset.profileSaving === "true") return false;
    const pendingList = document.querySelector("[data-profile-field-list]");
    try {
      form.dataset.profileSaving = "true";
      pendingList?.setAttribute?.("aria-busy", "true");
      pendingList?.setAttribute?.("inert", "");
      updateProfileFieldList(form);
      closeProfileFieldEditor();
      setProfileMessage("Kontodaten werden gespeichert …", true);
      setLoading(button, true, "Speichern...");

      if (displayNameChanged) {
        await user.updateProfile({ displayName });
      }

      await user.reload();
      requireCurrentUser(user);
      const updatedData = await saveIdentitySnapshot(
        user,
        undefined,
        optionalProfileDetails,
        nameDetails
      );
      updateAccountProfile(auth.currentUser);
      fillAccountManagementForms(auth.currentUser);
      await loadAccountProfileDetails(auth, updatedData);
      await initLinkStatus(auth, updatedData);
      requireCurrentUser(user);
      updateLinkManagementUi(updatedData);
      updateEmptyProfileFieldHighlights(form);

      setProfileMessage("Kontodaten gespeichert.", true);
      return true;
    } catch (error) {
      if (isCurrentUser(user)) setProfileMessage(translateProfileSaveError(error), false);
      return false;
    } finally {
      if (isCurrentUser(user)) {
        delete form.dataset.profileSaving;
        pendingList?.removeAttribute?.("inert");
        pendingList?.setAttribute?.("aria-busy", "false");
        setLoading(button, false);
      }
    }
  }

  async function saveProfileDetails(event, auth) {
    event.preventDefault();

    await persistProfileDetails(
      auth,
      event.currentTarget,
      event.currentTarget.querySelector('button[type="submit"]')
    );
  }

  async function saveIdentitySnapshot(user, pendingEmail, optionalProfileDetails, nameDetails = null) {
    requireCurrentUser(user);
    if (!window.firebase.firestore) {
      return null;
    }

    const cachedData = readUserDocCache(user.uid) || {};
    const identity = getUserIdentityData(user, nameDetails || getNameDetailsFromData(cachedData, user));
    const payload = {
      ...identity,
      updatedAt: window.firebase.firestore.FieldValue.serverTimestamp()
    };
    const cachePayload = { ...identity };

    if (optionalProfileDetails) {
      payload.dlrgBranch = optionalProfileDetails.dlrgBranch;
      payload.birthDate = optionalProfileDetails.birthDate;
      payload.gender = optionalProfileDetails.gender;
      payload.profileDetailsUpdatedAt = window.firebase.firestore.FieldValue.serverTimestamp();

      cachePayload.dlrgBranch = optionalProfileDetails.dlrgBranch;
      cachePayload.birthDate = optionalProfileDetails.birthDate;
      cachePayload.gender = optionalProfileDetails.gender;
    }

    if (pendingEmail === null) {
      payload.pendingEmail = window.firebase.firestore.FieldValue.delete();
      payload.pendingEmailFrom = window.firebase.firestore.FieldValue.delete();
    } else if (pendingEmail) {
      payload.pendingEmail = pendingEmail;
      payload.pendingEmailFrom = user.email || "";
      cachePayload.pendingEmail = pendingEmail;
      cachePayload.pendingEmailFrom = payload.pendingEmailFrom;
    }

    requireCurrentUser(user);
    const db = window.firebase.firestore();
    await db.runTransaction(async (transaction) => {
      const ref = db.collection("users").doc(user.uid);
      const snapshot = await transaction.get(ref);
      requireCurrentUser(user);
      transaction.set(ref, payload, { merge: true });
      window.LifesavingPersonLinks.syncClubProfile(transaction, db, user.uid, { ...(snapshot.data() || {}), ...cachePayload });
    });
    requireCurrentUser(user);
    if (nameDetails) window.LifesavingAccountAvatar?.setName?.(user.uid, identity.displayName);
    const updatedData = { ...cachedData, ...cachePayload };
    if (pendingEmail === null) {
      delete updatedData.pendingEmail;
      delete updatedData.pendingEmailFrom;
    }
    return writeUserDocCache(user.uid, updatedData);
  }

  async function changeAccountPassword(event, auth) {
    event.preventDefault();

    const user = auth.currentUser;
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    const currentPassword = form.elements.currentPassword?.value || "";
    const email = form.elements.email?.value.trim() || "";
    const newPassword = form.elements.newPassword.value;
    const repeatPassword = form.elements.repeatPassword.value;
    const passwordLinked = user ? hasProvider(user, "password") : false;

    if (!user) {
      setPasswordMessage("Bitte logge dich erneut ein.", false);
      return;
    }

    if (newPassword !== repeatPassword) {
      setPasswordMessage("Die neuen Passwörter stimmen nicht überein.", false);
      return;
    }

    if (newPassword.length < 8) {
      setPasswordMessage("Das neue Passwort muss mindestens 8 Zeichen haben.", false);
      return;
    }

    if (!passwordLinked && !email) {
      setPasswordMessage("Bitte gib eine E-Mail-Adresse für den Passwort-Login ein.", false);
      return;
    }

    if (passwordLinked && !currentPassword) {
      setPasswordMessage("Bitte gib dein altes Passwort ein.", false);
      return;
    }

    let verificationSent = false;

    try {
      setLoading(button, true, passwordLinked ? "Speichern..." : "Aktiviere...");

      if (passwordLinked) {
        const credential = window.firebase.auth.EmailAuthProvider.credential(user.email, currentPassword);
        await user.reauthenticateWithCredential(credential);
        await user.updatePassword(newPassword);
      } else {
        const credential = window.firebase.auth.EmailAuthProvider.credential(email, newPassword);
        await user.linkWithCredential(credential);
        await user.reload();
        requireCurrentUser(user);

        updateAccountProfile(user);
        updateGoogleProviderStatus(user);
        await saveIdentitySnapshot(user, null);

        if (!user.emailVerified) {
          await user.sendEmailVerification({
            url: getLoginRedirectUrl()
          });
          verificationSent = true;
        }
      }

      form.reset();
      setPasswordFormOpen(form, false);
      setPasswordMessage(
        passwordLinked
          ? "Passwort wurde geändert."
          : (verificationSent
            ? `E-Mail-Konto wurde angelegt. Die Bestätigungsmail wurde an ${user.email} gesendet. Google bleibt aktiv.`
            : "E-Mail-Konto wurde angelegt und ist bestätigt. Du kannst dich jetzt auch mit E-Mail und Passwort anmelden."),
        true
      );
    } catch (error) {
      setPasswordMessage(translateAuthError(error), false);
    } finally {
      setLoading(button, false);
      if (auth.currentUser) {
        updatePasswordProviderStatus(auth.currentUser);
      }
    }
  }

  async function manageGoogleAccount(auth, button) {
    const user = auth.currentUser;

    if (!user) {
      setGoogleAccountMessage("Bitte logge dich erneut ein.", false);
      return;
    }

    const provider = new window.firebase.auth.GoogleAuthProvider();

    provider.setCustomParameters({
      prompt: "select_account"
    });

    const googleLinked = hasProvider(user, "google.com");
    const passwordLinked = hasProvider(user, "password");
    let googleWasUnlinked = false;

    if (googleLinked && (!passwordLinked || !user.emailVerified)) {
      setGoogleAccountMessage(
        passwordLinked
          ? "Google-Konto wechseln ist erst möglich, wenn das E-Mail-Konto bestätigt ist."
          : "Google-Konto wechseln ist erst möglich, wenn zusätzlich ein bestätigtes E-Mail-Konto existiert.",
        false
      );
      return;
    }

    try {
      setLoading(button, true, "Google öffnet...");

      if (googleLinked && passwordLinked) {
        const confirmed = window.confirm(
          "Google-Konto wechseln? Dein Konto bleibt erhalten, weil E-Mail/Passwort weiterhin als Login vorhanden ist."
        );

        if (!confirmed) {
          return;
        }

        await user.unlink("google.com");
        googleWasUnlinked = true;
        updateAccountProfile(user);
      }

      await user.linkWithPopup(provider);
      await user.reload();
      updateAccountProfile(auth.currentUser);
      updateGoogleProviderStatus(auth.currentUser);
      await saveIdentitySnapshot(auth.currentUser);
      setGoogleAccountMessage(googleWasUnlinked ? "Google-Konto wurde gewechselt." : "Google-Konto wurde verbunden.", true);
    } catch (error) {
      setGoogleAccountMessage(
        googleWasUnlinked
          ? `${translateAuthError(error)} Du kannst dich weiterhin mit E-Mail und Passwort anmelden.`
          : translateAuthError(error),
        false
      );
    } finally {
      setLoading(button, false);
      if (auth.currentUser) {
        updateGoogleProviderStatus(auth.currentUser);
      }
    }
  }

  async function unlinkGoogleAccount(auth, button) {
    const user = auth.currentUser;

    if (!user) {
      setGoogleAccountMessage("Bitte logge dich erneut ein.", false);
      return;
    }

    if (!hasProvider(user, "google.com")) {
      setGoogleAccountMessage("Dieses Konto ist nicht mit Google verbunden.", false);
      return;
    }

    if (!hasProvider(user, "password") || !user.emailVerified) {
      setGoogleAccountMessage("Google kann erst abgemeldet werden, wenn ein bestätigtes E-Mail-Konto vorhanden ist.", false);
      return;
    }

    const confirmed = window.confirm("Google-Konto abmelden? Dein Login über E-Mail und Passwort bleibt erhalten.");

    if (!confirmed) {
      return;
    }

    try {
      setLoading(button, true, "Entferne...");
      await user.unlink("google.com");
      await user.reload();
      updateAccountProfile(auth.currentUser);
      updateGoogleProviderStatus(auth.currentUser);
      await saveIdentitySnapshot(auth.currentUser);
      setGoogleAccountMessage("Google-Konto wurde abgemeldet.", true);
    } catch (error) {
      setGoogleAccountMessage(translateAuthError(error), false);
    } finally {
      setLoading(button, false);
      if (auth.currentUser) {
        updateGoogleProviderStatus(auth.currentUser);
      }
    }
  }

  async function sendPasswordVerification(auth, button) {
    const user = auth.currentUser;

    if (!user) {
      setPasswordMessage("Bitte logge dich erneut ein.", false);
      return;
    }

    if (!hasProvider(user, "password")) {
      setPasswordMessage("Es ist noch kein E-Mail-Konto eingerichtet.", false);
      return;
    }

    if (user.emailVerified) {
      setPasswordMessage("Dieses E-Mail-Konto ist bereits bestätigt.", true);
      updatePasswordProviderStatus(user);
      return;
    }

    try {
      setLoading(button, true, "Sende...");
      await user.sendEmailVerification({
        url: getLoginRedirectUrl()
      });
      setPasswordMessage(`Bestätigungsmail wurde an ${user.email} gesendet.`, true);
    } catch (error) {
      setPasswordMessage(translateAuthError(error), false);
    } finally {
      setLoading(button, false);
      if (auth.currentUser) {
        updatePasswordProviderStatus(auth.currentUser);
      }
    }
  }

  async function unlinkPasswordAccount(auth, button) {
    const user = auth.currentUser;

    if (!user) {
      setPasswordMessage("Bitte logge dich erneut ein.", false);
      return;
    }

    if (!hasProvider(user, "password")) {
      setPasswordMessage("Es ist kein E-Mail-Konto eingerichtet.", false);
      return;
    }

    if (!hasProvider(user, "google.com")) {
      setPasswordMessage("Das E-Mail-Konto kann nicht entfernt werden, solange kein Google-Konto verbunden ist.", false);
      return;
    }

    const confirmed = window.confirm("E-Mail-Konto entfernen? Dein Google-Login bleibt erhalten.");

    if (!confirmed) {
      return;
    }

    try {
      setLoading(button, true, "Entferne...");
      await user.unlink("password");
      await user.reload();
      updateAccountProfile(auth.currentUser);
      updateGoogleProviderStatus(auth.currentUser);
      await saveIdentitySnapshot(auth.currentUser, null);
      setPasswordMessage("E-Mail-Konto wurde entfernt. Google bleibt aktiv.", true);
    } catch (error) {
      setPasswordMessage(translateAuthError(error), false);
    } finally {
      setLoading(button, false);
      if (auth.currentUser) {
        updatePasswordProviderStatus(auth.currentUser);
      }
    }
  }

  function getLinkManagementControls() {
    return {
      root: document.querySelector("[data-link-management]"),
      details: document.querySelector("[data-link-management-details]"),
      statusRow: document.querySelector("[data-link-management-status-row]"),
      title: document.querySelector("[data-link-management-title]"),
      text: document.querySelector("[data-link-management-text]"),
      openPanel: document.querySelector("[data-link-open-panel]"),
      requestedPanel: document.querySelector("[data-link-requested-panel]"),
      linkedPanel: document.querySelector("[data-link-linked-panel]"),
      withdrawButton: document.querySelector("[data-link-request-withdraw]"),
      unlinkButton: document.querySelector("[data-link-unlink]"),
      issueOpenButton: document.querySelector("[data-link-issue-open]"),
      issueWithdrawButton: document.querySelector("[data-link-issue-withdraw]"),
      issueCancelButton: document.querySelector("[data-link-issue-cancel]"),
      issueForm: document.querySelector("[data-link-issue-form]"),
      applyForm: document.querySelector("[data-link-apply-form]"),
      applyButton: document.querySelector("[data-link-apply]"),
      requirements: document.querySelector("[data-link-apply-requirements]")
    };
  }

  function setLinkManagementPanel(panel, shouldShow) {
    if (!panel) {
      return;
    }

    panel.classList.toggle("is-hidden", !shouldShow);
    panel.hidden = !shouldShow;
    panel.setAttribute("aria-hidden", String(!shouldShow));
  }

  function setLinkManagementControlsDisabled(isDisabled) {
    const controls = getLinkManagementControls();
    if (controls.root) controls.root.dataset.busy = String(isDisabled);
    controls.root?.querySelectorAll("button, textarea").forEach((control) => {
      control.disabled = isDisabled;
    });
    if (!isDisabled) updateLinkRequestAvailability(readUserDocCache(initFirebase().currentUser?.uid) || {});
  }

  function updateLinkRequestAvailability(data) {
    const controls = getLinkManagementControls();
    if (!controls.applyForm) return;
    const { missing } = window.LifesavingPersonLinks.requestDetails(data || {});
    const linked = isPersonLinked(data);
    setLinkManagementPanel(controls.applyForm, !linked);
    const hint = controls.applyForm.elements.identityHint;
    if (hint && controls.applyForm.dataset.hintDirty !== "true") hint.value = getLinkRequestIdentityHint({}, data);
    const hintTooLong = String(hint?.value || "").trim().length > 200;
    const busy = controls.root?.dataset.busy === "true";
    if (controls.applyButton) {
      controls.applyButton.disabled = busy || linked || missing.length > 0 || hintTooLong;
      if (!busy) controls.applyButton.textContent = hasPendingLinkRequest(data) ? "Anfrage aktualisieren" : "Verknüpfung beantragen";
    }
    if (controls.requirements) controls.requirements.textContent = missing.length
      ? `Ergänze zuerst unter Persönliche Daten: ${missing.join(", ")}.`
      : "Deine Pflichtangaben sind vollständig. Ein Admin prüft die Zuordnung nach dem Absenden.";
  }

  function setLinkManagementStatus(data) {
    const controls = getLinkManagementControls();
    const linked = isPersonLinked(data);
    const requested = hasPendingLinkRequest(data);
    const issueReported = hasOpenLinkIssue(data);
    const rejected = hasRejectedLinkRequest(data);
    let state = "open";
    let title = "Nicht verknüpft";
    let text = "Dein Konto ist noch nicht mit der Datenbank verknüpft.";

    if (linked && issueReported) {
      state = "issue";
      title = "Fehler gemeldet";
      text = "Deine Meldung wurde an den Adminbereich übermittelt.";
    } else if (linked) {
      state = "linked";
      title = "Verknüpft";
      text = "Dein Konto ist mit der Datenbank verknüpft.";
    } else if (requested) {
      state = "requested";
      title = "Anfrage gesendet";
      text = "Ein Admin prüft deine Anfrage zur Verknüpfung.";
    } else if (rejected) {
      state = "rejected";
      title = "Anfrage abgelehnt";
      text = "Du kannst die Angaben prüfen und erneut absenden.";
    }

    if (controls.title) {
      controls.title.textContent = title;
    }

    if (controls.text) {
      controls.text.textContent = text;
    }

    controls.root?.classList.remove("is-link-open", "is-link-requested", "is-link-linked", "is-link-issue", "is-link-rejected");
    controls.root?.classList.add(`is-link-${state}`);

    setLinkManagementPanel(controls.openPanel, state === "open" || state === "rejected");
    setLinkManagementPanel(controls.requestedPanel, state === "requested");
    setLinkManagementPanel(controls.linkedPanel, state === "linked" || state === "issue");

    if (controls.issueOpenButton) {
      controls.issueOpenButton.classList.toggle("is-hidden", state === "issue");
      controls.issueOpenButton.hidden = state === "issue";
    }

    if (controls.issueWithdrawButton) {
      controls.issueWithdrawButton.classList.toggle("is-hidden", state !== "issue");
      controls.issueWithdrawButton.hidden = state !== "issue";
    }

    if (controls.issueForm && state !== "linked") {
      closeLinkIssueForm();
    }

    return state;
  }

  function fillLinkRequestPreview(data) {
    const request = data?.personLinkRequest || {};
    const fullName = `${request.firstName || ""} ${request.lastName || ""}`.trim();

    updateText("[data-link-request-name]", fullName || "Nicht angegeben");
    updateText("[data-link-request-birth-date]", formatBirthDate(request.birthDate || data?.birthDate) || "Nicht angegeben");
    updateText("[data-link-request-gender]", request.gender
      ? formatProfileFieldValue("gender", request.gender)
      : "Keine Angabe");
    updateText("[data-link-request-branch]", normalizeDlrgBranchName(request.dlrgBranch || data?.dlrgBranch) || "Nicht angegeben");
    updateText("[data-link-request-identity-hint]", getLinkRequestIdentityHint(request, data) || "Nicht angegeben");
    updateText("[data-link-request-email]", request.accountEmail || data?.email || "Nicht angegeben");
  }

  function updateLinkManagementUi(data) {
    const controls = getLinkManagementControls();
    if (!controls.root) {
      return;
    }

    const links = window.LifesavingPersonLinks;
    const archive = links.archiveAthleteId(data);
    if (controls.unlinkButton) controls.unlinkButton.dataset.linkUnlink = archive ? "archive" : "legacy";
    updateText("[data-linked-person-details]", archive
      ? "Mit einer Person im Wettkampfarchiv verknüpft" : formatLinkedPerson(links.linkedPerson(data)));
    updateText("[data-linked-account-email]", data?.email || "");
    fillLinkRequestPreview(data || {});
    setLinkManagementStatus(data || {});
    updateLinkRequestAvailability(data || {});
  }

  function openLinkIssueForm() {
    const { issueForm } = getLinkManagementControls();

    if (!issueForm) {
      return;
    }

    issueForm.classList.remove("is-hidden");
    issueForm.hidden = false;
    issueForm.setAttribute("aria-hidden", "false");
    issueForm.elements.issueText?.focus();
  }

  function closeLinkIssueForm() {
    const { issueForm } = getLinkManagementControls();

    if (!issueForm) {
      return;
    }

    issueForm.reset();
    issueForm.classList.add("is-hidden");
    issueForm.hidden = true;
    issueForm.setAttribute("aria-hidden", "true");
  }

  async function initLinkManagement(auth, userData) {
    const controls = getLinkManagementControls();
    const user = auth.currentUser;

    if (!controls.root || !user) {
      return;
    }

    if (!window.firebase.firestore) {
      setLinkManagementControlsDisabled(true);
      setLinkManagementMessage("Firestore ist noch nicht geladen.", false);
      return;
    }

    if (controls.applyForm) {
      if (controls.applyForm.dataset.ownerUid !== user.uid) {
        controls.applyForm.dataset.ownerUid = user.uid;
        controls.applyForm.dataset.hintDirty = "false";
        controls.applyForm.elements.identityHint.value = "";
        setLinkManagementControlsDisabled(false);
      }
      if (!controls.applyForm.dataset.listenerAttached) {
        controls.applyForm.dataset.listenerAttached = "true";
        controls.applyForm.addEventListener("submit", event => submitSettingsLinkRequest(event, auth));
        controls.applyForm.elements.identityHint.addEventListener("input", () => {
          controls.applyForm.dataset.hintDirty = "true";
          updateLinkRequestAvailability(readUserDocCache(auth.currentUser?.uid) || {});
        });
      }
    }

    if (controls.withdrawButton && !controls.withdrawButton.dataset.listenerAttached) {
      controls.withdrawButton.dataset.listenerAttached = "true";
      controls.withdrawButton.addEventListener("click", () => withdrawLinkRequest(auth, controls.withdrawButton));
    }

    if (controls.unlinkButton && !controls.unlinkButton.dataset.listenerAttached) {
      controls.unlinkButton.dataset.listenerAttached = "true";
      controls.unlinkButton.addEventListener("click", () => unlinkOwnPerson(auth, controls.unlinkButton));
    }

    if (controls.issueOpenButton && !controls.issueOpenButton.dataset.listenerAttached) {
      controls.issueOpenButton.dataset.listenerAttached = "true";
      controls.issueOpenButton.addEventListener("click", () => openLinkIssueForm());
    }

    if (controls.issueWithdrawButton && !controls.issueWithdrawButton.dataset.listenerAttached) {
      controls.issueWithdrawButton.dataset.listenerAttached = "true";
      controls.issueWithdrawButton.addEventListener("click", () => withdrawLinkIssue(auth, controls.issueWithdrawButton));
    }

    if (controls.issueCancelButton && !controls.issueCancelButton.dataset.listenerAttached) {
      controls.issueCancelButton.dataset.listenerAttached = "true";
      controls.issueCancelButton.addEventListener("click", () => closeLinkIssueForm());
    }

    if (controls.issueForm && !controls.issueForm.dataset.listenerAttached) {
      controls.issueForm.dataset.listenerAttached = "true";
      controls.issueForm.addEventListener("submit", (event) => reportLinkIssue(event, auth));
    }

    try {
      let data = userData || await loadCurrentUserData(user) || {};

      data = await cleanupLegacyLinkRequestFields(user, data);
      data = await cleanupInactiveLinkRequestData(user, data);
      requireCurrentUser(user);
      updateLinkManagementUi(data);
      if (controls.details && !isPersonLinked(data)) controls.details.open = true;
      setLinkManagementMessage("", true);
    } catch (error) {
      setLinkManagementMessage(translateFirestoreError(error), false);
    }
  }

  async function submitSettingsLinkRequest(event, auth) {
    event.preventDefault();
    const user = auth.currentUser;
    const controls = getLinkManagementControls();
    if (!user || !controls.applyForm || controls.root?.dataset.busy === "true") return;
    const hint = String(controls.applyForm.elements.identityHint?.value || "").trim();
    try {
      setLoading(controls.applyButton, true, "Speichern...");
      setLinkManagementControlsDisabled(true);
      const data = await window.LifesavingPersonLinks.request(window.firebase.firestore(), user.uid, user, hint,
        window.firebase.firestore.FieldValue, () => requireCurrentUser(user));
      requireCurrentUser(user);
      writeUserDocCache(user.uid, data);
      if (String(controls.applyForm.elements.identityHint.value).trim() === hint) controls.applyForm.dataset.hintDirty = "false";
      updateLinkStatusUi(data);
      updateLinkManagementUi(data);
      setLinkManagementMessage("Deine Anfrage wurde gespeichert. Ein Admin prüft die Verknüpfung.", true);
    } catch (error) {
      if (isCurrentUser(user)) setLinkManagementMessage(translateFirestoreError(error), false);
    } finally {
      if (isCurrentUser(user)) {
        setLoading(controls.applyButton, false);
        setLinkManagementControlsDisabled(false);
      }
    }
  }

  async function withdrawLinkRequest(auth, button) {
    const user = auth.currentUser;

    if (!user || !window.firebase.firestore) {
      setLinkManagementMessage("Bitte logge dich erneut ein.", false);
      return;
    }

    try {
      const fieldValue = window.firebase.firestore.FieldValue;

      setLoading(button, true, "Ziehe zurück...");
      setLinkManagementControlsDisabled(true);
      await window.firebase.firestore().collection("users").doc(user.uid).update({
        personLinkStatus: "open",
        personLinkRequest: fieldValue.delete(),
        personLinkIdentityHint: fieldValue.delete(),
        updatedAt: fieldValue.serverTimestamp()
      });

      const cachedData = { ...(readUserDocCache(user.uid) || {}) };

      cachedData.personLinkStatus = "open";
      delete cachedData.personLinkRequest;
      delete cachedData.personLinkIdentityHint;

      const data = writeUserDocCache(user.uid, cachedData);

      updateLinkStatusUi(data);
      updateLinkManagementUi(data);
      setLinkManagementMessage("Anfrage zurückgezogen.", true);
    } catch (error) {
      setLinkManagementMessage(translateFirestoreError(error), false);
    } finally {
      setLoading(button, false);
      setLinkManagementControlsDisabled(false);
    }
  }



  async function unlinkOwnPerson(auth, button) {
    const user = auth.currentUser;
    if (!user || !window.firebase.firestore) return;
    const archive = button?.dataset.linkUnlink === "archive";
    if (!window.confirm(archive ? "Verknüpfung zum Wettkampfarchiv aufheben?"
      : "Verknüpfung zu deiner Datenbankperson wirklich aufheben?")) return;
    try {
      setLoading(button, true, "Hebe auf …");
      setLinkManagementControlsDisabled(true);
      const data = await window.LifesavingPersonLinks.unlinkOwn(window.firebase.firestore(), user.uid,
        window.firebase.firestore.FieldValue, () => requireCurrentUser(user), archive ? "archive" : "legacy");
      requireCurrentUser(user);
      writeUserDocCache(user.uid, data);
      updateLinkStatusUi(data);
      updateLinkManagementUi(data);
      setLinkManagementMessage(archive ? "Verknüpfung zum Wettkampfarchiv aufgehoben." : "Verknüpfung aufgehoben.", true);
    } catch (error) { setLinkManagementMessage(translateFirestoreError(error), false); }
    finally {
      setLoading(button, false);
      setLinkManagementControlsDisabled(false);
    }
  }

  async function reportLinkIssue(event, auth) {
    event.preventDefault();

    const user = auth.currentUser;
    const controls = getLinkManagementControls();
    const text = controls.issueForm?.elements.issueText?.value.trim() || "";

    if (!user || !window.firebase.firestore) {
      setLinkManagementMessage("Bitte logge dich erneut ein.", false);
      return;
    }

    if (!text) {
      setLinkManagementMessage("Bitte beschreibe kurz, was nicht stimmt.", false);
      return;
    }

    try {
      const fieldValue = window.firebase.firestore.FieldValue;
      const payload = {
        status: "reported",
        message: text,
        accountEmail: user.email || "",
        accountName: getAccountName(user),
        accountUid: user.uid
      };

      setLinkManagementControlsDisabled(true);
      await window.firebase.firestore().collection("users").doc(user.uid).update({
        personLinkIssue: {
          ...payload,
          reportedAt: fieldValue.serverTimestamp(),
          updatedAt: fieldValue.serverTimestamp()
        },
        updatedAt: fieldValue.serverTimestamp()
      });

      const data = mergeUserDocCache(user.uid, {
        personLinkIssue: payload
      });

      closeLinkIssueForm();
      updateLinkManagementUi(data);
      setLinkManagementMessage("Fehlermeldung gesendet.", true);
    } catch (error) {
      setLinkManagementMessage(translateFirestoreError(error), false);
    } finally {
      setLinkManagementControlsDisabled(false);
    }
  }

  async function withdrawLinkIssue(auth, button) {
    const user = auth.currentUser;

    if (!user || !window.firebase.firestore) {
      setLinkManagementMessage("Bitte logge dich erneut ein.", false);
      return;
    }

    try {
      const fieldValue = window.firebase.firestore.FieldValue;

      setLoading(button, true, "Ziehe zurück...");
      setLinkManagementControlsDisabled(true);
      await window.firebase.firestore().collection("users").doc(user.uid).update({
        "personLinkIssue.status": "withdrawn",
        "personLinkIssue.withdrawnAt": fieldValue.serverTimestamp(),
        "personLinkIssue.updatedAt": fieldValue.serverTimestamp(),
        updatedAt: fieldValue.serverTimestamp()
      });

      const data = mergeUserDocCache(user.uid, {
        personLinkIssue: {
          ...(readUserDocCache(user.uid)?.personLinkIssue || {}),
          status: "withdrawn"
        }
      });

      updateLinkManagementUi(data);
      setLinkManagementMessage("Fehlermeldung zurückgezogen.", true);
    } catch (error) {
      setLinkManagementMessage(translateFirestoreError(error), false);
    } finally {
      setLoading(button, false);
      setLinkManagementControlsDisabled(false);
    }
  }

  async function initUserSettings(auth, userData) {
    const controls = getSettingsControls();

    if (!controls.keepData || !controls.privateProfile) {
      return;
    }

    if (!window.firebase.firestore) {
      setSettingsControlsDisabled(true);
      setSettingsMessage("Firestore ist noch nicht geladen.", false);
      return;
    }

    const db = window.firebase.firestore();

    Object.values(controls).forEach((control) => {
      if (!control.dataset.listenerAttached) {
        control.dataset.listenerAttached = "true";
        control.addEventListener("change", () => saveUserSettings(auth, db));
      }
    });

    await loadUserSettings(auth, db, userData);
  }

  function getSettingsControls() {
    return {
      keepData: document.querySelector("[data-keep-data]"),
      privateProfile: document.querySelector("[data-private-profile]")
    };
  }

  function setSettingsControlsDisabled(isDisabled) {
    Object.values(getSettingsControls()).forEach((control) => {
      if (control) {
        control.disabled = isDisabled;
      }
    });
  }

  function rememberCurrentSettings() {
    const controls = getSettingsControls();

    Object.values(controls).forEach((control) => {
      if (control) {
        control.dataset.savedValue = String(control.checked);
      }
    });
  }

  function restoreRememberedSettings() {
    const controls = getSettingsControls();

    Object.values(controls).forEach((control) => {
      if (control && control.dataset.savedValue) {
        control.checked = control.dataset.savedValue === "true";
      }
    });
  }

  function getSettingsPayloadFromControls(auth, db) {
    const controls = getSettingsControls();
    const fieldValue = window.firebase.firestore.FieldValue;
    const user = auth.currentUser;
    const shouldKeepData = controls.keepData.checked;
    const isPrivateProfile = controls.privateProfile.checked;
    const nameDetails = getNameDetailsFromData(readUserDocCache(user.uid) || {}, user);
    const payload = {
      email: user.email || "",
      displayName: nameDetails.displayName,
      firstName: nameDetails.firstName,
      lastName: nameDetails.lastName,
      keepPersonalDataUntilRevoked: shouldKeepData,
      privateProfile: isPrivateProfile,
      publicProfile: !isPrivateProfile,
      consentTextVersion: "2026-07-11-v1",
      updatedAt: fieldValue.serverTimestamp()
    };

    if (shouldKeepData) {
      payload.keepPersonalDataConsentAt = fieldValue.serverTimestamp();
      payload.keepPersonalDataRevokedAt = null;
    } else {
      payload.keepPersonalDataRevokedAt = fieldValue.serverTimestamp();
    }

    return {
      payload,
      userDoc: db.collection("users").doc(user.uid)
    };
  }

  async function loadUserSettings(auth, db, userData) {
    const controls = getSettingsControls();
    const user = auth.currentUser;

    if (!controls.keepData || !controls.privateProfile || !user) {
      return;
    }

    setSettingsControlsDisabled(true);
    setSettingsMessage("Einstellung wird geladen...", true);

    try {
      const loadedData = userData || await loadCurrentUserData(user);
      const data = loadedData || {};
      const hasKeepDataSetting = Object.prototype.hasOwnProperty.call(
        data,
        "keepPersonalDataUntilRevoked"
      );

      controls.keepData.checked = hasKeepDataSetting
        ? Boolean(data.keepPersonalDataUntilRevoked)
        : true;
      controls.privateProfile.checked = Boolean(data.privateProfile);
      rememberCurrentSettings();
      setSettingsMessage(
        loadedData ? "Einstellung geladen." : "Noch keine Einstellung gespeichert.",
        true
      );
    } catch (error) {
      setSettingsMessage(translateFirestoreError(error), false);
    } finally {
      setSettingsControlsDisabled(false);
    }
  }

  async function saveUserSettings(auth, db) {
    const controls = getSettingsControls();
    const user = auth.currentUser;

    if (!controls.keepData || !controls.privateProfile || !user) {
      return;
    }

    const { payload, userDoc } = getSettingsPayloadFromControls(auth, db);
    const savedKeepData = controls.keepData.dataset.savedValue;
    const savedPrivateProfile = controls.privateProfile.dataset.savedValue;

    if (
      savedKeepData === String(controls.keepData.checked)
      && savedPrivateProfile === String(controls.privateProfile.checked)
    ) {
      setSettingsMessage("Keine Ã„nderung zu speichern.", true);
      return;
    }

    setSettingsControlsDisabled(true);
    setSettingsMessage("Einstellung wird gespeichert...", true);

    try {
      await userDoc.set(payload, { merge: true });
      mergeUserDocCache(user.uid, {
        email: payload.email,
        displayName: payload.displayName,
        firstName: payload.firstName,
        lastName: payload.lastName,
        keepPersonalDataUntilRevoked: payload.keepPersonalDataUntilRevoked,
        privateProfile: payload.privateProfile,
        publicProfile: payload.publicProfile,
        consentTextVersion: payload.consentTextVersion
      });
      rememberCurrentSettings();
      setSettingsMessage("Einstellung gespeichert.", true);
    } catch (error) {
      restoreRememberedSettings();
      setSettingsMessage(translateFirestoreError(error), false);
    } finally {
      setSettingsControlsDisabled(false);
    }
  }

})();
