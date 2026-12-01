/* Shared OPEX runtime - Windows-user auto-login, folder handle, JSON/NDJSON storage,
   floating session pill with Disconnect, auto-init on every page. */

(function () {
  "use strict";

  console.log("[opex-common.js] loaded at", new Date().toLocaleTimeString());

  var DB = "opex_handles", STORE = "handles", HANDLE = "workspace";

  function openDb() {
    return new Promise(function (ok, no) {
      var q = indexedDB.open(DB, 1);
      q.onupgradeneeded = function () { q.result.createObjectStore(STORE); };
      q.onsuccess = function () { ok(q.result); };
      q.onerror = function () { no(q.error); };
    });
  }
  async function getHandle() {
    var d = await openDb();
    return new Promise(function (ok, no) {
      var q = d.transaction(STORE).objectStore(STORE).get(HANDLE);
      q.onsuccess = function () { ok(q.result || null); };
      q.onerror = function () { no(q.error); };
    });
  }
  async function putHandle(h) {
    var d = await openDb();
    return new Promise(function (ok, no) {
      var q = d.transaction(STORE, "readwrite").objectStore(STORE).put(h, HANDLE);
      q.onsuccess = function () { ok(); };
      q.onerror = function () { no(q.error); };
    });
  }
  async function clearHandle() {
    var d = await openDb();
    return new Promise(function (ok, no) {
      var q = d.transaction(STORE, "readwrite").objectStore(STORE).delete(HANDLE);
      q.onsuccess = function () { ok(); };
      q.onerror = function () { no(q.error); };
    });
  }
  async function nukeDb() {
    return new Promise(function (ok) {
      var req = indexedDB.deleteDatabase(DB);
      req.onsuccess = function () { ok(true); };
      req.onerror   = function () { ok(false); };
      req.onblocked = function () { ok(false); };
    });
  }

  function Store() { this.root = null; this.name = ""; }

  // IMPORTANT: showDirectoryPicker must be called SYNCHRONOUSLY inside a user gesture.
  // Any awaits before it will drop the "user activation" flag in Chrome.
  Store.prototype.pickFolder = function () {
    if (!window.showDirectoryPicker) {
      return Promise.reject(new Error("Folder picker not supported. Use current Chrome or Edge."));
    }
    console.log("[opex-common.js] Opening folder picker...");
    return window.showDirectoryPicker({ id: "opex-workspace", mode: "readwrite" });
  };

  Store.prototype.attachRoot = async function (rootHandle) {
    this.root = rootHandle;
    this.name = rootHandle.name;
    console.log("[opex-common.js] Folder attached:", this.name);
    await putHandle(this.root);
    console.log("[opex-common.js] Handle persisted. Bootstrapping defaults...");
    await this.bootstrap();
    console.log("[opex-common.js] Bootstrap complete.");
    return this.name;
  };

  // Backward-compat: combined pick + attach
  Store.prototype.connect = async function () {
    var h = await this.pickFolder();
    return this.attachRoot(h);
  };

  Store.prototype.restore = async function () {
    this.root = await getHandle();
    if (!this.root) return false;
    var p = await this.root.queryPermission({ mode: "readwrite" });
    if (p !== "granted") p = await this.root.requestPermission({ mode: "readwrite" });
    if (p !== "granted") { this.root = null; return false; }
    this.name = this.root.name;
    return true;
  };

  Store.prototype.disconnect = async function () {
    this.root = null; this.name = "";
    try { await clearHandle(); } catch (e) { console.warn("clearHandle failed", e); }
  };

  Store.prototype.dir = async function (path, create) {
    if (!this.root) throw new Error("Connect the shared OPEX folder first.");
    var h = this.root, parts = path.split("/").filter(Boolean);
    for (var i = 0; i < parts.length; i++)
      h = await h.getDirectoryHandle(parts[i], { create: create !== false });
    return h;
  };
  Store.prototype.file = async function (path, create) {
    var a = path.split("/"), n = a.pop();
    var d = a.length ? await this.dir(a.join("/"), create) : this.root;
    return d.getFileHandle(n, { create: create !== false });
  };
  Store.prototype.read = async function (path, fallback) {
    try {
      var h = await this.file(path, false);
      return JSON.parse(await (await h.getFile()).text());
    } catch (e) {
      if (e.name === "NotFoundError") return fallback;
      throw e;
    }
  };
  Store.prototype.write = async function (path, obj) {
    var h = await this.file(path, true);
    var w = await h.createWritable();
    await w.write(JSON.stringify(obj, null, 2));
    await w.close();
  };
  Store.prototype.lines = async function (path) {
    try {
      var h = await this.file(path, false);
      return (await (await h.getFile()).text()).split(/\r?\n/).filter(Boolean).map(function (x) { return JSON.parse(x); });
    } catch (e) {
      if (e.name === "NotFoundError") return [];
      throw e;
    }
  };
  Store.prototype.append = async function (path, obj) {
    var h = await this.file(path, true);
    var f = await h.getFile();
    var w = await h.createWritable({ keepExistingData: true });
    await w.seek(f.size);
    await w.write(JSON.stringify(obj) + "\n");
    await w.close();
  };
  Store.prototype.listFiles = async function (path) {
    var d = await this.dir(path, false), a = [];
    for await (var e of d.values()) if (e.kind === "file") a.push(e.name);
    return a;
  };
  Store.prototype.bootstrap = async function () {
    var dirs = ["_system","data","_audit","_auth","_outbox","_notifications","_email_outbox","_exports","dashboards","_cache","templates","forms"];
    for (var i = 0; i < dirs.length; i++) await this.dir(dirs[i], true);
    var defaults = {
      "_system/workspace.json": { product: "OPEX", schema_version: 3, created_at: new Date().toISOString() },
      "_system/forms.json": { forms: [] },
      "_system/users.json": {
        users: [{
          user_id: "USR-ADMIN", employee_id: "ADMIN", windows_id: "",
          full_name: "System Admin", role: "admin", team_id: "", is_active: true
        }]
      },
      "_system/teams.json": { teams: [] },
      "_system/dropdowns.json": { dropdowns: {} },
      "_system/settings.json": { refresh_seconds: 5 }
    };
    for (var p in defaults) if (!await this.read(p, null)) await this.write(p, defaults[p]);
  };

  async function forms(s) { var x = await s.read("_system/forms.json", { forms: [] }); return x.forms || []; }
  async function users(s) { var x = await s.read("_system/users.json", { users: [] }); return x.users || []; }
  async function teams(s) { var x = await s.read("_system/teams.json", { teams: [] }); return x.teams || []; }

  async function latestRecords(s) {
    var fs = await forms(s), map = {};
    for (var i = 0; i < fs.length; i++) {
      var f = fs[i], names = [];
      try { names = await s.listFiles("data/" + f.form_id); }
      catch (e) { if (e.name !== "NotFoundError") throw e; }
      for (var j = 0; j < names.length; j++) {
        var rows = await s.lines("data/" + f.form_id + "/" + names[j]);
        for (var k = 0; k < rows.length; k++) {
          var r = rows[k];
          if (!map[r.submission_id] || Number(r.version) > Number(map[r.submission_id].version))
            map[r.submission_id] = r;
        }
      }
    }
    return Object.values(map);
  }

  async function audit(s, action, id, details) {
    var u = window.OPEX_USER || {};
    return s.append("_audit/" + new Date().toISOString().slice(0, 7) + ".ndjson", {
      audit_id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      actor: u.user_id || "LOCAL",
      actor_name: u.full_name || "Local user",
      windows_user: (window.OPEXSession && window.OPEXSession.getWindowsUser()) || "",
      action: action, entity_id: id || "", details: details || {}
    });
  }

  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
      return ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[c];
    });
  }
  function toast(m) {
    var t = document.getElementById("toast");
    if (!t) { console.log("[toast]", m); return; }
    t.textContent = m; t.hidden = false;
    setTimeout(function () { t.hidden = true; }, 3500);
  }

  async function doDisconnect(store) {
    console.log("[opex-common.js] Disconnect requested...");
    try { if (store && store.disconnect) await store.disconnect(); } catch (e) { console.warn(e); }
    try { await clearHandle(); } catch (e) { console.warn(e); }
    try { await nukeDb(); } catch (e) { console.warn(e); }
    try { if (window.OPEXSession) window.OPEXSession.clear(); } catch (e) {}
    try { localStorage.removeItem("opex.activeUser"); } catch (e) {}
    toast("Disconnected. Reloading...");
    setTimeout(function () { location.reload(); }, 500);
  }

  function renderSessionBar(store, actor, windowsUser, options) {
    // Options can disable the pill on certain pages (e.g. admin)
    options = options || {};
    if (options.hidden) return;

    var picker = document.getElementById("active-user");
    if (picker) picker.style.display = "none";

    var existing = document.getElementById("opex-session-bar");
    if (existing) existing.remove();

    var bar = document.createElement("div");
    bar.id = "opex-session-bar";
    bar.style.cssText =
      "position:fixed;top:10px;right:14px;z-index:99999;" +
      "display:inline-flex;align-items:center;gap:8px;" +
      "background:#20334d;color:#fff;padding:6px 10px;" +
      "border-radius:999px;font-size:12px;border:1px solid #40516b;" +
      "box-shadow:0 4px 14px rgba(0,0,0,.25);" +
      "font-family:Segoe UI,Arial,sans-serif";

    var label = actor
      ? '<span style="color:#86efac">&#9679;</span> <b>' + esc(actor.full_name) + '</b>' +
        ' <span style="color:#a7b8d1">' + esc(actor.role.toUpperCase()) +
        (actor.team_id ? " &middot; " + esc(actor.team_id) : "") + '</span>' +
        (windowsUser ? ' <span style="color:#a7b8d1;font-size:10px">(' + esc(windowsUser) + ')</span>' : '')
      : '<span style="color:#fca5a5">&#9679;</span> <b>Not connected</b>';

    bar.innerHTML =
      '<span>' + label + '</span>' +
      '<button id="opex-disconnect" type="button" style="background:#7f1d1d;color:#fff;border:0;' +
      'border-radius:6px;padding:6px 10px;font-weight:600;cursor:pointer;font-size:11px">' +
      'Disconnect folder</button>';

    document.body.appendChild(bar);

    document.getElementById("opex-disconnect").addEventListener("click", function (ev) {
      ev.preventDefault(); ev.stopPropagation();
      if (!window.confirm("Disconnect the shared OPEX folder and clear your session?")) return;
      doDisconnect(store).catch(function (err) { toast("Disconnect failed: " + err.message); });
    });

    console.log("[opex-common.js] session bar rendered.");
  }

  function removeSessionBar() {
    var b = document.getElementById("opex-session-bar");
    if (b) b.remove();
  }

  function showAccessDenied(windowsUser, reason, knownIds) {
    var msg = reason === "inactive"
      ? "Your profile exists but is marked inactive."
      : "Your Windows user is not registered in OPEX.";
    document.body.innerHTML =
      '<div style="font-family:Segoe UI,Arial;padding:60px 20px;text-align:center;' +
      'background:#f3f6fa;color:#172235;min-height:100vh;box-sizing:border-box">' +
      '<div style="max-width:560px;margin:0 auto;background:#fff;padding:36px;' +
      'border-radius:12px;box-shadow:0 10px 40px #1422380f">' +
      '<div style="font-size:48px;color:#dc2626">&#9888;</div>' +
      '<h1 style="margin:10px 0 6px;font-size:22px">Access denied</h1>' +
      '<p style="color:#64748b;margin:4px 0">' + esc(msg) + '</p>' +
      '<p style="margin:14px 0;font-size:13px">Windows user: <b>' + esc(windowsUser || "(none)") + '</b></p>' +
      (knownIds && knownIds.length
        ? '<p style="color:#64748b;font-size:11px">Known windows_id values: <code>' +
          esc(knownIds.join(", ")) + '</code></p>'
        : '') +
      '<button type="button" onclick="OPEX.disconnect()" style="margin-top:14px;background:#7f1d1d;color:#fff;border:0;' +
      'border-radius:6px;padding:8px 14px;font-weight:600;cursor:pointer">Disconnect folder</button>' +
      '</div></div>';
  }

  // ---------- Reusable "Connect folder" button wiring ----------
  // Call OPEX.bindConnectButton(buttonElement, onSuccess) from any page.
  function bindConnectButton(btn, onSuccess) {
    if (!btn) return;
    var store = new Store();
    window.__OPEX_STORE__ = store;

    btn.addEventListener("click", async function () {
      if (btn.dataset.busy === "1") return;

      var originalText = btn.textContent;
      btn.dataset.busy = "1";
      btn.disabled = true;
      btn.textContent = "Opening folder picker...";

      // Set a watchdog in case the picker is invisible / hung
      var watchdog = setTimeout(function () {
        if (btn.dataset.busy === "1") {
          btn.textContent = "Still waiting... Check for a folder picker dialog behind the window.";
        }
      }, 4000);

      try {
        // CRITICAL: no awaits before showDirectoryPicker to keep user gesture valid
        var folderHandle = await store.pickFolder();
        clearTimeout(watchdog);
        btn.textContent = "Connecting to folder...";
        await store.attachRoot(folderHandle);
        btn.textContent = "Connected. Reloading...";
        setTimeout(function () {
          if (onSuccess) onSuccess();
          else location.reload();
        }, 300);
      } catch (err) {
        clearTimeout(watchdog);
        console.warn("[opex-common.js] Connect failed:", err);
        var msg = err.name === "AbortError"
          ? "Folder selection cancelled."
          : "Connect failed: " + (err.message || err.name);
        toast(msg);
        btn.dataset.busy = "0";
        btn.disabled = false;
        btn.textContent = originalText;
      }
    });
  }

  async function init() {
    var store = new Store();
    var connected = false;
    try { connected = await store.restore(); }
    catch (e) { console.warn("restore failed:", e); }

    window.__OPEX_STORE__ = store;

    if (!connected) {
      // Before connect: do NOT show the disconnect pill (nothing to disconnect from)
      removeSessionBar();
      return { store: store, connected: false, actor: null };
    }

    var us = await users(store);
    var windowsUser = (window.OPEXSession && window.OPEXSession.getWindowsUser()) || "";
    var actor = null;

    console.group("[OPEX init] user match");
    console.log("Windows user:", windowsUser || "(none)");
    console.log("users.json has " + us.length + " profile(s)");
    us.forEach(function (u) {
      console.log("  -", u.user_id, "| windows_id=", JSON.stringify(u.windows_id || ""),
        "| role=", u.role, "| active=", u.is_active !== false);
    });

    if (windowsUser) {
      var lower = windowsUser.toLowerCase();
      actor =
        us.find(function (u) { return (u.windows_id || "").toLowerCase() === lower; }) ||
        us.find(function (u) { return (u.employee_id || "").toLowerCase() === lower; }) ||
        null;
      console.log("Match:", actor ? (actor.user_id + " (" + actor.full_name + ")") : "NO MATCH");
      console.groupEnd();

      if (!actor) {
        showAccessDenied(windowsUser, "unknown", us.map(function (u) { return u.windows_id || "(empty)"; }));
        return { store: store, connected: true, actor: null };
      }
      if (actor.is_active === false) {
        showAccessDenied(windowsUser, "inactive", []);
        return { store: store, connected: true, actor: null };
      }
      try { localStorage.setItem("opex.activeUser", actor.user_id); } catch (e) {}
    } else {
      console.log("No Windows user - launch via HTA for auto-login.");
      console.groupEnd();
      var saved = "";
      try { saved = localStorage.getItem("opex.activeUser") || ""; } catch (e) {}
      actor = us.find(function (u) { return u.user_id === saved; }) || us[0] || null;
    }

    renderSessionBar(store, actor, windowsUser);

    window.OPEX_USER = actor;
    return { store: store, connected: true, actor: actor };
  }

  window.OPEX = {
    Store: Store,
    init: init,
    forms: forms, users: users, teams: teams,
    latestRecords: latestRecords, audit: audit,
    saveSubmission: function (s, r) {
      return s.append("data/" + r.form_id + "/" + new Date().toISOString().slice(0, 7) + ".ndjson", r);
    },
    esc: esc, toast: toast,
    disconnect: function () { return doDisconnect(window.__OPEX_STORE__); },
    bindConnectButton: bindConnectButton,
    removeSessionBar: removeSessionBar
  };

  function autoInit() {
    if (window.__OPEX_INITED__) return;
    window.__OPEX_INITED__ = true;
    init().catch(function (e) { console.warn("[OPEX auto-init] failed:", e); });
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", autoInit);
  } else {
    autoInit();
  }

})();