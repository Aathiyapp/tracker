/* OPEX Session - handles Windows user handoff from the HTA launcher. */

(function () {
  "use strict";

  var KEY_USER     = "opex.windowsUser";
  var KEY_DOMAIN   = "opex.windowsDomain";
  var KEY_COMPUTER = "opex.windowsComputer";
  var KEY_LAUNCHED = "opex.launchedAt";

  function readParam(name) {
    try {
      var params = new URLSearchParams(location.search);
      var value = params.get(name);
      return value ? String(value).trim() : "";
    } catch (e) { return ""; }
  }

  var incomingUser = readParam("user");
  if (incomingUser) {
    try {
      sessionStorage.setItem(KEY_USER,     incomingUser);
      sessionStorage.setItem(KEY_DOMAIN,   readParam("domain"));
      sessionStorage.setItem(KEY_COMPUTER, readParam("computer"));
      sessionStorage.setItem(KEY_LAUNCHED, readParam("launched") || String(Date.now()));
    } catch (e) {
      console.warn("[OPEXSession] sessionStorage write failed", e);
    }
    try {
      history.replaceState({}, document.title, location.pathname + location.hash);
    } catch (e) {}
  }

  window.OPEXSession = {
    getWindowsUser: function () { try { return sessionStorage.getItem(KEY_USER) || ""; } catch (e) { return ""; } },
    getDomain:      function () { try { return sessionStorage.getItem(KEY_DOMAIN) || ""; } catch (e) { return ""; } },
    getComputer:    function () { try { return sessionStorage.getItem(KEY_COMPUTER) || ""; } catch (e) { return ""; } },
    getLaunchedAt:  function () { try { return sessionStorage.getItem(KEY_LAUNCHED) || ""; } catch (e) { return ""; } },
    hasSession:     function () { return !!this.getWindowsUser(); },
    clear: function () {
      try {
        sessionStorage.removeItem(KEY_USER);
        sessionStorage.removeItem(KEY_DOMAIN);
        sessionStorage.removeItem(KEY_COMPUTER);
        sessionStorage.removeItem(KEY_LAUNCHED);
      } catch (e) {}
    },
    describe: function () {
      return {
        user: this.getWindowsUser(),
        domain: this.getDomain(),
        computer: this.getComputer(),
        launched: this.getLaunchedAt()
      };
    }
  };

  if (window.OPEXSession.hasSession()) {
    console.log("[OPEXSession] loaded for", window.OPEXSession.describe());
  } else {
    console.log("[OPEXSession] no Windows user - launch via OPEX.hta");
  }
})();