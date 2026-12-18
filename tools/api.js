/* ============================================================================
   api.js — Adaptador del frontend desacoplado (GitHub Pages) → API de Apps Script
   Reemplaza google.script.run por fetch() con la MISMA forma de uso:
     google.script.run.withSuccessHandler(ok).withFailureHandler(err).funcion(args…)
   así todo el sistema (y su caché RPC) funciona sin cambios.
   · POST text/plain {action, args, token} → sin verificación previa de CORS.
   · La sesión es un token firmado por el servidor (nunca se guarda la contraseña).
   ============================================================================ */
(function () {
  'use strict';
  var CFG = window.APP_CONFIG || {};
  var CLAVE_TOKEN = 'fm_api_token';
  var LECTURA = /^(obtener|consultar|verificar|previsualizar|chatAIInicio|chatAIConversacion)/;
  var CON_TOKEN = {iniciarSesionCompleto: 1, apiSesion: 1, cambiarContrasena: 1};
  var avisoSesion = 0;

  window.API_MODO = true;

  function leerToken() { try { return localStorage.getItem(CLAVE_TOKEN) || ''; } catch (e) { return ''; } }
  var token = leerToken();
  function setToken(t) {
    token = t || '';
    try { if (token) localStorage.setItem(CLAVE_TOKEN, token); else localStorage.removeItem(CLAVE_TOKEN); } catch (e) {}
  }

  function urlValida() {
    var u = String(CFG.API_URL || '');
    return /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(u);
  }

  function error(msg, code) { var e = new Error(msg); e.code = code || 'ERR'; return e; }
  function esperar(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  // La sesión expiró o fue revocada: se vuelve al inicio de sesión (una sola vez)
  function sesionVencida(msg) {
    setToken('');
    if (Date.now() - avisoSesion < 4000) return;
    avisoSesion = Date.now();
    try {
      if (typeof hideLoading === 'function') hideLoading();
      // currentUser se declara con «let» en app.js: es global, pero no es propiedad de window
      var conSesion = false;
      try { conSesion = (typeof currentUser !== 'undefined') && !!currentUser; } catch (e1) {}
      if (conSesion && typeof logout === 'function') {
        logout();
        if (typeof showToast === 'function') showToast(msg || 'Su sesión expiró. Ingrese nuevamente.', 'warning');
      }
    } catch (e) {}
  }

  function llamar(nombre, args) {
    var accion = nombre;
    // Reingreso automático: la sesión guardada es el token, no la contraseña
    if (nombre === 'iniciarSesionCompleto' && args[1] === '__token__') {
      if (!token) return Promise.resolve({success: false, message: 'Inicie sesión nuevamente.'});
      accion = 'apiSesion'; args = [args[2] || {}];
    }
    if (!urlValida()) return Promise.reject(error('Falta configurar la dirección de la API (API_URL) en js/config.js.', 'CFG'));
    var lectura = LECTURA.test(accion) || accion === 'apiSesion';
    var timeout = lectura ? 60000 : 330000;   // escrituras con archivos: hasta el límite de Apps Script (6 min)
    var cuerpo;
    try { cuerpo = JSON.stringify({action: accion, args: args, token: token || undefined, v: CFG.VERSION}); }
    catch (e) { return Promise.reject(error('No se pudieron preparar los datos para enviar.', 'REQ')); }

    var intento = function (n) {
      var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var reloj = setTimeout(function () { if (ctrl) ctrl.abort(); }, timeout);
      return fetch(CFG.API_URL, {
        method: 'POST', redirect: 'follow', cache: 'no-store',
        headers: {'Content-Type': 'text/plain;charset=utf-8'},
        body: cuerpo, signal: ctrl ? ctrl.signal : undefined
      }).then(function (res) {
        clearTimeout(reloj);
        if (!res.ok) throw Object.assign(error('El servidor respondió con un error (HTTP ' + res.status + ').', 'RED'), {red: true});
        return res.text();
      }).then(function (txt) {
        var json;
        try { json = JSON.parse(txt); }
        catch (e) { throw error('El servidor no respondió como API. Verifique que la implementación de Apps Script esté actualizada (doPost) y con acceso para «Cualquier persona».', 'SRV'); }
        if (!json || !json.ok) {
          var e2 = error((json && json.error) || 'Error desconocido del servidor.', (json && json.code) || 'ERR');
          if (e2.code === 'AUTH') sesionVencida(e2.message);
          throw e2;
        }
        var d = json.data;
        if (CON_TOKEN[accion] && d && typeof d === 'object' && typeof d.token === 'string') { setToken(d.token); delete d.token; }
        return d;
      }).catch(function (err) {
        clearTimeout(reloj);
        var deRed = err && (err.name === 'AbortError' || err.name === 'TypeError' || err.red);
        if (deRed && lectura && n < 1) return esperar(800).then(function () { return intento(n + 1); });
        if (deRed) throw error(err.name === 'AbortError' ? 'El servidor tardó demasiado en responder. Intente nuevamente.'
          : 'No se pudo conectar con el servidor. Revise su conexión a internet.', 'RED');
        throw err;
      });
    };
    return intento(0);
  }

  // Misma interfaz que google.script.run
  function runner(ok, fail, uo) {
    return new Proxy({}, {
      get: function (_, p) {
        if (typeof p !== 'string' || p === 'then') return undefined;
        if (p === 'withSuccessHandler') return function (f) { return runner(f, fail, uo); };
        if (p === 'withFailureHandler') return function (f) { return runner(ok, f, uo); };
        if (p === 'withUserObject') return function (o) { return runner(ok, fail, o); };
        return function () {
          var args = Array.prototype.slice.call(arguments);
          llamar(p, args).then(function (d) { if (ok) ok(d, uo); }, function (e) {
            if (fail) fail(e, uo); else try { console.error('[API] ' + p + ': ' + e.message); } catch (x) {}
          });
        };
      }
    });
  }

  window.google = window.google || {};
  window.google.script = {
    run: runner(null, null, undefined),
    host: {close: function () {}, setHeight: function () {}, setWidth: function () {}, editor: {focus: function () {}}},
    url: {getLocation: function (cb) {
      var p = {}, q = new URLSearchParams(location.search);
      q.forEach(function (v, k) { p[k] = v; });
      if (cb) cb({parameter: p, parameters: p, hash: location.hash.replace(/^#/, '')});
    }}
  };

  window.API_CLIENTE = {
    setToken: setToken, getToken: function () { return token; }, urlValida: urlValida, llamar: llamar,
    ping: function () { return llamar('ping', []); }
  };
})();
