// =====================================================
// SISTEMA DE SOLICITUDES - SCRIPT.JS (CLIENT)
// =====================================================

let currentUser = null;
let currentConfig = {};
let currentSection = '';
let updateInterval = null;

// =====================================================
// CAPA DE DATOS RÁPIDA (caché en el navegador)
// Envuelve google.script.run sin cambiar su uso:
//  · LISTAS (pantallas): se muestran AL INSTANTE con lo último conocido y se
//    actualizan solas en segundo plano. La llamada lo pide con rpcLista().
//  · CATÁLOGOS (categorías, sedes, tipos…): se reutilizan unos minutos sin
//    volver a consultar al servidor.
//  · Al GUARDAR algo (cualquier función que no sea de lectura), se marcan como
//    pendientes de actualizar las listas relacionadas y todos los catálogos.
//  · Se guarda por usuario en este navegador y se borra al cerrar sesión.
// Si el navegador no permite instalarla, el sistema funciona igual que antes.
// =====================================================
var RPC = (function(){
  var PREFIJO = 'rpcCache_v1:';
  var MAX_ENTRADA = 350000, MAX_TOTAL = 2500000;
  var CATALOGOS = {   // segundos que se reutilizan sin consultar
    obtenerCategoriasClaves:180, obtenerCategoriasDespachos:180, obtenerCategoriasEquipos:180, obtenerCategoriasEquiposAdmin:120,
    obtenerCategoriasEquiposConfig:180, obtenerCategoriasNotas:180, obtenerCategoriasProgramas:180, obtenerCategoriasWeb:180,
    obtenerSedes:300, obtenerSedesAdmin:120, obtenerTiposEquipos:300, obtenerTodosTiposEquipos:120,
    obtenerPlataformas:300, obtenerTodasPlataformas:120, obtenerPlataformasSoporte:300, obtenerSeccionesPlataformas:300,
    obtenerOpcionesCorreoCorp:300, obtenerAreasCargos:120, obtenerCorreosCorporativosActivos:120, obtenerColaboradoresVacaciones:300,
    obtenerListaUsuarios:300, obtenerConfigCarpetaDespachos:300, obtenerMiPerfil:120,
    obtenerLogoEmpresa:21600, obtenerConfiguracionSinLogo:300
  };
  var LISTAS = {
    obtenerDashboardUsuario:1, obtenerNotificaciones:1, obtenerMensajesDeUsuario:1, obtenerTodasSolicitudes:1,
    consultarEquiposMateriales:1, obtenerDespachos:1, obtenerVigilancia:1, obtenerNotas:1, obtenerClaves:1,
    obtenerProgramasDrive:1, obtenerIPsClaves:1, obtenerDireccionesWeb:1, obtenerTodosUsuarios:1
  };
  var LECTURA = /^(obtener|consultar|verificar|previsualizar|chatAIInicio$|chatAIConversacion$|chatAIDiagnostico$|chatAIObtener)/;
  var VERBOS = /^(registrar|actualizar|eliminar|guardar|marcar|agregar|editar|subir|quitar|cambiar|aprobar|rechazar|reenviar|limpiar|enviar|reimprimir|generar|descargar|borrar|crear|obtener|consultar)/;
  var IGNORAR = ['todos','todas','lista','activos','activas','admin','item','leida','leido','campo','datos','para','desde','config'];
  // Escrituras que afectan a otras listas además de las de su nombre
  var EXTRA = {
    marcarItemRetornado:['vigil'], registrarDevolucionEquipo:['equip'], aprobarSolicitud:['solic','usuar','equip','notif'],
    rechazarSolicitud:['solic','notif'], eliminarSolicitud:['solic'], guardarUsuario:['usuar'], eliminarUsuario:['usuar'],
    cambiarMiNombreUsuario:['*'], borrarTodosDatos:['*'], guardarConfiguracion:['*'], guardarLogotipo:['*']
  };

  var mem = {}, usuario = '', nav = 0, modal = 0, enVuelo = {}, siguienteLista = false;
  var orig = null, activo = false, tGuardar = null, calentado = false;

  function ahora(){ return Date.now(); }
  function clave(fn, args){ try { return fn + '|' + JSON.stringify(args); } catch(e) { return null; } }
  function raices(nombre){
    return nombre.replace(VERBOS, '').split(/(?=[A-Z])/)
      .map(function(w){ return w.toLowerCase(); })
      .filter(function(w){ return w.length >= 4 && IGNORAR.indexOf(w) === -1; })
      .map(function(w){ return w.slice(0, 5); });
  }
  function invocar(fn, dato, uo){
    if (typeof fn !== 'function') return;
    try { fn(dato, uo); } catch(e) { if (window.console) console.error(e); }
  }

  // ---------- Persistencia por usuario ----------
  function guardar(){
    if (!usuario) return;
    clearTimeout(tGuardar);
    tGuardar = setTimeout(function(){
      try {
        var lista = Object.keys(mem).map(function(k){ return [k, mem[k]]; })
          .filter(function(p){ return p[1].s.length <= MAX_ENTRADA && (LISTAS[p[1].f] || CATALOGOS[p[1].f]); })
          .sort(function(a, b){ return b[1].u - a[1].u; });
        var out = {}, total = 0;
        for (var i = 0; i < lista.length; i++) {
          total += lista[i][0].length + lista[i][1].s.length;
          if (total > MAX_TOTAL) break;
          out[lista[i][0]] = lista[i][1];
        }
        try { localStorage.setItem(PREFIJO + usuario, JSON.stringify(out)); }
        catch(eQ) { try { localStorage.removeItem(PREFIJO + usuario); } catch(e2) {} }
      } catch(e) {}
    }, 700);
  }
  function cargar(u){
    usuario = String(u || '');
    try {
      // Privacidad: en este navegador solo se conserva la caché del usuario actual
      for (var i = localStorage.length - 1; i >= 0; i--) {
        var k = localStorage.key(i);
        if (k && k.indexOf(PREFIJO) === 0 && k !== PREFIJO + usuario) localStorage.removeItem(k);
      }
      var datos = JSON.parse(localStorage.getItem(PREFIJO + usuario) || '{}');
      for (var c in datos) {
        if (!mem[c] || mem[c].t < datos[c].t) mem[c] = datos[c];
      }
    } catch(e) {}
  }
  function almacenar(k, fn, dato, precargado){
    var s;
    try { s = JSON.stringify(dato); } catch(e) { return null; }
    if (k && typeof s === 'string') {
      mem[k] = {s: s, t: ahora(), u: (mem[k] && precargado) ? mem[k].u : ahora(), f: fn, d: false, p: !!precargado};
      guardar();
    }
    return s;
  }
  function invalidar(fnEscritura){
    var r = EXTRA[fnEscritura] ? EXTRA[fnEscritura].concat(raices(fnEscritura)) : raices(fnEscritura);
    var todo = r.indexOf('*') !== -1, cambio = false;
    for (var k in mem) {
      var e = mem[k];
      if (CATALOGOS[e.f] || todo) { e.d = true; cambio = true; continue; }
      if (LISTAS[e.f] && raices(e.f).some(function(x){ return r.indexOf(x) !== -1; })) { e.d = true; cambio = true; }
    }
    if (cambio) guardar();
  }

  // ---------- Llamadas ----------
  function directo(name, args, ok, fail, uo){
    var r = orig;
    if (ok) r = r.withSuccessHandler(ok);
    if (fail) r = r.withFailureHandler(fail);
    if (uo !== undefined) r = r.withUserObject(uo);
    return r[name].apply(r, args);
  }
  function red(name, args, k){
    if (k && enVuelo[k]) return enVuelo[k];
    var p = new Promise(function(res, rej){ directo(name, args, res, rej); });
    if (k) {
      enVuelo[k] = p;
      var fin = function(){ delete enVuelo[k]; };
      p.then(fin, fin);
    }
    return p;
  }
  function catalogo(name, args, ok, fail, uo){
    var k = clave(name, args), e = k && mem[k];
    if (e && !e.d && ahora() - e.t < CATALOGOS[name] * 1000) {
      e.u = ahora();
      setTimeout(function(){ invocar(ok, JSON.parse(e.s), uo); }, 0);
      return;
    }
    red(name, args, k).then(function(d){ almacenar(k, name, d); invocar(ok, d, uo); },
      function(err){ if (e) invocar(ok, JSON.parse(e.s), uo); else invocar(fail, err, uo); });
  }
  function lista(name, args, ok, fail, uo){
    var k = clave(name, args), e = k && mem[k];
    var navIni = nav, modalIni = modal;
    var previo = e ? e.s : null;
    var mostrado = !!(e && (!e.d || name === 'obtenerDashboardUsuario'));
    if (mostrado) {
      e.u = ahora();
      setTimeout(function(){ if (nav === navIni) invocar(ok, JSON.parse(previo), uo); }, 0);
      // Precargado hace instantes (con el inicio de sesión o en segundo plano): no se vuelve a pedir
      if (e.p && !e.d && ahora() - e.t < 15000) { e.p = false; return; }
    }
    red(name, args, k).then(function(d){
      var s = almacenar(k, name, d);
      if (!mostrado) { invocar(ok, d, uo); return; }
      if (s !== previo && nav === navIni && modal === modalIni) {
        api.refrescando = true;
        window._moSilencioHasta = Date.now() + 120;   // repintado en segundo plano: sin animaciones de entrada
        try { invocar(ok, d, uo); } finally { api.refrescando = false; }
      }
    }, function(err){
      if (mostrado) return;
      if (previo !== null) invocar(ok, JSON.parse(previo), uo); else invocar(fail, err, uo);
    });
  }
  function llamar(name, args, ok, fail, uo){
    var pidioLista = siguienteLista; siguienteLista = false;
    if (CATALOGOS[name]) return catalogo(name, args, ok, fail, uo);
    if (LISTAS[name] && pidioLista) return lista(name, args, ok, fail, uo);
    if (!LECTURA.test(name)) {
      return directo(name, args, function(d, u){ invalidar(name); invocar(ok, d, u); }, fail, uo);
    }
    return directo(name, args, ok, fail, uo);
  }
  function runner(ok, fail, uo){
    return new Proxy({}, { get: function(_, p){
      if (typeof p !== 'string' || p === 'then') return undefined;
      if (p === 'withSuccessHandler') return function(f){ return runner(f, fail, uo); };
      if (p === 'withFailureHandler') return function(f){ return runner(ok, f, uo); };
      if (p === 'withUserObject') return function(o){ return runner(ok, fail, o); };
      return function(){ return llamar(p, Array.prototype.slice.call(arguments), ok, fail, uo); };
    }});
  }
  function instalar(){
    try {
      if (typeof Proxy === 'undefined' || !window.google || !google.script || !google.script.run) return;
      orig = google.script.run;
      var proxy = runner(null, null, undefined);
      try { google.script.run = proxy; } catch(e) {}
      if (google.script.run !== proxy) {
        try { Object.defineProperty(google.script, 'run', {value: proxy, configurable: true, writable: true}); } catch(e) {}
      }
      activo = (google.script.run === proxy);
    } catch(e) { activo = false; }
  }

  // Precarga en segundo plano lo que este usuario consultó en los últimos días,
  // para que al abrir cada módulo los datos ya estén al día.
  function calentar(){
    if (!activo || calentado || !usuario) return;
    calentado = true;
    var limite = ahora() - 3 * 86400000;
    var pendientes = Object.keys(mem).filter(function(k){
      var e = mem[k];
      return (LISTAS[e.f] || CATALOGOS[e.f]) && e.f !== 'obtenerDashboardUsuario' && e.f !== 'obtenerLogoEmpresa' &&
        e.u >= limite && (e.d || ahora() - e.t > 60000);
    }).sort(function(a, b){ return mem[b].u - mem[a].u; }).slice(0, 16);
    var trabajar = function(){
      var k = pendientes.shift();
      if (!k || !usuario) return;
      if (document.hidden) { pendientes.unshift(k); setTimeout(trabajar, 3000); return; }
      var fn = k.slice(0, k.indexOf('|')), args;
      try { args = JSON.parse(k.slice(k.indexOf('|') + 1)); } catch(e) { return trabajar(); }
      red(fn, args, k).then(function(d){ almacenar(k, fn, d, true); }, function(){}).then(function(){ setTimeout(trabajar, 150); });
    };
    trabajar(); trabajar();
  }

  var api = {
    refrescando: false,
    usuario: function(u){ if (String(u || '') !== usuario) cargar(u); },
    limpiar: function(){
      try { if (usuario) localStorage.removeItem(PREFIJO + usuario); } catch(e) {}
      mem = {}; usuario = ''; calentado = false; clearTimeout(tGuardar);
    },
    navegar: function(){ nav++; },
    modal: function(){ modal++; },
    lista: function(){ siguienteLista = true; },
    calentar: function(retraso){ setTimeout(calentar, retraso || 0); },
    // Guarda un resultado ya obtenido (p. ej. el Dashboard que llega con el inicio de sesión)
    sembrar: function(fn, args, dato){ almacenar(clave(fn, args), fn, dato, true); },
    olvidar: function(fn){ for (var k in mem) if (mem[k].f === fn) delete mem[k]; guardar(); },
    estado: function(){ return {activo: activo, entradas: Object.keys(mem).length, usuario: usuario}; }
  };
  instalar();
  return api;
})();

// Indica que la siguiente consulta es una pantalla de lista: se muestra al instante y se actualiza sola.
function rpcLista(){ RPC.lista(); }

// ===== UTILITY =====
function showLoading(msg) {
  document.getElementById('loadingOverlay').innerHTML =
    '<div class="pulse-loader"><i class="fa-solid fa-heart-pulse pl-heart"></i>' +
    '<svg viewBox="0 0 96 24"><path d="M2 14 H28 L34 4 L42 22 L48 10 L52 14 H94"/></svg></div>' +
    '<p>' + escapeHtml(msg || 'Cargando...') + '</p>';
  document.getElementById('loadingOverlay').classList.remove('hidden');
}

function hideLoading() {
  document.getElementById('loadingOverlay').classList.add('hidden');
}

function showToast(msg, type) {
  const container = document.getElementById('toastContainer');
  const icons = {success:'fa-check', error:'fa-xmark', warning:'fa-exclamation', info:'fa-info'};
  const tipo = icons[type] ? type : 'info';
  const toast = document.createElement('div');
  toast.className = 'toast toast-' + tipo;
  toast.setAttribute('role', tipo === 'error' ? 'alert' : 'status');
  toast.innerHTML = '<span class="toast-icon"><i class="fa-solid ' + icons[tipo] + '"></i></span><span class="toast-msg">' + msg + '</span>';
  toast.addEventListener('click', function(){ cerrarToast(toast); });
  container.appendChild(toast);
  // Máximo 4 toasts visibles a la vez
  while (container.children.length > 4) container.removeChild(container.firstChild);
  setTimeout(function(){ cerrarToast(toast); }, 3800);
}

function cerrarToast(toast) {
  if (!toast || toast._cerrando) return;
  toast._cerrando = true;
  toast.classList.add('toast-out');
  setTimeout(function(){ if (toast.parentNode) toast.parentNode.removeChild(toast); }, 230);
}

function formatDate(d) {
  if (!d) return '';
  if (typeof d === 'string') return d;
  const dd = String(d.getDate()).padStart(2,'0');
  const mm = String(d.getMonth()+1).padStart(2,'0');
  return dd+'/'+mm+'/'+d.getFullYear();
}

// Convierte hora a formato 12h (hh:mm AM/PM)
// Acepta: "14:30:00", "14:30", "02:30 PM", "2:30 p.m.", etc.
function formatHora12(hora) {
  if (!hora) return '';
  hora = String(hora).trim();
  // Si ya tiene AM/PM, limpiar y reformatear
  var upper = hora.toUpperCase();
  if (upper.indexOf('AM') !== -1 || upper.indexOf('PM') !== -1 || upper.indexOf('A.M.') !== -1 || upper.indexOf('P.M.') !== -1) {
    // Ya está en formato 12h, solo limpiar
    var clean = hora.replace(/\s+/g,' ').replace(/\.\s*/g,'').trim();
    // Extraer hh:mm y periodo
    var match12 = clean.match(/(\d{1,2}):(\d{2})\s*(AM|PM|am|pm)/i);
    if (match12) {
      var hh12 = String(match12[1]).padStart(2,'0');
      return hh12 + ':' + match12[2] + ' ' + match12[3].toUpperCase();
    }
    return hora;
  }
  // Formato 24h: "HH:mm:ss" o "HH:mm"
  var parts = hora.split(':');
  if (parts.length < 2) return hora;
  var h = parseInt(parts[0], 10);
  var m = parts[1].padStart(2,'0');
  if (isNaN(h)) return hora;
  var periodo = h >= 12 ? 'PM' : 'AM';
  if (h === 0) h = 12;
  else if (h > 12) h = h - 12;
  return String(h).padStart(2,'0') + ':' + m + ' ' + periodo;
}

// Convierte cualquier formato de fecha a dd/mm/aaaa
// Acepta: "2026-03-25" (yyyy-MM-dd), "25/03/2026" (dd/MM/yyyy), Date objects
function formatFechaDDMMYYYY(val) {
  if (!val) return '';
  var s = String(val).trim();
  if (s === '') return '';
  // Ya está en dd/MM/yyyy
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(s)) return s;
  // Formato yyyy-MM-dd (de input[type=date])
  var iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return iso[3] + '/' + iso[2] + '/' + iso[1];
  // Formato con hora: "25/03/2026 02:30 PM" - extraer solo fecha
  var conHora = s.match(/^(\d{2}\/\d{2}\/\d{4})/);
  if (conHora) return conHora[1];
  return s;
}

// Parsea dd/MM/yyyy a Date (solo fecha, sin hora)
function parseFechaDDMMYYYY(val) {
  if (!val) return null;
  var s = String(val).trim();
  var m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (m) return new Date(parseInt(m[3]), parseInt(m[2])-1, parseInt(m[1]));
  // Intentar yyyy-MM-dd
  var iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return new Date(parseInt(iso[1]), parseInt(iso[2])-1, parseInt(iso[3]));
  return null;
}

// Devuelve la fecha de hoy en formato yyyy-MM-dd para input[type=date]
function getTodayISO() {
  var d = new Date();
  var mm = String(d.getMonth()+1).padStart(2,'0');
  var dd = String(d.getDate()).padStart(2,'0');
  return d.getFullYear() + '-' + mm + '-' + dd;
}

function getInitials(name) {
  if (!name) return '?';
  return name.split(' ').map(w=>w[0]).join('').substring(0,2).toUpperCase();
}

function hasAccess(func) {
  if (!currentUser) return false;
  if (currentUser.rol === 'Administrador') return true;
  return currentUser.funcionesAcceso.includes(func);
}

function hasAction(action) {
  if (!currentUser) return false;
  if (currentUser.rol === 'Administrador') return true;
  return currentUser.accionesPermitidas.includes(action);
}

function hasBuzonAction(action) {
  if (!currentUser) return false;
  if (currentUser.rol === 'Administrador') return true;
  return currentUser.accionesBuzon && currentUser.accionesBuzon.includes(action);
}

function hasSubCredencial(sub) {
  if (!currentUser) return false;
  if (currentUser.rol === 'Administrador') return true;
  return currentUser.subFuncionesCredenciales && currentUser.subFuncionesCredenciales.includes(sub);
}

function canViewSolicitudTipo(modulo) {
  if (!currentUser) return false;
  if (currentUser.rol === 'Administrador') return true;
  if (!currentUser.tiposSolicitudVer || currentUser.tiposSolicitudVer.length === 0) return false;
  return currentUser.tiposSolicitudVer.includes(modulo);
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// ===== AUTH =====
function showLoginTab(tab) {
  document.querySelectorAll('.login-tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.login-form').forEach(f => f.classList.add('hidden'));
  document.querySelector('[data-tab="'+tab+'"]').classList.add('active');
  document.getElementById('form-'+tab).classList.remove('hidden');
}

// ===== PERSISTENCIA DE SESIÓN (recordar hasta cerrar sesión) =====
var SESION_KEY = 'sesionSolicitudes_v1';

function guardarSesionLocal(usuario, contrasena) {
  // Frontend desacoplado (GitHub Pages): la sesión es el token firmado de la API; nunca se guarda la contraseña
  if (window.API_MODO) contrasena = '__token__';
  try {
    // Codificación segura para UTF-8 (ofuscación ligera, no es cifrado)
    var p = btoa(unescape(encodeURIComponent(contrasena)));
    localStorage.setItem(SESION_KEY, JSON.stringify({u: usuario, p: p}));
  } catch(e) {}
}

function leerSesionLocal() {
  try {
    var raw = localStorage.getItem(SESION_KEY);
    if (!raw) return null;
    var obj = JSON.parse(raw);
    if (!obj || !obj.u || !obj.p) return null;
    return {usuario: obj.u, contrasena: decodeURIComponent(escape(atob(obj.p)))};
  } catch(e) { return null; }
}

function limpiarSesionLocal() {
  try { localStorage.removeItem(SESION_KEY); } catch(e) {}
  if (window.API_MODO && window.API_CLIENTE) API_CLIENTE.setToken(null);
}

// ---------- Foto de la sesión: permite entrar al instante al volver a abrir el sistema ----------
var FOTO_SESION_KEY = 'sesionFoto_v1';
function guardarFotoSesion() {
  try {
    if (!currentUser || !currentUser.usuario) return;
    var cfg = {};
    for (var k in currentConfig) cfg[k] = currentConfig[k];
    if (cfg.LogotipoURL && String(cfg.LogotipoURL).length > 300000) cfg.LogotipoURL = 'HAS_LOGO';
    localStorage.setItem(FOTO_SESION_KEY, JSON.stringify({u: currentUser.usuario, user: currentUser, config: cfg, t: Date.now()}));
  } catch(e) {}
}
function leerFotoSesion(usuario) {
  try {
    var f = JSON.parse(localStorage.getItem(FOTO_SESION_KEY) || 'null');
    if (!f || !f.user || String(f.u) !== String(usuario)) return null;
    return f;
  } catch(e) { return null; }
}
function borrarFotoSesion() { try { localStorage.removeItem(FOTO_SESION_KEY); } catch(e) {} }

function cargarLogoDiferido() {
  if (currentConfig.LogotipoURL !== 'HAS_LOGO') return;
  google.script.run.withSuccessHandler(function(logo) {
    if (!currentUser) return;
    currentConfig.LogotipoURL = logo || '';
    applyTheme();
    if (typeof refreshLogos === 'function') refreshLogos();
  }).withFailureHandler(function(){ currentConfig.LogotipoURL = ''; }).obtenerLogoEmpresa();
}

// Vuelve a pintar el menú y los datos del usuario si cambiaron sus permisos o su perfil.
function actualizarIdentidadUI() {
  if (!currentUser) return;
  document.getElementById('sidebarEmpresa').textContent = currentConfig.NombreEmpresa || 'Sistema';
  document.getElementById('sidebarUserName').textContent = currentUser.nombre;
  document.getElementById('sidebarUserCargo').textContent = currentUser.cargo || currentUser.puesto;
  document.getElementById('sidebarUserAvatar').textContent = getInitials(currentUser.nombre);
  var bell = document.getElementById('headerNotifBtn');
  if (bell) bell.classList.toggle('hidden', !hasAccess('Notificaciones'));
  buildMenu();
  var activo = document.querySelector('[data-section="' + currentSection + '"]');
  if (activo) activo.classList.add('active');
  else if (currentSection && currentSection !== 'dashboard') navigateTo('dashboard');
}

// Intenta reingresar automáticamente con la sesión guardada (al recargar la página)
function intentarAutoLogin() {
  var ses = leerSesionLocal();
  if (!ses || !ses.usuario || !ses.contrasena) return false;

  // Entrada inmediata: con la foto de la última sesión se muestra el sistema al
  // instante (con los datos en caché) y la sesión se valida en segundo plano.
  var foto = leerFotoSesion(ses.usuario);
  if (foto) {
    currentUser = foto.user;
    currentConfig = foto.config || {};
    applyTheme();
    showApp();
    startAutoUpdate();
    cargarLogoDiferido();
    google.script.run.withSuccessHandler(function(r) {
      if (!currentUser) return;                       // cerró sesión mientras tanto
      if (r && r.success) {
        var antes = JSON.stringify(currentUser), antesCfg = JSON.stringify(currentConfig);
        var logo = currentConfig.LogotipoURL;
        currentUser = r.usuario;
        currentConfig = r.config || {};
        if (logo && String(logo).indexOf('data:') === 0 && currentConfig.LogotipoURL === 'HAS_LOGO') currentConfig.LogotipoURL = logo;
        applyTheme();
        if (JSON.stringify(currentUser) !== antes || JSON.stringify(currentConfig) !== antesCfg) actualizarIdentidadUI();
        guardarFotoSesion();
        cargarLogoDiferido();
      } else if (r && r.success === false) {
        // La clave cambió o el usuario fue desactivado: volver al inicio de sesión
        logout();
        showToast((r.message ? r.message + ' ' : '') + 'Inicie sesión nuevamente.', 'warning');
      }
    }).withFailureHandler(function() {
      // Sin conexión: se sigue trabajando con los datos guardados; el sondeo reintenta.
    }).iniciarSesionCompleto(ses.usuario, ses.contrasena);
    return true;
  }

  showLoading('Restaurando sesión...');
  google.script.run.withSuccessHandler(function(r) {
    if (r && r.success) {
      currentUser = r.usuario;
      currentConfig = r.config || {};
      RPC.usuario(currentUser.usuario);
      if (r.dashboard && r.dashboard.success) RPC.sembrar('obtenerDashboardUsuario', [currentUser.usuario], r.dashboard);
      applyTheme();
      hideLoading();
      showApp();
      startAutoUpdate();
      if (currentConfig.LogotipoURL === 'HAS_LOGO') {
        google.script.run.withSuccessHandler(function(logo) {
          currentConfig.LogotipoURL = logo || '';
          applyTheme();
          if (typeof refreshLogos === 'function') refreshLogos();
        }).withFailureHandler(function(){ currentConfig.LogotipoURL = ''; }).obtenerLogoEmpresa();
      }
    } else {
      // Credenciales guardadas ya no son válidas (p.ej. cambió la contraseña)
      limpiarSesionLocal();
      borrarFotoSesion();
      RPC.limpiar();
      hideLoading();
    }
  }).withFailureHandler(function() {
    hideLoading();
  }).iniciarSesionCompleto(ses.usuario, ses.contrasena, {dashboard: true});
  return true;
}

function doLogin() {
  const user = document.getElementById('loginUser').value.trim();
  const pass = document.getElementById('loginPass').value.trim();
  if (!user || !pass) return showToast('Ingrese su usuario, correo o DNI y su contraseña','warning');
  showLoading('Iniciando sesión...');
  google.script.run.withSuccessHandler(function(r) {
    if (r.success) {
      currentUser = r.usuario;
      currentConfig = r.config || {};
      // Recordar la sesión hasta cerrar sesión (con el nombre de usuario real,
      // aunque haya ingresado con su correo o DNI)
      guardarSesionLocal(currentUser.usuario || user, pass);
      RPC.usuario(currentUser.usuario);
      if (r.dashboard && r.dashboard.success) RPC.sembrar('obtenerDashboardUsuario', [currentUser.usuario], r.dashboard);
      applyTheme();
      // Mostrar la app de inmediato; el logo se carga en segundo plano
      hideLoading();
      showApp();
      showToast('Bienvenido, ' + currentUser.nombre, 'success');
      startAutoUpdate();
      // Cargar logo de forma diferida (no bloquea el ingreso)
      if (currentConfig.LogotipoURL === 'HAS_LOGO') {
        google.script.run.withSuccessHandler(function(logo) {
          currentConfig.LogotipoURL = logo || '';
          applyTheme();
          if (typeof refreshLogos === 'function') refreshLogos();
        }).withFailureHandler(function() {
          currentConfig.LogotipoURL = '';
        }).obtenerLogoEmpresa();
      }
    } else {
      hideLoading();
      showToast(r.message, 'error');
    }
  }).withFailureHandler(function(e) {
    hideLoading(); showToast('Error de conexión: ' + e.message, 'error');
  }).iniciarSesionCompleto(user, pass, {dashboard: true});
}

function doRegister() {
  const fields = ['regNombre','regDocumento','regCorreo','regTelefono','regPuesto','regUsuario','regContrasena'];
  const vals = {};
  for (let f of fields) {
    vals[f] = document.getElementById(f).value.trim();
    if (!vals[f]) return showToast('Complete todos los campos','warning');
  }
  showLoading('Registrando...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading();
    if (r.success) {
      showToast(r.message, 'success');
      showLoginTab('login');
    } else {
      showToast(r.message, 'error');
    }
  }).withFailureHandler(function(e) {
    hideLoading(); showToast('Error: '+e.message,'error');
  }).registrarUsuarioPublico({
    nombre: vals.regNombre, documento: vals.regDocumento, correo: vals.regCorreo,
    telefono: vals.regTelefono, puesto: vals.regPuesto,
    usuario: vals.regUsuario, contrasena: vals.regContrasena
  });
}

function doRecover() {
  const val = document.getElementById('recoverInput').value.trim();
  if (!val) return showToast('Ingrese su usuario, correo o DNI','warning');
  showLoading('Enviando...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading(); showToast(r.message, r.success?'success':'error');
  }).withFailureHandler(function(e) {
    hideLoading(); showToast('Error: '+e.message,'error');
  }).recuperarContrasena(val);
}

function doChangePassword() {
  const curr = document.getElementById('cpCurrent').value.trim();
  const newp = document.getElementById('cpNew').value.trim();
  const conf = document.getElementById('cpConfirm').value.trim();
  if (!curr || !newp || !conf) return showToast('Complete todos los campos','warning');
  if (newp !== conf) return showToast('Las contraseñas no coinciden','warning');
  if (newp.length < 4) return showToast('La contraseña debe tener al menos 4 caracteres','warning');
  showLoading('Cambiando contraseña...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading();
    showToast(r.message, r.success?'success':'error');
    if (r.success) {
      // Actualizar la sesión recordada con la nueva contraseña
      if (currentUser && currentUser.usuario) guardarSesionLocal(currentUser.usuario, newp);
      closeModal();
    }
  }).withFailureHandler(function(e) {
    hideLoading(); showToast('Error: '+e.message,'error');
  }).cambiarContrasena(currentUser.id, curr, newp);
}

function logout() {
  limpiarSesionLocal();
  borrarFotoSesion();
  RPC.limpiar();
  currentUser = null;
  currentConfig = {};
  if (updateInterval) clearInterval(updateInterval);
  window._dashData = null;
  toggleSidebar(false);
  closeModal();
  document.getElementById('loginContainer').classList.remove('hidden');
  document.getElementById('appContainer').classList.add('hidden');
  // Limpiar campos del formulario de login
  var lu = document.getElementById('loginUser'); if (lu) lu.value = '';
  var lp = document.getElementById('loginPass'); if (lp) lp.value = '';
}

// ===== APP =====
// Devuelve un color de tema válido. El azul por defecto de versiones anteriores
// (#1a237e) se ignora para conservar el tema de salud y bienestar.
function colorTemaValido(c) {
  c = String(c || '').trim();
  if (!/^#[0-9a-fA-F]{6}$/.test(c)) return '';
  if (c.toLowerCase() === '#1a237e') return '';
  return c;
}

function applyTheme() {
  var c = colorTemaValido(currentConfig.ColorFondoLogin);
  if (c) document.documentElement.style.setProperty('--primary', c);
  else document.documentElement.style.removeProperty('--primary');
}

function showApp() {
  RPC.usuario(currentUser.usuario);
  guardarFotoSesion();
  document.getElementById('loginContainer').classList.add('hidden');
  document.getElementById('appContainer').classList.remove('hidden');
  
  // Setup sidebar
  const logoEl = document.getElementById('sidebarLogo');
  var logoURL = currentConfig.LogotipoURL || '';
  if (logoURL && logoURL.indexOf('data:') === 0) {
    logoEl.innerHTML = '<img src="' + logoURL + '" alt="Logo">';
  } else {
    logoEl.innerHTML = '';
  }
  document.getElementById('sidebarEmpresa').textContent = currentConfig.NombreEmpresa || 'Sistema';
  document.getElementById('sidebarUserName').textContent = currentUser.nombre;
  document.getElementById('sidebarUserCargo').textContent = currentUser.cargo || currentUser.puesto;
  document.getElementById('sidebarUserAvatar').textContent = getInitials(currentUser.nombre);
  
  var bell = document.getElementById('headerNotifBtn');
  if (bell) bell.classList.toggle('hidden', !hasAccess('Notificaciones'));

  buildMenu();
  // Al iniciar sesión se muestra el Dashboard con los módulos a los que tiene acceso
  navigateTo('dashboard');
}

// Actualiza el logo en el sidebar cuando se carga de forma diferida
function refreshLogos() {
  guardarFotoSesion();
  var logoURL = currentConfig.LogotipoURL || '';
  var logoEl = document.getElementById('sidebarLogo');
  if (logoEl && logoURL && logoURL.indexOf('data:') === 0) {
    logoEl.innerHTML = '<img src="' + logoURL + '" alt="Logo">';
  }
}

function buildMenu() {
  const nav = document.getElementById('sidebarNav');

  function esVisible(item){
    if (item.customVisible) return item.customVisible();
    return item.always ||
      (item.func && hasAccess(item.func)) ||
      (item.funcAny && item.funcAny.some(function(f){ return hasAccess(f); }));
  }
  function ico(fa){ return '<i class="fa-solid '+fa+'"></i>'; }
  function navItemHtml(item, extraStyle){
    return '<div class="nav-item" data-section="'+item.id+'" onclick="navigateTo(\''+item.id+'\')" style="'+(extraStyle||'')+'" tabindex="0">' +
      '<span class="nav-icon">'+ico(item.icon)+'</span>' +
      '<span>'+item.label+'</span>' +
      '<span class="nav-badge hidden" id="badge-'+item.id+'"></span></div>';
  }
  function grupoHtml(icono, titulo, hijos){
    var abierto = hijos.some(function(it){ return it.id === currentSection; });
    var h = '<div class="nav-group">' +
      '<div class="nav-item nav-group-header" onclick="toggleMenuGroup(this)" data-open="'+(abierto?'1':'0')+'" tabindex="0">' +
        '<span class="nav-icon">'+ico(icono)+'</span><span>'+titulo+'</span>' +
        '<span class="nav-group-arrow" style="margin-left:auto;transition:transform 0.25s cubic-bezier(0.23,1,0.32,1);'+(abierto?'transform:rotate(90deg);':'')+'"><i class="fa-solid fa-chevron-right"></i></span>' +
      '</div>' +
      '<div class="nav-group-items" style="overflow:hidden;'+(abierto?'':'display:none;')+'">';
    hijos.forEach(function(item){ h += navItemHtml(item, 'padding-left:34px;'); });
    return h + '</div></div>';
  }
  function etiqueta(t){ return '<div class="nav-section-label">'+t+'</div>'; }

  const itemsPrincipal = [
    {id:'dashboard', icon:'fa-chart-pie', label:'Dashboard', always:true},
    {id:'notificaciones', icon:'fa-bell', label:'Notificaciones', func:'Notificaciones'},
    {id:'mensajes', icon:'fa-envelope', label:'Mensajes', func:'Mensajes'},
    {id:'chatai', icon:'fa-robot', label:'Chat IA', customVisible: function(){ return chatAIVisible(); }}
  ];
  // Grupo desplegable "Solicitudes"
  const itemsSolicitudes = [
    {id:'credenciales', icon:'fa-id-card', label:'Solicitud de Credenciales', func:'SolicitudCredenciales'},
    {id:'equipos', icon:'fa-laptop-medical', label:'Equipos y Materiales', func:'SolicitudEquipos'},
    {id:'soporte', icon:'fa-screwdriver-wrench', label:'Soporte Técnico', func:'SolicitudSoporte'},
    {id:'vacaciones', icon:'fa-umbrella-beach', label:'Solicitud de Vacaciones', func:'SolicitudVacaciones'}
  ];
  const itemsEspacio = [
    {id:'perfil', icon:'fa-user', label:'Mi Perfil', always:true},
    {id:'notas', icon:'fa-note-sticky', label:'Notas', always:true},
    {id:'claves', icon:'fa-key', label:'Claves', always:true}
  ];
  const itemsOperaciones = [
    {id:'inventario', icon:'fa-boxes-stacked', label:'Inventario', customVisible: function(){ return hasAccess('RegistrarEquipos') || hasAction('InventarioEquipo') || hasAction('RegistrarEquipo'); }},
    {id:'vigilancia', icon:'fa-shield-halved', label:'Vigilancia', func:'Vigilancia'},
    {id:'despachos', icon:'fa-truck-medical', label:'Despachos', func:'Despachos'},
    {id:'buzon', icon:'fa-inbox', label:'Buzón de Solicitudes', func:'BuzonSolicitudes'},
    {id:'consultas', icon:'fa-magnifying-glass-chart', label:'Consultas', func:'Consultas'},
    {id:'programacion', icon:'fa-code', label:'Programación', func:'Programacion'}
  ];
  const itemsAdmin = [
    {id:'usuarios', icon:'fa-users', label:'Usuarios', func:'Usuarios'}
  ];
  // Grupo desplegable "Configuraciones" (cada hijo es una sub-sección)
  var cfgIconos = {empresa:'fa-building', areas:'fa-sitemap', colores:'fa-palette', login:'fa-right-to-bracket', correos:'fa-envelope-open-text',
    secciones:'fa-folder-tree', plataformas:'fa-globe', tipos:'fa-laptop', soporte:'fa-headset', ia:'fa-robot'};
  const itemsConfig = CFG_SECCIONES.map(function(s){
    return {id:'cfg_'+s.key, icon:(cfgIconos[s.key] || 'fa-gear'), label:s.label, func:'Configuraciones'};
  });

  let html = etiqueta('Principal');
  itemsPrincipal.forEach(function(item){ if (esVisible(item)) html += navItemHtml(item); });
  var hijosSol = itemsSolicitudes.filter(esVisible);
  if (hijosSol.length) html += grupoHtml('fa-file-medical', 'Solicitudes', hijosSol);

  html += etiqueta('Mi espacio');
  itemsEspacio.forEach(function(item){ if (esVisible(item)) html += navItemHtml(item); });

  var ops = itemsOperaciones.filter(esVisible);
  if (ops.length) {
    html += etiqueta('Operaciones');
    ops.forEach(function(item){ html += navItemHtml(item); });
  }

  var adm = itemsAdmin.filter(esVisible);
  var hijosConfig = itemsConfig.filter(esVisible);
  if (adm.length || hijosConfig.length) {
    html += etiqueta('Administración');
    adm.forEach(function(item){ html += navItemHtml(item); });
    if (hijosConfig.length) html += grupoHtml('fa-gear', 'Configuraciones', hijosConfig);
  }

  nav.innerHTML = html;
}

// Expandir/contraer un grupo del menú
function toggleMenuGroup(headerEl){
  var abierto = headerEl.getAttribute('data-open') === '1';
  var nuevo = !abierto;
  headerEl.setAttribute('data-open', nuevo ? '1' : '0');
  var items = headerEl.parentNode.querySelector('.nav-group-items');
  var arrow = headerEl.querySelector('.nav-group-arrow');
  if (items) items.style.display = nuevo ? '' : 'none';
  if (arrow) arrow.style.transform = nuevo ? 'rotate(90deg)' : '';
}

function navigateTo(section) {
  RPC.navegar();
  currentSection = section;
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  const active = document.querySelector('[data-section="'+section+'"]');
  if (active) {
    active.classList.add('active');
    // Si la sección está dentro de un grupo colapsado, expandirlo
    if (active.parentNode && active.parentNode.classList && active.parentNode.classList.contains('nav-group-items')) {
      var cont = active.parentNode;
      if (cont.style.display === 'none') cont.style.display = '';
      var grpHeader = cont.parentNode.querySelector('.nav-group-header');
      if (grpHeader) {
        grpHeader.setAttribute('data-open','1');
        var grpArrow = grpHeader.querySelector('.nav-group-arrow');
        if (grpArrow) grpArrow.style.transform = 'rotate(90deg)';
      }
    }
  }
  
  // Close mobile sidebar
  toggleSidebar(false);
  
  const content = document.getElementById('contentBody');
  const header = document.getElementById('contentTitle');
  
  const titles = {
    notificaciones:'Notificaciones', mensajes:'Mensajes',
    credenciales:'Solicitud de Credenciales', equipos:'Equipos y Materiales',
    soporte:'Soporte Técnico', vacaciones:'Solicitud de Vacaciones', buzon:'Buzón de Solicitudes',
    inventario:'Inventario de Equipos y Materiales',
    consultas:'Consultas', usuarios:'Usuarios', configuraciones:'Configuraciones',
    programacion:'Programación', notas:'Notas', claves:'Claves', perfil:'Mi Perfil',
    vigilancia:'Vigilancia', despachos:'Despachos', dashboard:'Dashboard', chatai:'Chat con Inteligencia Artificial'
  };
  const migas = {
    dashboard:'Panel general', notificaciones:'Principal', mensajes:'Principal', chatai:'Principal',
    credenciales:'Solicitudes', equipos:'Solicitudes', soporte:'Solicitudes', vacaciones:'Solicitudes',
    perfil:'Mi espacio', notas:'Mi espacio', claves:'Mi espacio',
    inventario:'Operaciones', vigilancia:'Operaciones', despachos:'Operaciones', buzon:'Operaciones',
    consultas:'Operaciones', programacion:'Operaciones', usuarios:'Administración', configuraciones:'Administración'
  };
  var crumbEl = document.getElementById('contentCrumb');
  if (crumbEl) {
    var miga = section.indexOf('cfg_') === 0 ? 'Administración' : (migas[section] || 'Panel');
    crumbEl.innerHTML = '<i class="fa-solid fa-heart-pulse"></i>' + escapeHtml(miga);
  }
  var _tituloSeccion = titles[section] || '';
  if (section.indexOf('cfg_') === 0) {
    var _cfgMeta = CFG_SECCIONES.filter(function(s){ return 'cfg_'+s.key === section; })[0];
    _tituloSeccion = 'Configuración · ' + (_cfgMeta ? _cfgMeta.label : '');
  }
  header.textContent = _tituloSeccion;
  
  content.classList.toggle('content-chat', section === 'chatai');
  content.innerHTML = '<div class="page-enter" id="pageContent"></div>';
  const page = document.getElementById('pageContent');
  
  if (typeof window.scrollTo === 'function') window.scrollTo(0, 0);
  switch(section) {
    case 'dashboard': renderDashboard(page); break;
    case 'chatai': renderChatAI(page); break;
    case 'notificaciones': renderNotificaciones(page); break;
    case 'mensajes': renderMensajes(page); break;
    case 'credenciales': renderCredenciales(page); break;
    case 'equipos': renderEquipos(page); break;
    case 'inventario': renderInventario(page); break;
    case 'vigilancia': renderVigilancia(page); break;
    case 'despachos': renderDespachos(page); break;
    case 'soporte': renderSoporte(page); break;
    case 'vacaciones': renderVacaciones(page); break;
    case 'buzon': renderBuzon(page); break;
    case 'consultas': renderConsultas(page); break;
    case 'programacion': renderProgramacion(page); break;
    case 'perfil': renderPerfil(page); break;
    case 'notas': renderNotas(page); break;
    case 'claves': renderClaves(page); break;
    case 'usuarios': renderUsuarios(page); break;
    case 'configuraciones': renderConfiguraciones(page); break;
    default:
      if (section.indexOf('cfg_') === 0) renderConfigSeccion(page, section.substring(4));
      break;
  }
}

function toggleSidebar(forzar) {
  var sb = document.getElementById('sidebar');
  var abrir = (typeof forzar === 'boolean') ? forzar : !sb.classList.contains('open');
  sb.classList.toggle('open', abrir);
  document.body.classList.toggle('sidebar-open', abrir);
}

// ===== NOTIFICATIONS =====
function renderNotificaciones(page) {
  const today = new Date();
  const todayStr = formatDate(today);
  page.innerHTML = '<div class="filter-bar"><label style="font-weight:600;font-size:0.85em;">Fecha:</label>' +
    '<input type="date" class="form-input" id="notifDate" onchange="loadNotificaciones()" value="' + today.toISOString().split('T')[0] + '">' +
    '<button class="btn btn-sm btn-outline" onclick="markAllNotifRead()">Marcar todas como leídas</button></div>' +
    '<div id="notifList"><div class="empty-state"><div class="loader loader-dark"></div><p>Cargando...</p></div></div>';
  loadNotificaciones();
}

function loadNotificaciones() {
  const dateInput = document.getElementById('notifDate');
  const d = new Date(dateInput.value + 'T12:00:00');
  const fecha = formatDate(d);
  
  rpcLista(); google.script.run.withSuccessHandler(function(notifs) {
    const container = document.getElementById('notifList');
    if (!notifs || notifs.length === 0) {
      container.innerHTML = '<div class="empty-state"><div class="empty-icon">🔔</div><p>No hay notificaciones para esta fecha</p></div>';
      return;
    }
    let html = '';
    notifs.forEach(function(n) {
      var horaFormateada = formatHora12(n.hora);
      var fechaMostrar = n.fecha || '';
      html += '<div class="notif-item ' + (n.leida==='No'?'unread':'') + '" onclick="markNotifRead(\''+n.id+'\')">' +
        (n.leida==='No'?'<div class="notif-dot"></div>':'<div style="width:10px"></div>') +
        '<div class="notif-content"><p>' + escapeHtml(n.mensaje) + '</p>' +
        '<span class="notif-time">' + fechaMostrar + ' ' + horaFormateada + ' | ' + escapeHtml(n.tipo) + (n.funcionRelacionada?' | '+n.funcionRelacionada:'') + '</span></div></div>';
    });
    container.innerHTML = html;
  }).obtenerNotificaciones(currentUser.usuario, fecha, currentUser.funcionesAcceso);
}

function markNotifRead(id) {
  google.script.run.withSuccessHandler(function() {
    loadNotificaciones();
    updateBadges();
  }).marcarNotificacionLeida(id);
}

function markAllNotifRead() {
  showLoading('Marcando como leídas...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading();
    showToast('Todas las notificaciones marcadas como leídas','success');
    
    // Limpiar inmediatamente TODOS los badges de notificaciones del menú
    clearAllNotifBadges();
    
    // Recargar la lista de notificaciones
    loadNotificaciones();
    
    // Verificar con el servidor para confirmar
    updateBadges();
  }).withFailureHandler(function(e) {
    hideLoading();
    showToast('Error: ' + e.message, 'error');
  }).marcarTodasNotificacionesLeidas(currentUser.usuario);
}

// Limpia todos los badges de notificación del menú (no mensajes)
function clearAllNotifBadges() {
  var allBadgeIds = ['badge-notificaciones','badge-credenciales','badge-equipos','badge-soporte','badge-buzon','badge-usuarios','badge-configuraciones'];
  for (var i = 0; i < allBadgeIds.length; i++) {
    var badge = document.getElementById(allBadgeIds[i]);
    if (badge) {
      badge.textContent = '0';
      badge.classList.add('hidden');
    }
  }
}

// ===== MESSAGES =====
function renderMensajes(page) {
  let tabsHtml = '<div class="tabs">' +
    '<div class="tab active" onclick="showMsgTab(\'recibidos\',this)">📥 Recibidos</div>' +
    '<div class="tab" onclick="showMsgTab(\'enviados\',this)">📤 Enviados</div>' +
    '<div class="tab" onclick="showMsgTab(\'nuevo\',this)">✏️ Nuevo Mensaje</div>';
  if (currentUser.rol === 'Administrador') {
    tabsHtml += '<div class="tab" onclick="showMsgTab(\'admin\',this)">👁️ Ver por Usuario</div>';
    tabsHtml += '<div class="tab" onclick="showMsgTab(\'notifacceso\',this)">📧 Notificación de Acceso</div>';
  }
  tabsHtml += '</div>';
  page.innerHTML = tabsHtml + '<div id="msgContent"></div>';
  showMsgTab('recibidos', document.querySelector('.tab.active'));
}

function showMsgTab(tab, el) {
  document.querySelectorAll('.tabs .tab').forEach(t=>t.classList.remove('active'));
  if(el) el.classList.add('active');
  const container = document.getElementById('msgContent');
  
  if (tab === 'nuevo') {
    renderNuevoMensaje(container);
  } else if (tab === 'admin') {
    renderAdminMensajes(container);
  } else if (tab === 'notifacceso') {
    renderNotifAcceso(container);
  } else {
    container.innerHTML = '<div class="empty-state"><div class="loader loader-dark"></div></div>';
    const fn = tab === 'recibidos' ? 'obtenerMensajesRecibidos' : 'obtenerMensajesEnviados';
    google.script.run.withSuccessHandler(function(msgs) {
      if (!msgs || msgs.length === 0) {
        container.innerHTML = '<div class="empty-state"><div class="empty-icon">✉️</div><p>No hay mensajes</p></div>';
        return;
      }
      let html = '';
      msgs.forEach(m => {
        const from = tab === 'recibidos' ? m.de : m.para;
        html += '<div class="msg-item ' + (m.leido==='No'&&tab==='recibidos'?'unread':'') + '" onclick="viewMessage(\''+m.id+'\',\''+escapeHtml(m.de)+'\',\''+escapeHtml(m.para)+'\',this)">' +
          '<div class="msg-avatar">' + getInitials(from) + '</div>' +
          '<div class="msg-content"><div class="msg-header"><span class="msg-from">' + escapeHtml(from) + '</span>' +
          '<span class="msg-date">' + m.fecha + ' ' + formatHora12(m.hora) + '</span></div>' +
          '<div class="msg-subject">' + escapeHtml(m.asunto) + '</div>' +
          '<div class="msg-preview">' + escapeHtml(m.texto) + '</div></div></div>';
      });
      container.innerHTML = html;
    })[fn](currentUser.usuario);
  }
}

function viewMessage(id, de, para, el) {
  google.script.run.marcarMensajeLeido(id);
  if (el) el.classList.remove('unread');
  
  const container = document.getElementById('msgContent');
  // Find message data from the element
  const subject = el.querySelector('.msg-subject').textContent;
  const body = el.querySelector('.msg-preview').textContent;
  const date = el.querySelector('.msg-date').textContent;
  
  container.innerHTML = '<div class="card"><div class="card-header"><h3>' + escapeHtml(subject) + '</h3>' +
    '<button class="btn btn-sm btn-outline" onclick="showMsgTab(\'recibidos\',null)">← Volver</button></div>' +
    '<div class="msg-detail"><div class="msg-detail-header"><div class="msg-detail-meta">' +
    '<p><strong>De:</strong> ' + escapeHtml(de) + '</p>' +
    '<p><strong>Para:</strong> ' + escapeHtml(para) + '</p>' +
    '<p><strong>Fecha:</strong> ' + date + '</p></div></div>' +
    '<div class="msg-detail-body">' + escapeHtml(body) + '</div></div></div>';
  updateBadges();
}

function renderNuevoMensaje(container) {
  google.script.run.withSuccessHandler(function(users) {
    let opts = '<option value="">Seleccionar usuario...</option>';
    users.forEach(u => {
      if (u.usuario !== currentUser.usuario) {
        opts += '<option value="'+escapeHtml(u.usuario)+'">'+escapeHtml(u.nombre)+' ('+escapeHtml(u.usuario)+')</option>';
      }
    });
    container.innerHTML = '<div class="card"><div class="card-body">' +
      '<div class="form-group"><label>Para: <span class="required">*</span></label>' +
      '<select class="form-input" id="msgTo">' + opts + '</select></div>' +
      '<div class="form-group"><label>Asunto: <span class="required">*</span></label>' +
      '<input type="text" class="form-input" id="msgSubject" placeholder="Asunto del mensaje"></div>' +
      '<div class="form-group"><label>Mensaje: <span class="required">*</span></label>' +
      '<textarea class="form-input" id="msgBody" rows="5" placeholder="Escriba su mensaje..."></textarea></div>' +
      '<button class="btn btn-primary" onclick="sendMessage()">📤 Enviar Mensaje</button></div></div>';
  }).obtenerListaUsuarios();
}

function sendMessage() {
  const to = document.getElementById('msgTo').value;
  const subject = document.getElementById('msgSubject').value.trim();
  const body = document.getElementById('msgBody').value.trim();
  if (!to||!subject||!body) return showToast('Complete todos los campos','warning');
  showLoading('Enviando mensaje...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading();
    showToast(r.message, r.success?'success':'error');
    if (r.success) { updateBadges(); showMsgTab('enviados', document.querySelectorAll('.tabs .tab')[1]); }
  }).withFailureHandler(function(e) {
    hideLoading(); showToast('Error: '+e.message,'error');
  }).enviarMensaje(currentUser.usuario, to, subject, body);
}

function renderAdminMensajes(container) {
  google.script.run.withSuccessHandler(function(users) {
    let opts = '<option value="">Seleccionar usuario...</option>';
    users.forEach(u => {
      opts += '<option value="'+escapeHtml(u.usuario)+'">'+escapeHtml(u.nombre)+' ('+escapeHtml(u.usuario)+')</option>';
    });
    container.innerHTML = '<div class="filter-bar"><select class="form-input" id="adminMsgUser" onchange="loadAdminMessages()">' + opts + '</select></div>' +
      '<div id="adminMsgList"></div>';
  }).obtenerListaUsuarios();
}

function loadAdminMessages() {
  const user = document.getElementById('adminMsgUser').value;
  if (!user) return;
  rpcLista(); google.script.run.withSuccessHandler(function(r) {
    const container = document.getElementById('adminMsgList');
    let html = '<h4 style="margin:15px 0 10px;color:var(--primary);">Recibidos</h4>';
    if (r.recibidos.length === 0) html += '<p style="color:var(--text-light);font-size:0.85em;">Sin mensajes recibidos</p>';
    r.recibidos.forEach(m => {
      html += '<div class="msg-item"><div class="msg-avatar">'+getInitials(m.de)+'</div><div class="msg-content">' +
        '<div class="msg-header"><span class="msg-from">De: '+escapeHtml(m.de)+'</span><span class="msg-date">'+m.fecha+' '+formatHora12(m.hora)+'</span></div>' +
        '<div class="msg-subject">'+escapeHtml(m.asunto)+'</div><div class="msg-preview">'+escapeHtml(m.texto)+'</div></div></div>';
    });
    html += '<h4 style="margin:15px 0 10px;color:var(--primary);">Enviados</h4>';
    if (r.enviados.length === 0) html += '<p style="color:var(--text-light);font-size:0.85em;">Sin mensajes enviados</p>';
    r.enviados.forEach(m => {
      html += '<div class="msg-item"><div class="msg-avatar">'+getInitials(m.para)+'</div><div class="msg-content">' +
        '<div class="msg-header"><span class="msg-from">Para: '+escapeHtml(m.para)+'</span><span class="msg-date">'+m.fecha+' '+formatHora12(m.hora)+'</span></div>' +
        '<div class="msg-subject">'+escapeHtml(m.asunto)+'</div><div class="msg-preview">'+escapeHtml(m.texto)+'</div></div></div>';
    });
    container.innerHTML = html;
  }).obtenerMensajesDeUsuario(user, currentUser.rol);
}

// ===== CREDENCIALES =====
function renderCredenciales(page) {
  let subNav = '<div class="sub-nav">';
  if (hasSubCredencial('AltaCorreo')) subNav += '<button class="sub-nav-btn active" onclick="showCredTab(\'alta\',this)">📧 Alta de Correo</button>';
  if (hasSubCredencial('AccesoPlataformas')) subNav += '<button class="sub-nav-btn" onclick="showCredTab(\'acceso\',this)">🔓 Acceso a Plataformas</button>';
  if (hasSubCredencial('BajaPlataformas')) subNav += '<button class="sub-nav-btn" onclick="showCredTab(\'bajaPlat\',this)">🔒 Baja de Plataformas</button>';
  if (hasSubCredencial('BajaCorreo')) subNav += '<button class="sub-nav-btn" onclick="showCredTab(\'bajaCorreo\',this)">📧 Baja de Correo</button>';
  subNav += '</div><div id="credContent"></div>';
  page.innerHTML = subNav;
  
  // Show first available tab
  const firstBtn = page.querySelector('.sub-nav-btn');
  if (firstBtn) firstBtn.click();
}

function showCredTab(tab, el) {
  document.querySelectorAll('.sub-nav-btn').forEach(b=>b.classList.remove('active'));
  if(el) el.classList.add('active');
  const container = document.getElementById('credContent');
  
  switch(tab) {
    case 'alta': renderAltaCorreo(container); break;
    case 'acceso': renderAccesoPlataforma(container); break;
    case 'bajaPlat': renderBajaPlataforma(container); break;
    case 'bajaCorreo': renderBajaCorreo(container); break;
  }
}

// Opciones del selector "Tipo de Documento de Identidad"
var TIPOS_DOCUMENTO = ['DNI','Carnet de Extranjería','Carnet Temporal','Cédula','Pasaporte','Otro'];

function buildTipoDocOptions(valorActual) {
  var opts = '<option value="">Seleccionar...</option>';
  var encontrado = false;
  TIPOS_DOCUMENTO.forEach(function(v) {
    var sel = (v === valorActual) ? ' selected' : '';
    if (v === valorActual) encontrado = true;
    opts += '<option value="'+escapeHtml(v)+'"'+sel+'>'+escapeHtml(v)+'</option>';
  });
  // Conservar un valor previo que no esté en la lista
  if (valorActual && !encontrado) {
    opts += '<option value="'+escapeHtml(valorActual)+'" selected>'+escapeHtml(valorActual)+'</option>';
  }
  return opts;
}

function renderAltaCorreo(container) {
  container.innerHTML = '<div class="empty-state"><div class="loader loader-dark"></div><p>Cargando formulario...</p></div>';
  google.script.run.withSuccessHandler(function(opciones) {
    opciones = opciones || {tiposContrato:[], areas:[], sedes:[]};
    
    function buildCombo(id, label, items) {
      var opts = '<option value="">Seleccionar...</option>';
      items.forEach(function(v) { opts += '<option value="'+escapeHtml(v)+'">'+escapeHtml(v)+'</option>'; });
      opts += '<option value="__NUEVO__">+ Registrar nuevo</option>';
      return '<div class="form-group"><label>' + label + '</label>' +
        '<select class="form-input" id="'+id+'Select" onchange="toggleComboNuevo(\''+id+'\')">' + opts + '</select>' +
        '<input type="text" class="form-input hidden" id="'+id+'Nuevo" placeholder="Escriba el nuevo valor..." style="margin-top:6px;"></div>';
    }
    
    container.innerHTML = '<div class="card"><div class="card-header"><h3>📧 Alta de Correo Corporativo</h3></div><div class="card-body">' +
      '<div class="form-grid">' +
      '<div class="form-group"><label>Nombre <span class="required">*</span></label><input type="text" class="form-input" id="altaNombre" placeholder="Nombre"></div>' +
      '<div class="form-group"><label>Apellido <span class="required">*</span></label><input type="text" class="form-input" id="altaApellido" placeholder="Apellido"></div>' +
      '<div class="form-group"><label>Tipo de Documento de Identidad</label><select class="form-input" id="altaTipoDocumento">' + buildTipoDocOptions('') + '</select></div>' +
      '<div class="form-group"><label>Documento de Identidad</label><input type="text" class="form-input" id="altaDocumento" placeholder="Documento"></div>' +
      _acCamposHtml('altaAP', opciones.areasCargos, {obligatorio: true}) +
      '<div class="form-group"><label>Teléfono</label><input type="text" class="form-input" id="altaTelefono" placeholder="Teléfono"></div>' +
      '<div class="form-group"><label>Correo solicitado (opcional)</label><input type="email" class="form-input" id="altaCorreo" placeholder="correo@empresa.com"></div>' +
      buildCombo('altaTipoContrato', 'Tipo de Contrato', opciones.tiposContrato) +
      buildCombo('altaSede', 'Sede', opciones.sedes) +
      '<div class="form-group"><label>Asistencia</label><select class="form-input" id="altaAsistencia"><option value="">Seleccionar...</option><option value="Sí">Sí</option><option value="No">No</option></select></div>' +
      '<div class="form-group full-width"><label>Observación</label><textarea class="form-input" id="altaObservacion" rows="2" placeholder="Observaciones adicionales..."></textarea></div>' +
      '<div class="form-group full-width"><label>Motivo de la Solicitud</label><textarea class="form-input" id="altaMotivo" rows="2" placeholder="Describa el motivo de la solicitud..."></textarea></div>' +
      '</div><button class="btn btn-primary" onclick="submitAltaCorreo()">📤 Enviar Solicitud</button></div></div>';
  }).withFailureHandler(function(e) {
    container.innerHTML = '<div class="card"><div class="card-header"><h3>📧 Alta de Correo Corporativo</h3></div><div class="card-body">' +
      '<div class="empty-state"><div class="empty-icon">⚠️</div><p>No se pudieron cargar las áreas y los puestos del formulario' + (e && e.message ? ': ' + escapeHtml(e.message) : '.') + '</p>' +
      '<button class="btn btn-primary btn-sm" style="margin-top:12px" onclick="renderAltaCorreo(document.getElementById(\'credContent\'))"><i class="fa-solid fa-rotate-right"></i> Reintentar</button></div></div></div>';
  }).obtenerOpcionesCorreoCorp();
}

// =====================================================
// ÁREAS Y CARGOS
// Catálogo de Configuración → Áreas y Cargos: áreas (departamentos) y los puestos de cada una.
// Se usa en los selectores encadenados «Área» → «Puesto en la empresa».
// =====================================================
var _acForm = {};   // por prefijo: {cat, area, puesto, obligatorio}

function _acNormTxt(s){ return String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim(); }
function _acBuscarArea(cat, nombre){
  var k = _acNormTxt(nombre); if (!k) return null;
  for (var i = 0; i < (cat || []).length; i++) if (_acNormTxt(cat[i].nombre) === k) return cat[i];
  return null;
}

// HTML de los dos campos. opts: {obligatorio, area, puesto} (area/puesto = valores actuales del registro)
function _acCamposHtml(pref, cat, opts){
  opts = opts || {};
  cat = Array.isArray(cat) ? cat : [];
  _acForm[pref] = {cat: cat, area: opts.area || '', puesto: opts.puesto || '', obligatorio: !!opts.obligatorio};
  var req = opts.obligatorio && cat.length ? ' <span class="required">*</span>' : '';
  var areaOpts, deshab = '', ayuda = '';
  if (!cat.length && !opts.area) {
    areaOpts = '<option value="">No hay áreas registradas</option>';
    deshab = ' disabled';
    ayuda = '<div class="field-hint" id="' + pref + 'AreaAyuda"><i class="fa-solid fa-circle-info"></i> Las áreas y sus puestos se registran en <strong>Configuración → Áreas y Cargos</strong>.</div>';
  } else {
    var actual = _acBuscarArea(cat, opts.area);
    areaOpts = '<option value="">Seleccionar área...</option>' + cat.map(function(a){
      return '<option value="' + escapeHtml(a.nombre) + '"' + (actual === a ? ' selected' : '') + '>' + escapeHtml(a.nombre) + '</option>';
    }).join('');
    if (opts.area && !actual) areaOpts += '<option value="' + escapeHtml(opts.area) + '" selected>' + escapeHtml(opts.area) + ' (no registrada)</option>';
  }
  var ini = _acPuestoOpciones(pref, opts.area || '');
  return '<div class="form-group"><label for="' + pref + 'Area">Área' + req + '</label>' +
      '<select class="form-input" id="' + pref + 'Area"' + deshab + ' onchange="_acAreaCambio(\'' + pref + '\')">' + areaOpts + '</select>' + ayuda + '</div>' +
    '<div class="form-group' + (ini.activo ? '' : ' ac-bloqueado') + '"><label for="' + pref + 'Puesto">Puesto en la empresa' + req + '</label>' +
      '<select class="form-input" id="' + pref + 'Puesto"' + (ini.activo ? '' : ' disabled') + '>' + ini.html + '</select></div>';
}

// Opciones del selector de puestos para un área
function _acPuestoOpciones(pref, areaNombre, puestoSel){
  var f = _acForm[pref] || {cat: []};
  if (puestoSel === undefined) puestoSel = f.puesto;
  if (!areaNombre) return {html: '<option value="">Seleccione primero el Área</option>', activo: false};
  var a = _acBuscarArea(f.cat, areaNombre);
  var cargos = a ? a.cargos.map(function(c){ return c.nombre; }) : [];
  var legado = (_acNormTxt(areaNombre) === _acNormTxt(f.area) && f.puesto &&
    !cargos.some(function(c){ return _acNormTxt(c) === _acNormTxt(f.puesto); })) ? f.puesto : '';
  if (!cargos.length && !legado) return {html: '<option value="">Esta área no tiene puestos registrados</option>', activo: false};
  var html = '<option value="">Seleccionar puesto...</option>' + cargos.map(function(c){
    return '<option value="' + escapeHtml(c) + '"' + (_acNormTxt(c) === _acNormTxt(puestoSel) ? ' selected' : '') + '>' + escapeHtml(c) + '</option>';
  }).join('');
  if (legado) html += '<option value="' + escapeHtml(legado) + '"' + (_acNormTxt(legado) === _acNormTxt(puestoSel) ? ' selected' : '') + '>' + escapeHtml(legado) + ' (no registrado)</option>';
  return {html: html, activo: true};
}

function _acAreaCambio(pref){
  var selA = document.getElementById(pref + 'Area'), selP = document.getElementById(pref + 'Puesto');
  if (!selA || !selP) return;
  var f = _acForm[pref] || {}, prev = selP.value;
  // Al volver al área original del registro se recupera su puesto
  if (_acNormTxt(selA.value) === _acNormTxt(f.area) && f.puesto) {
    var a = _acBuscarArea(f.cat, selA.value);
    var esDeArea = a && a.cargos.some(function(c){ return _acNormTxt(c.nombre) === _acNormTxt(prev); });
    if (!esDeArea) prev = f.puesto;
  }
  var r = _acPuestoOpciones(pref, selA.value, prev);
  selP.innerHTML = r.html;
  selP.disabled = !r.activo;
  selP.closest('.form-group').classList.toggle('ac-bloqueado', !r.activo);
}

// {area, puesto} elegidos, o {error} si falta algo obligatorio
function _acValores(pref){
  var f = _acForm[pref] || {cat: []};
  var selA = document.getElementById(pref + 'Area'), selP = document.getElementById(pref + 'Puesto');
  var area = selA ? String(selA.value || '').trim() : '', puesto = (selP && !selP.disabled) ? String(selP.value || '').trim() : '';
  if (f.obligatorio && f.cat.length) {
    if (!area) { if (selA) selA.focus(); return {error: 'Seleccione el Área.'}; }
    if (selP && !selP.disabled && !puesto) { selP.focus(); return {error: 'Seleccione el Puesto en la empresa.'}; }
  }
  return {area: area, puesto: puesto};
}

// ---------- Configuración → Áreas y Cargos ----------
var _acCat = [];

function renderConfigAreas(page){
  page.innerHTML = '<div class="empty-state"><div class="loader loader-dark"></div><p>Cargando áreas y cargos…</p></div>';
  google.script.run.withSuccessHandler(function(r){
    if (window._cfgSeccionActual !== 'areas') return;
    if (!r || !r.success) {
      page.innerHTML = '<div class="empty-state"><div class="empty-icon">⚠️</div><p>' + escapeHtml((r && r.message) || 'No se pudo cargar el catálogo.') + '</p>' +
        '<button class="btn btn-primary btn-sm" style="margin-top:12px" onclick="renderConfigActual()"><i class="fa-solid fa-rotate-right"></i> Reintentar</button></div>';
      return;
    }
    _acCat = r.areas || [];
    _acPintar();
  }).withFailureHandler(function(e){
    page.innerHTML = '<div class="empty-state"><div class="empty-icon">⚠️</div><p>Error: ' + escapeHtml(e && e.message || String(e)) + '</p>' +
      '<button class="btn btn-primary btn-sm" style="margin-top:12px" onclick="renderConfigActual()"><i class="fa-solid fa-rotate-right"></i> Reintentar</button></div>';
  }).obtenerAreasCargos();
}

function _acPintar(enfocar){
  var page = document.getElementById('pageContent');
  if (!page || window._cfgSeccionActual !== 'areas') return;
  var buscarPrevio = (document.getElementById('acBuscar') || {}).value || '';
  var nCargos = _acCat.reduce(function(t, a){ return t + a.cargos.length; }, 0);
  var html = '<div class="config-section ac">' +
    '<div class="ac-cab"><div><h4>🏷️ Áreas y Cargos</h4>' +
      '<p>Registre las áreas (departamentos) de la empresa y los puestos de cada una. Se muestran en <strong>Solicitud de Credenciales → 📧 Alta de Correo</strong>: primero se elige el Área y luego el Puesto de esa área.</p></div>' +
      '<div class="ac-resumen"><span><b>' + _acCat.length + '</b> ' + (_acCat.length === 1 ? 'área' : 'áreas') + '</span><span><b>' + nCargos + '</b> ' + (nCargos === 1 ? 'puesto' : 'puestos') + '</span></div></div>' +
    '<form class="ac-nueva" onsubmit="acAgregarArea(event)" autocomplete="off">' +
      '<label for="acNuevaArea" class="ac-nueva-lbl">Nueva área</label>' +
      '<div class="ac-nueva-fila"><input type="text" class="form-input" id="acNuevaArea" maxlength="120" placeholder="Ej.: Ventas, Logística, Recursos Humanos">' +
      '<button type="submit" class="btn btn-primary"><i class="fa-solid fa-plus"></i> Agregar área</button></div></form>';
  if (!_acCat.length) {
    html += '<div class="ac-vacio-total"><div class="ac-vacio-ico"><i class="fa-solid fa-sitemap"></i></div>' +
      '<p><strong>Aún no hay áreas registradas.</strong><br>Agregue la primera arriba o importe las áreas y puestos que ya figuran en los correos corporativos registrados.</p>' +
      '<button type="button" class="btn btn-outline" onclick="acImportar()"><i class="fa-solid fa-file-import"></i> Importar de los registros existentes</button></div>';
  } else {
    html += '<div class="ac-barra">' +
      '<div class="ac-buscar"><i class="fa-solid fa-magnifying-glass"></i><input type="search" class="form-input" id="acBuscar" placeholder="Buscar área o puesto…" oninput="_acFiltrar()" value="' + escapeHtml(buscarPrevio) + '"></div>' +
      '<button type="button" class="btn btn-sm btn-outline" onclick="acImportar()" title="Agrega al catálogo las áreas y puestos que figuran en los correos corporativos y solicitudes, sin borrar nada"><i class="fa-solid fa-file-import"></i> Importar de los registros</button></div>' +
      '<div class="ac-grid" id="acGrid">' + _acCat.map(_acTarjeta).join('') + '</div>' +
      '<div class="ac-sin-res" id="acSinRes" hidden>No hay áreas ni puestos que coincidan con la búsqueda.</div>';
  }
  html += '</div>';
  page.innerHTML = html;
  if (buscarPrevio) _acFiltrar();
  if (enfocar) {
    var el = document.querySelector(enfocar);
    if (el) { el.focus(); var card = el.closest('.ac-area'); if (card && card.scrollIntoView) card.scrollIntoView({block: 'nearest', behavior: 'smooth'}); }
  }
}

function _acTarjeta(a){
  var id = escapeHtml(a.id), n = a.cargos.length;
  var lista = n ? a.cargos.map(function(c){
    return '<li data-busca="' + escapeHtml(_acNormTxt(c.nombre)) + '"><span>' + escapeHtml(c.nombre) + '</span>' +
      '<button type="button" class="ac-ico" title="Renombrar puesto" aria-label="Renombrar ' + escapeHtml(c.nombre) + '" onclick="acEditarCargo(\'' + id + '\',\'' + escapeHtml(c.id) + '\')"><i class="fa-solid fa-pen"></i></button>' +
      '<button type="button" class="ac-ico peligro" title="Eliminar puesto" aria-label="Eliminar ' + escapeHtml(c.nombre) + '" onclick="acEliminarCargo(\'' + id + '\',\'' + escapeHtml(c.id) + '\')"><i class="fa-solid fa-trash-can"></i></button></li>';
  }).join('') : '<li class="ac-vacio">Sin puestos todavía. Agregue el primero.</li>';
  return '<section class="ac-area" data-id="' + id + '" data-busca="' + escapeHtml(_acNormTxt(a.nombre)) + '">' +
    '<header><div class="ac-area-ico"><i class="fa-solid fa-building-user"></i></div>' +
      '<div class="ac-area-tit"><b>' + escapeHtml(a.nombre) + '</b><small>' + n + (n === 1 ? ' puesto' : ' puestos') + (a.descripcion ? ' · ' + escapeHtml(a.descripcion) : '') + '</small></div>' +
      '<button type="button" class="ac-ico" title="Editar área" aria-label="Editar área ' + escapeHtml(a.nombre) + '" onclick="acEditarArea(\'' + id + '\')"><i class="fa-solid fa-pen"></i></button>' +
      '<button type="button" class="ac-ico peligro" title="Eliminar área" aria-label="Eliminar área ' + escapeHtml(a.nombre) + '" onclick="acEliminarArea(\'' + id + '\')"><i class="fa-solid fa-trash-can"></i></button></header>' +
    '<ul class="ac-cargos">' + lista + '</ul>' +
    '<form class="ac-add" onsubmit="acAgregarCargo(event,\'' + id + '\')" autocomplete="off">' +
      '<input type="text" class="form-input" id="acNuevoCargo_' + id + '" maxlength="120" placeholder="Nuevo puesto en ' + escapeHtml(a.nombre) + '" aria-label="Nuevo puesto en ' + escapeHtml(a.nombre) + '">' +
      '<button type="submit" class="btn btn-sm btn-primary" aria-label="Agregar puesto"><i class="fa-solid fa-plus"></i></button></form>' +
  '</section>';
}

function _acFiltrar(){
  var q = _acNormTxt((document.getElementById('acBuscar') || {}).value || ''), visibles = 0;
  document.querySelectorAll('#acGrid .ac-area').forEach(function(card){
    var enArea = !q || card.getAttribute('data-busca').indexOf(q) !== -1, enCargo = false;
    card.querySelectorAll('.ac-cargos li[data-busca]').forEach(function(li){
      var m = !!q && li.getAttribute('data-busca').indexOf(q) !== -1;
      li.classList.toggle('ac-coincide', m);
      if (m) enCargo = true;
    });
    var ver = enArea || enCargo;
    card.hidden = !ver; if (ver) visibles++;
  });
  var sr = document.getElementById('acSinRes'); if (sr) sr.hidden = visibles > 0;
}

function _acArea(id){ for (var i = 0; i < _acCat.length; i++) if (_acCat[i].id === id) return _acCat[i]; return null; }

// Ejecuta una escritura del catálogo y repinta con el catálogo que devuelve el servidor
function _acEjecutar(fn, args, textoCarga, enfocar){
  showLoading(textoCarga || 'Guardando…');
  var run = google.script.run.withSuccessHandler(function(r){
    hideLoading();
    if (!r || !r.success) return showToast((r && r.message) || 'No se pudo guardar.', 'error');
    if (Array.isArray(r.areas)) _acCat = r.areas;
    closeModal();
    showToast(r.message || 'Listo', 'success');
    _acPintar(typeof enfocar === 'function' ? enfocar(r) : enfocar);
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: ' + (e && e.message || e), 'error'); });
  run[fn].apply(run, args.concat([currentUser.usuario]));
}

function acAgregarArea(ev){
  if (ev) ev.preventDefault();
  var inp = document.getElementById('acNuevaArea'), nombre = inp ? inp.value.replace(/\s+/g, ' ').trim() : '';
  if (!nombre) { if (inp) inp.focus(); return showToast('Escriba el nombre del área.', 'warning'); }
  if (_acBuscarArea(_acCat, nombre)) { inp.focus(); return showToast('El área «' + nombre + '» ya existe.', 'warning'); }
  // Tras crearla, el cursor queda en «Nuevo puesto» de esa área
  _acEjecutar('guardarAreaEmpresa', [{nombre: nombre}], 'Registrando área…', function(r){ return '#acNuevoCargo_' + r.id; });
}

function acAgregarCargo(ev, areaId){
  if (ev) ev.preventDefault();
  var a = _acArea(areaId), inp = document.getElementById('acNuevoCargo_' + areaId);
  var nombre = inp ? inp.value.replace(/\s+/g, ' ').trim() : '';
  if (!a) return;
  if (!nombre) { if (inp) inp.focus(); return showToast('Escriba el nombre del puesto.', 'warning'); }
  if (a.cargos.some(function(c){ return _acNormTxt(c.nombre) === _acNormTxt(nombre); })) { inp.focus(); return showToast('El puesto «' + nombre + '» ya existe en ' + a.nombre + '.', 'warning'); }
  // El cursor vuelve al mismo campo para seguir agregando puestos
  _acEjecutar('guardarCargoEmpresa', [{areaId: areaId, nombre: nombre}], 'Agregando puesto…', '#acNuevoCargo_' + areaId);
}

function acEditarArea(id){
  var a = _acArea(id); if (!a) return;
  var pos = _acCat.indexOf(a) + 1;
  showModal('✏️ Editar área',
    '<form id="acEdForm" autocomplete="off">' +
      '<div class="form-group"><label for="acEdNombre">Nombre del área <span class="required">*</span></label><input type="text" class="form-input" id="acEdNombre" maxlength="120" value="' + escapeHtml(a.nombre) + '"></div>' +
      '<div class="form-group"><label for="acEdDesc">Descripción <span style="font-weight:500;color:var(--text-light)">(opcional)</span></label><input type="text" class="form-input" id="acEdDesc" maxlength="300" value="' + escapeHtml(a.descripcion || '') + '"></div>' +
      '<div class="form-group"><label for="acEdOrden">Posición en la lista</label><input type="number" class="form-input" id="acEdOrden" min="1" step="1" value="' + (a.orden !== 9999 ? a.orden : pos) + '" style="max-width:140px"></div>' +
      '<div class="field-hint"><i class="fa-solid fa-circle-info"></i> Si cambia el nombre, también se actualiza en los correos corporativos registrados con esta área.</div>' +
      '<div style="display:flex;gap:10px;margin-top:16px;"><button type="submit" class="btn btn-primary"><i class="fa-solid fa-floppy-disk"></i> Guardar</button><button type="button" class="btn btn-outline" onclick="closeModal()">Cancelar</button></div>' +
    '</form>');
  var f = document.getElementById('acEdForm');
  f.addEventListener('submit', function(ev){
    ev.preventDefault();
    var nombre = document.getElementById('acEdNombre').value.replace(/\s+/g, ' ').trim();
    if (!nombre) return showToast('Escriba el nombre del área.', 'warning');
    var otra = _acBuscarArea(_acCat, nombre);
    if (otra && otra.id !== id) return showToast('Ya existe el área «' + otra.nombre + '».', 'warning');
    _acEjecutar('guardarAreaEmpresa', [{id: id, nombre: nombre, descripcion: document.getElementById('acEdDesc').value.trim(), orden: document.getElementById('acEdOrden').value}], 'Guardando área…');
  });
  setTimeout(function(){ var i = document.getElementById('acEdNombre'); if (i) { i.focus(); i.select(); } }, 200);
}

function acEditarCargo(areaId, cargoId){
  var a = _acArea(areaId); if (!a) return;
  var c = a.cargos.filter(function(x){ return x.id === cargoId; })[0]; if (!c) return;
  showModal('✏️ Renombrar puesto',
    '<form id="acEdForm" autocomplete="off">' +
      '<p style="font-size:0.85em;color:var(--text-light);margin-bottom:10px;">Área: <strong>' + escapeHtml(a.nombre) + '</strong></p>' +
      '<div class="form-group"><label for="acEdNombre">Nombre del puesto <span class="required">*</span></label><input type="text" class="form-input" id="acEdNombre" maxlength="120" value="' + escapeHtml(c.nombre) + '"></div>' +
      '<div class="field-hint"><i class="fa-solid fa-circle-info"></i> También se actualiza en los correos corporativos de esta área que tengan este puesto.</div>' +
      '<div style="display:flex;gap:10px;margin-top:16px;"><button type="submit" class="btn btn-primary"><i class="fa-solid fa-floppy-disk"></i> Guardar</button><button type="button" class="btn btn-outline" onclick="closeModal()">Cancelar</button></div>' +
    '</form>');
  document.getElementById('acEdForm').addEventListener('submit', function(ev){
    ev.preventDefault();
    var nombre = document.getElementById('acEdNombre').value.replace(/\s+/g, ' ').trim();
    if (!nombre) return showToast('Escriba el nombre del puesto.', 'warning');
    if (a.cargos.some(function(x){ return x.id !== cargoId && _acNormTxt(x.nombre) === _acNormTxt(nombre); })) return showToast('El puesto «' + nombre + '» ya existe en ' + a.nombre + '.', 'warning');
    _acEjecutar('guardarCargoEmpresa', [{id: cargoId, areaId: areaId, nombre: nombre}], 'Guardando puesto…');
  });
  setTimeout(function(){ var i = document.getElementById('acEdNombre'); if (i) { i.focus(); i.select(); } }, 200);
}

async function acEliminarArea(id){
  var a = _acArea(id); if (!a) return;
  var n = a.cargos.length;
  var ok = await confirmSystem('Se eliminará el área «' + a.nombre + '»' + (n ? ' y sus ' + n + (n === 1 ? ' puesto' : ' puestos') : '') + '. Dejará de aparecer en el formulario de Alta de Correo.\n\nLos correos corporativos y solicitudes ya registrados conservan su área y puesto.',
    {titulo: 'Eliminar área', textoConfirmar: 'Eliminar', peligro: true});
  if (ok) _acEjecutar('eliminarAreaEmpresa', [id], 'Eliminando área…');
}

async function acEliminarCargo(areaId, cargoId){
  var a = _acArea(areaId); if (!a) return;
  var c = a.cargos.filter(function(x){ return x.id === cargoId; })[0]; if (!c) return;
  var ok = await confirmSystem('Se eliminará el puesto «' + c.nombre + '» del área ' + a.nombre + '.\n\nLos registros que ya lo tienen lo conservan.',
    {titulo: 'Eliminar puesto', textoConfirmar: 'Eliminar', peligro: true});
  if (ok) _acEjecutar('eliminarCargoEmpresa', [cargoId], 'Eliminando puesto…', '#acNuevoCargo_' + areaId);
}

async function acImportar(){
  var ok = await confirmSystem('Se agregarán al catálogo las áreas y los puestos que ya figuran en los correos corporativos y en las solicitudes de Alta de Correo.\n\nSolo se agregan los que faltan: no se modifica ni se elimina nada.',
    {titulo: 'Importar de los registros existentes', textoConfirmar: 'Importar'});
  if (ok) _acEjecutar('importarAreasCargosExistentes', [], 'Importando áreas y puestos…');
}

// Toggle combo-box: muestra input de texto cuando elige "+ Registrar nuevo"
function toggleComboNuevo(baseId) {
  var select = document.getElementById(baseId + 'Select');
  var input = document.getElementById(baseId + 'Nuevo');
  if (select && input) {
    if (select.value === '__NUEVO__') {
      input.classList.remove('hidden');
      input.focus();
    } else {
      input.classList.add('hidden');
      input.value = '';
    }
  }
}

// Obtiene el valor de un combo-box (select o input nuevo)
function getComboValue(baseId) {
  var select = document.getElementById(baseId + 'Select');
  var input = document.getElementById(baseId + 'Nuevo');
  if (select && select.value === '__NUEVO__' && input) {
    return input.value.trim();
  }
  if (select && select.value && select.value !== '__NUEVO__') {
    return select.value;
  }
  // Fallback si solo existe el input (caso de error al cargar opciones)
  if (!select && input) return input.value.trim();
  return '';
}

function submitAltaCorreo() {
  const nombre = document.getElementById('altaNombre').value.trim();
  const apellido = document.getElementById('altaApellido').value.trim();
  if (!nombre || !apellido) return showToast('Nombre y Apellido son obligatorios','warning');
  var ap = _acValores('altaAP');
  if (ap.error) return showToast(ap.error, 'warning');
  
  showLoading('Registrando solicitud...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading();
    showToast(r.message, r.success?'success':'error');
    if (r.success) { updateBadges(); renderAltaCorreo(document.getElementById('credContent')); }
  }).withFailureHandler(function(e) {
    hideLoading(); showToast('Error: '+e.message,'error');
  }).registrarSolicitudAltaCorreo({
    nombre: nombre,
    apellido: apellido,
    tipoDocumento: document.getElementById('altaTipoDocumento').value,
    documento: document.getElementById('altaDocumento').value.trim(),
    puesto: ap.puesto,
    correoSolicitado: document.getElementById('altaCorreo').value.trim(),
    telefono: document.getElementById('altaTelefono').value.trim(),
    tipoContrato: getComboValue('altaTipoContrato'),
    area: ap.area,
    sede: getComboValue('altaSede'),
    asistencia: document.getElementById('altaAsistencia').value,
    observacion: document.getElementById('altaObservacion').value.trim(),
    motivo: document.getElementById('altaMotivo').value.trim()
  }, currentUser.usuario);
}

function renderAccesoPlataforma(container) {
  container.innerHTML = '<div class="empty-state"><div class="loader loader-dark"></div></div>';
  Promise.all([
    new Promise(function(r) { google.script.run.withSuccessHandler(r).withFailureHandler(function(){r([])}).obtenerCorreosCorporativosActivos(); }),
    new Promise(function(r) { google.script.run.withSuccessHandler(r).withFailureHandler(function(){r([])}).obtenerPlataformas(); }),
    new Promise(function(r) { google.script.run.withSuccessHandler(r).withFailureHandler(function(){r([])}).obtenerSeccionesPlataformas(); })
  ]).then(function(results) {
    var correos = results[0] || [];
    var plataformas = results[1] || [];
    var secciones = results[2] || [];
    window._accPlataformasDisponibles = plataformas;
    window._accCorreosDisponibles = correos;
    window._accSecciones = secciones;
    window._accCorreosSel = [];

    container.innerHTML = '<div class="card"><div class="card-header"><h3>🔓 Acceso a Plataformas</h3></div><div class="card-body">' +
      '<div class="form-group"><label>Correos Corporativos <span class="required">*</span> <small style="font-weight:normal;color:var(--text-light);">(agregue uno o varios)</small></label>' +
      '<div class="filter-bar" style="gap:8px;">' +
        '<input type="text" class="form-input" id="accFiltroNombre" placeholder="Buscar por nombre..." oninput="filtrarCorreosAcceso()" style="flex:1;min-width:150px;">' +
        '<input type="text" class="form-input" id="accFiltroCorreo" placeholder="Buscar por correo..." oninput="filtrarCorreosAcceso()" style="flex:1;min-width:150px;">' +
      '</div>' +
      '<div style="display:flex;gap:8px;margin-top:6px;">' +
        '<select class="form-input" id="accCorreo" style="flex:1;"></select>' +
        '<button class="btn btn-sm btn-primary" onclick="agregarCorreoAcceso()">➕ Agregar</button>' +
      '</div>' +
      '<div id="accCorreosLista" style="margin-top:10px;"></div>' +
      '</div>' +
      '<div class="form-group"><label>Plataformas <span class="required">*</span> <small style="font-weight:normal;color:var(--text-light);">(se solicitan para todos los correos; a cada uno se le registran solo las que le falten)</small></label>' +
      '<div id="accPlataformaList" class="checkbox-group" style="min-height:36px;"></div></div>' +
      '<div id="accCamposAdicionales"></div>' +
      '<div class="form-group"><label>Motivo de la Solicitud</label><textarea class="form-input" id="accMotivo" rows="2" placeholder="Describa el motivo de la solicitud..."></textarea></div>' +
      '<button class="btn btn-primary" onclick="submitAccesoPlataforma()">📤 Enviar Solicitud</button></div></div>';

    filtrarCorreosAcceso();
    document.getElementById('accPlataformaList').innerHTML = renderPlataformasAgrupadas(plataformas);
    construirCamposBlocksAcceso(plataformas);
    pintarCorreosAccesoLista();
  });
}

function filtrarCorreosAcceso() {
  var correos = window._accCorreosDisponibles || [];
  var fN = (document.getElementById('accFiltroNombre').value || '').toLowerCase().trim();
  var fC = (document.getElementById('accFiltroCorreo').value || '').toLowerCase().trim();
  var yaSel = (window._accCorreosSel || []).map(function(c){ return c.correo; });
  var select = document.getElementById('accCorreo');
  var filtrados = correos.filter(function(c) {
    if (yaSel.indexOf(c.correo) !== -1) return false;
    var nombre = ((c.nombre || '') + ' ' + (c.apellido || '')).toLowerCase();
    if (fN && nombre.indexOf(fN) === -1) return false;
    if (fC && (c.correo || '').toLowerCase().indexOf(fC) === -1) return false;
    return true;
  });
  var opts = '<option value="">Seleccionar correo...</option>';
  filtrados.forEach(function(c) {
    opts += '<option value="'+escapeHtml(c.correo)+'">'+escapeHtml(c.correo)+' ('+escapeHtml(c.nombre)+' '+escapeHtml(c.apellido)+')</option>';
  });
  select.innerHTML = opts;
}

function agregarCorreoAcceso() {
  var correo = document.getElementById('accCorreo').value;
  if (!correo) return showToast('Seleccione un correo', 'warning');
  if ((window._accCorreosSel || []).some(function(c){ return c.correo === correo; })) return showToast('Ese correo ya está en la lista', 'warning');
  var info = (window._accCorreosDisponibles || []).find(function(c){ return c.correo === correo; }) || {};
  showLoading('Consultando plataformas del correo...');
  google.script.run.withSuccessHandler(function(activas) {
    hideLoading();
    window._accCorreosSel.push({ correo: correo, nombre: info.nombre || '', apellido: info.apellido || '', activas: activas || [] });
    filtrarCorreosAcceso();
    pintarCorreosAccesoLista();
  }).withFailureHandler(function() {
    hideLoading();
    window._accCorreosSel.push({ correo: correo, nombre: info.nombre || '', apellido: info.apellido || '', activas: [] });
    filtrarCorreosAcceso();
    pintarCorreosAccesoLista();
  }).obtenerPlataformasActivasPorCorreo(correo);
}

function quitarCorreoAcceso(correo) {
  window._accCorreosSel = (window._accCorreosSel || []).filter(function(c){ return c.correo !== correo; });
  filtrarCorreosAcceso();
  pintarCorreosAccesoLista();
}

function pintarCorreosAccesoLista() {
  var cont = document.getElementById('accCorreosLista');
  if (!cont) return;
  var lista = window._accCorreosSel || [];
  if (!lista.length) {
    cont.innerHTML = '<p style="font-size:0.8em;color:var(--text-light);">Aún no ha agregado correos. Seleccione uno y presione ➕ Agregar.</p>';
    return;
  }
  var html = '';
  lista.forEach(function(c) {
    var badges = (c.activas && c.activas.length)
      ? c.activas.map(function(p){ return '<span class="badge badge-info" style="margin:2px 3px 0 0;">'+escapeHtml(p)+'</span>'; }).join('')
      : '<span style="font-size:0.78em;color:var(--text-light);">Sin plataformas activas</span>';
    html += '<div class="sol-card" style="flex-direction:column;align-items:stretch;gap:6px;margin-bottom:8px;">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">' +
        '<div><strong style="font-size:0.9em;">'+escapeHtml(c.correo)+'</strong>'+((c.nombre||c.apellido)?' <span style="font-size:0.8em;color:var(--text-light);">('+escapeHtml(((c.nombre||'')+' '+(c.apellido||'')).trim())+')</span>':'')+'</div>' +
        '<button class="btn btn-sm btn-danger" data-correo="'+escapeHtml(c.correo)+'" onclick="quitarCorreoAcceso(this.getAttribute(\'data-correo\'))">🗑️</button>' +
      '</div>' +
      '<div style="font-size:0.76em;color:var(--text-light);">Plataformas que ya tiene: '+badges+'</div>' +
    '</div>';
  });
  cont.innerHTML = html;
}

// Renderiza checkboxes de plataformas agrupados por sección
function renderPlataformasAgrupadas(plataformas) {
  var secciones = window._accSecciones || [];
  var html = '';
  
  // Crear mapa seccionId -> plataformas
  var porSeccion = {};
  var sinSeccion = [];
  plataformas.forEach(function(p) {
    if (p.seccionId && p.seccionId !== '') {
      if (!porSeccion[p.seccionId]) porSeccion[p.seccionId] = [];
      porSeccion[p.seccionId].push(p);
    } else {
      sinSeccion.push(p);
    }
  });
  
  // Restringir a las secciones permitidas del usuario (admin o sin restricción = todas)
  var restringeSecc = currentUser && currentUser.rol !== 'Administrador' &&
    Array.isArray(currentUser.seccionesPlataformasVer) && currentUser.seccionesPlataformasVer.length > 0;
  var seccPermitidas = restringeSecc ? currentUser.seccionesPlataformasVer.map(String) : null;

  // Renderizar por sección (en orden)
  secciones.forEach(function(sec) {
    if (seccPermitidas && seccPermitidas.indexOf(String(sec.id)) === -1) return;
    var items = porSeccion[sec.id];
    if (items && items.length > 0) {
      html += '<div class="plat-seccion" style="margin-bottom:14px;">' +
        '<div style="font-weight:600;font-size:0.82em;color:var(--primary);text-transform:uppercase;letter-spacing:0.5px;margin-bottom:6px;padding-bottom:4px;border-bottom:2px solid var(--primary);">' + escapeHtml(sec.nombre) + '</div>' +
        '<div class="checkbox-group" style="display:flex;flex-wrap:wrap;gap:8px;">';
      items.forEach(function(p) {
        html += '<label class="checkbox-item"><input type="checkbox" value="'+escapeHtml(p.nombre)+'" class="accPlatCheck" onchange="onTogglePlatAcceso()"><span>'+escapeHtml(p.nombre)+'</span></label>';
      });
      html += '</div></div>';
    }
  });
  
  // Plataformas sin sección (se ocultan si el usuario está restringido a secciones específicas)
  if (sinSeccion.length > 0 && !restringeSecc) {
    html += '<div class="plat-seccion" style="margin-bottom:14px;">' +
      '<div style="font-weight:600;font-size:0.82em;color:var(--text-light);text-transform:uppercase;letter-spacing:0.5px;margin-bottom:6px;padding-bottom:4px;border-bottom:2px solid var(--border);">Otras</div>' +
      '<div class="checkbox-group" style="display:flex;flex-wrap:wrap;gap:8px;">';
    sinSeccion.forEach(function(p) {
      html += '<label class="checkbox-item"><input type="checkbox" value="'+escapeHtml(p.nombre)+'" class="accPlatCheck" onchange="onTogglePlatAcceso()"><span>'+escapeHtml(p.nombre)+'</span></label>';
    });
    html += '</div></div>';
  }
  
  return html || '<span style="color:var(--text-light);font-size:0.85em;">No hay plataformas disponibles.</span>';
}

// Construye, ocultos, los bloques de campos adicionales de cada plataforma con campos
function construirCamposBlocksAcceso(plataformas) {
  var cont = document.getElementById('accCamposAdicionales');
  if (!cont) return;
  var html = '';
  (plataformas || []).forEach(function(p){
    if (!p.camposAdicionales || !p.camposAdicionales.length) return;
    html += '<div class="acc-campos-block" data-plat="'+escapeHtml(p.nombre)+'" style="display:none;background:var(--primary-softer);border:1px solid var(--primary-soft-border);border-radius:var(--radius-sm);padding:12px 14px;margin-top:10px;">' +
      '<div style="font-weight:600;font-size:0.82em;color:var(--primary);margin-bottom:8px;">📝 Datos requeridos para '+escapeHtml(p.nombre)+'</div>';
    p.camposAdicionales.forEach(function(campo){
      html += '<div class="form-group" style="margin-bottom:10px;"><label>'+escapeHtml(campo)+' <span class="required">*</span></label>' +
        '<input type="text" class="form-input acc-campo-input" data-plat="'+escapeHtml(p.nombre)+'" data-campo="'+escapeHtml(campo)+'" placeholder="'+escapeHtml(campo)+'"></div>';
    });
    html += '</div>';
  });
  cont.innerHTML = html;
}

// Muestra u oculta los bloques de campos según las plataformas marcadas
function onTogglePlatAcceso() {
  var marcadas = {};
  document.querySelectorAll('.accPlatCheck:checked').forEach(function(cb){ marcadas[cb.value] = true; });
  document.querySelectorAll('#accCamposAdicionales .acc-campos-block').forEach(function(b){
    b.style.display = marcadas[b.getAttribute('data-plat')] ? '' : 'none';
  });
}

function submitAccesoPlataforma() {
  var correos = (window._accCorreosSel || []).map(function(c){ return c.correo; });
  if (correos.length === 0) return showToast('Agregue al menos un correo corporativo','warning');
  var seleccionadas = [];
  document.querySelectorAll('.accPlatCheck:checked').forEach(function(cb) { seleccionadas.push(cb.value); });
  if (seleccionadas.length === 0) return showToast('Seleccione al menos una plataforma','warning');

  // Recoger y validar los campos adicionales (una vez por plataforma)
  var datosPlataformas = {};
  var faltante = null;
  seleccionadas.forEach(function(nombre){
    var inputs = document.querySelectorAll('.acc-campo-input[data-plat="'+nombre.replace(/"/g,'\\"')+'"]');
    if (!inputs.length) return;
    datosPlataformas[nombre] = {};
    inputs.forEach(function(inp){
      var val = inp.value.trim();
      if (!val && !faltante) faltante = { plat: nombre, campo: inp.getAttribute('data-campo') };
      datosPlataformas[nombre][inp.getAttribute('data-campo')] = val;
    });
  });
  if (faltante) return showToast('Complete el campo "'+faltante.campo+'" de '+faltante.plat, 'warning');

  showLoading('Registrando solicitud...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading(); showToast(r.message, r.success?'success':'error');
    if (r.success) {
      updateBadges();
      window._accCorreosSel = [];
      document.querySelectorAll('.accPlatCheck:checked').forEach(function(cb){ cb.checked = false; });
      onTogglePlatAcceso();
      document.querySelectorAll('.acc-campo-input').forEach(function(i){ i.value = ''; });
      var mv = document.getElementById('accMotivo'); if (mv) mv.value = '';
      filtrarCorreosAcceso();
      pintarCorreosAccesoLista();
    }
  }).withFailureHandler(function(e) {
    hideLoading(); showToast('Error: '+e.message,'error');
  }).registrarSolicitudAccesoPlataforma({correos: correos, plataforma: seleccionadas.join(', '), motivo: document.getElementById('accMotivo').value.trim(), datosPlataformas: datosPlataformas}, currentUser.usuario);
}

function renderBajaPlataforma(container) {
  container.innerHTML = '<div class="empty-state"><div class="loader loader-dark"></div></div>';
  Promise.all([
    new Promise(function(r) { google.script.run.withSuccessHandler(r).withFailureHandler(function(){r([])}).obtenerCorreosCorporativosActivos(); }),
    new Promise(function(r) { google.script.run.withSuccessHandler(r).withFailureHandler(function(){r([])}).obtenerPlataformas(); })
  ]).then(function(res) {
    window._bajaCorreosDisponibles = res[0] || [];
    window._bajaPlataformas = res[1] || [];
    window._bajaCorreosSel = [];

    container.innerHTML = '<div class="card"><div class="card-header"><h3>🔒 Baja de Plataformas</h3></div><div class="card-body">' +
      '<div class="form-group"><label>Correos Corporativos <span class="required">*</span> <small style="font-weight:normal;color:var(--text-light);">(agregue uno o varios)</small></label>' +
      '<div class="filter-bar" style="gap:8px;">' +
        '<input type="text" class="form-input" id="bajaFiltroNombre" placeholder="Buscar por nombre..." oninput="filtrarCorreosBaja()" style="flex:1;min-width:150px;">' +
        '<input type="text" class="form-input" id="bajaFiltroCorreo" placeholder="Buscar por correo..." oninput="filtrarCorreosBaja()" style="flex:1;min-width:150px;">' +
      '</div>' +
      '<div style="display:flex;gap:8px;margin-top:6px;">' +
        '<select class="form-input" id="bajaPlatCorreo" style="flex:1;"></select>' +
        '<button class="btn btn-sm btn-primary" onclick="agregarCorreoBaja()">➕ Agregar</button>' +
      '</div>' +
      '<div id="bajaCorreosLista" style="margin-top:10px;"></div>' +
      '</div>' +
      '<div class="form-group"><label>Plataformas a dar de baja <span class="required">*</span> <small style="font-weight:normal;color:var(--text-light);">(a cada correo se le da de baja solo las que tenga)</small></label>' +
      '<div id="bajaPlatPlataformaList" class="checkbox-group" style="min-height:36px;"></div>' +
      '<p id="bajaPlatInfo" style="font-size:0.78em;color:var(--text-light);margin-top:4px;"></p></div>' +
      '<div class="form-group"><label>Motivo de la Solicitud</label><textarea class="form-input" id="bajaPlatMotivo" rows="2" placeholder="Describa el motivo de la solicitud..."></textarea></div>' +
      '<button class="btn btn-primary" onclick="submitBajaPlataforma()">📤 Enviar Solicitud</button></div></div>';

    filtrarCorreosBaja();
    pintarCorreosBajaLista();
    rebuildBajaPlataformas();
  });
}

function filtrarCorreosBaja() {
  var correos = window._bajaCorreosDisponibles || [];
  var fN = (document.getElementById('bajaFiltroNombre').value || '').toLowerCase().trim();
  var fC = (document.getElementById('bajaFiltroCorreo').value || '').toLowerCase().trim();
  var yaSel = (window._bajaCorreosSel || []).map(function(c){ return c.correo; });
  var select = document.getElementById('bajaPlatCorreo');
  var filtrados = correos.filter(function(c) {
    if (yaSel.indexOf(c.correo) !== -1) return false;
    var nombre = ((c.nombre || '') + ' ' + (c.apellido || '')).toLowerCase();
    if (fN && nombre.indexOf(fN) === -1) return false;
    if (fC && (c.correo || '').toLowerCase().indexOf(fC) === -1) return false;
    return true;
  });
  var opts = '<option value="">Seleccionar correo...</option>';
  filtrados.forEach(function(c) {
    opts += '<option value="'+escapeHtml(c.correo)+'">'+escapeHtml(c.correo)+' ('+escapeHtml(c.nombre)+' '+escapeHtml(c.apellido)+')</option>';
  });
  select.innerHTML = opts;
}

// Filtra una lista de nombres de plataforma por las secciones permitidas del usuario
function _bajaFiltrarPorSeccion(nombres) {
  var restringe = currentUser && currentUser.rol !== 'Administrador' &&
    Array.isArray(currentUser.seccionesPlataformasVer) && currentUser.seccionesPlataformasVer.length > 0;
  if (!restringe) return nombres;
  var permit = currentUser.seccionesPlataformasVer.map(String);
  var mapaSecc = {};
  (window._bajaPlataformas || []).forEach(function(p){ mapaSecc[p.nombre] = String(p.seccionId || ''); });
  return nombres.filter(function(nombre){ var sid = mapaSecc[nombre]; return sid && permit.indexOf(sid) !== -1; });
}

function agregarCorreoBaja() {
  var correo = document.getElementById('bajaPlatCorreo').value;
  if (!correo) return showToast('Seleccione un correo', 'warning');
  if ((window._bajaCorreosSel || []).some(function(c){ return c.correo === correo; })) return showToast('Ese correo ya está en la lista', 'warning');
  var info = (window._bajaCorreosDisponibles || []).find(function(c){ return c.correo === correo; }) || {};
  showLoading('Consultando plataformas del correo...');
  google.script.run.withSuccessHandler(function(activas) {
    hideLoading();
    var lista = _bajaFiltrarPorSeccion(activas || []);
    window._bajaCorreosSel.push({ correo: correo, nombre: info.nombre || '', apellido: info.apellido || '', activas: lista });
    filtrarCorreosBaja();
    pintarCorreosBajaLista();
    rebuildBajaPlataformas();
  }).withFailureHandler(function() {
    hideLoading();
    window._bajaCorreosSel.push({ correo: correo, nombre: info.nombre || '', apellido: info.apellido || '', activas: [] });
    filtrarCorreosBaja();
    pintarCorreosBajaLista();
    rebuildBajaPlataformas();
  }).obtenerPlataformasActivasPorCorreo(correo);
}

function quitarCorreoBaja(correo) {
  window._bajaCorreosSel = (window._bajaCorreosSel || []).filter(function(c){ return c.correo !== correo; });
  filtrarCorreosBaja();
  pintarCorreosBajaLista();
  rebuildBajaPlataformas();
}

function pintarCorreosBajaLista() {
  var cont = document.getElementById('bajaCorreosLista');
  if (!cont) return;
  var lista = window._bajaCorreosSel || [];
  if (!lista.length) {
    cont.innerHTML = '<p style="font-size:0.8em;color:var(--text-light);">Aún no ha agregado correos. Seleccione uno y presione ➕ Agregar.</p>';
    return;
  }
  var html = '';
  lista.forEach(function(c) {
    var badges = (c.activas && c.activas.length)
      ? c.activas.map(function(p){ return '<span class="badge badge-info" style="margin:2px 3px 0 0;">'+escapeHtml(p)+'</span>'; }).join('')
      : '<span style="font-size:0.78em;color:var(--text-light);">Sin plataformas activas</span>';
    html += '<div class="sol-card" style="flex-direction:column;align-items:stretch;gap:6px;margin-bottom:8px;">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">' +
        '<div><strong style="font-size:0.9em;">'+escapeHtml(c.correo)+'</strong>'+((c.nombre||c.apellido)?' <span style="font-size:0.8em;color:var(--text-light);">('+escapeHtml(((c.nombre||'')+' '+(c.apellido||'')).trim())+')</span>':'')+'</div>' +
        '<button class="btn btn-sm btn-danger" data-correo="'+escapeHtml(c.correo)+'" onclick="quitarCorreoBaja(this.getAttribute(\'data-correo\'))">🗑️</button>' +
      '</div>' +
      '<div style="font-size:0.76em;color:var(--text-light);">Plataformas que tiene: '+badges+'</div>' +
    '</div>';
  });
  cont.innerHTML = html;
}

// Reconstruye los checkboxes de plataformas como la UNIÓN de las activas de todos los correos
function rebuildBajaPlataformas() {
  var cont = document.getElementById('bajaPlatPlataformaList');
  var info = document.getElementById('bajaPlatInfo');
  if (!cont) return;
  var prevMarcadas = {};
  document.querySelectorAll('.bajaPlatCheck:checked').forEach(function(cb){ prevMarcadas[cb.value] = true; });
  var union = [];
  (window._bajaCorreosSel || []).forEach(function(c){
    (c.activas || []).forEach(function(p){ if (union.indexOf(p) === -1) union.push(p); });
  });
  if (!union.length) {
    cont.innerHTML = '<span style="color:var(--text-light);font-size:0.85em;">Agregue correos para ver sus plataformas activas.</span>';
    if (info) info.textContent = '';
    return;
  }
  union.sort();
  var html = '';
  union.forEach(function(nombre) {
    html += '<label class="checkbox-item"><input type="checkbox" value="'+escapeHtml(nombre)+'" class="bajaPlatCheck" '+(prevMarcadas[nombre]?'checked':'')+'><span>'+escapeHtml(nombre)+'</span></label>';
  });
  cont.innerHTML = html;
  if (info) info.innerHTML = '<span style="color:var(--success);">✓ ' + union.length + ' plataforma' + (union.length !== 1 ? 's' : '') + ' entre los correos agregados.</span>';
}

function submitBajaPlataforma() {
  var correos = (window._bajaCorreosSel || []).map(function(c){ return c.correo; });
  if (correos.length === 0) return showToast('Agregue al menos un correo corporativo','warning');
  var seleccionadas = [];
  document.querySelectorAll('.bajaPlatCheck:checked').forEach(function(cb) { seleccionadas.push(cb.value); });
  if (seleccionadas.length === 0) return showToast('Seleccione al menos una plataforma','warning');
  showLoading('Registrando solicitud...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading(); showToast(r.message, r.success?'success':'error');
    if (r.success) {
      updateBadges();
      window._bajaCorreosSel = [];
      var mv = document.getElementById('bajaPlatMotivo'); if (mv) mv.value = '';
      filtrarCorreosBaja();
      pintarCorreosBajaLista();
      rebuildBajaPlataformas();
    }
  }).withFailureHandler(function(e) {
    hideLoading(); showToast('Error: '+e.message,'error');
  }).registrarSolicitudBajaPlataforma({correos: correos, plataforma: seleccionadas.join(', '), motivo: document.getElementById('bajaPlatMotivo').value.trim()}, currentUser.usuario);
}

function renderBajaCorreo(container) {
  container.innerHTML = '<div class="empty-state"><div class="loader loader-dark"></div></div>';
  google.script.run.withSuccessHandler(function(correos) {
    correos = correos || [];
    window._bajaCorreoCorreosDisponibles = correos;
    
    container.innerHTML = '<div class="card"><div class="card-header"><h3>📧 Baja de Correo Corporativo</h3></div><div class="card-body">' +
      '<div class="alert alert-warning">⚠️ Al solicitar la baja de un correo, se darán de baja también todos los accesos asociados.</div>' +
      '<div class="filter-bar" style="margin-bottom:14px;gap:10px;">' +
      '<div class="form-group" style="flex:1;min-width:160px;margin-bottom:0;"><label style="font-size:0.75em;margin-bottom:3px;">🔍 Buscar por Nombre</label>' +
      '<input type="text" class="form-input" id="bajaCorreoFiltroNombre" placeholder="Filtrar por nombre..." oninput="filtrarCorreosBajaCorreo()"></div>' +
      '<div class="form-group" style="flex:1;min-width:160px;margin-bottom:0;"><label style="font-size:0.75em;margin-bottom:3px;">🔍 Buscar por Correo</label>' +
      '<input type="text" class="form-input" id="bajaCorreoFiltroCorreo" placeholder="Filtrar por correo..." oninput="filtrarCorreosBajaCorreo()"></div></div>' +
      '<div class="form-group"><label>Correo Corporativo <span class="required">*</span></label>' +
      '<select class="form-input" id="bajaCorreoSelect"></select>' +
      '<p id="bajaCorreoCorreoInfo" style="font-size:0.78em;color:var(--text-light);margin-top:4px;"></p></div>' +
      '<div class="form-group"><label>Motivo de la Solicitud</label><textarea class="form-input" id="bajaCorreoMotivo" rows="2" placeholder="Describa el motivo de la solicitud..."></textarea></div>' +
      '<button class="btn btn-danger" onclick="submitBajaCorreo()">📤 Solicitar Baja</button></div></div>';
    
    filtrarCorreosBajaCorreo();
  }).withFailureHandler(function() {
    container.innerHTML = '<div class="alert alert-error">Error al cargar correos</div>';
  }).obtenerCorreosCorporativosActivos();
}

function filtrarCorreosBajaCorreo() {
  var correos = window._bajaCorreoCorreosDisponibles || [];
  var filtroNombre = (document.getElementById('bajaCorreoFiltroNombre').value || '').toLowerCase().trim();
  var filtroCorreo = (document.getElementById('bajaCorreoFiltroCorreo').value || '').toLowerCase().trim();
  var select = document.getElementById('bajaCorreoSelect');
  var info = document.getElementById('bajaCorreoCorreoInfo');
  
  var filtrados = correos.filter(function(c) {
    var nombre = ((c.nombre || '') + ' ' + (c.apellido || '')).toLowerCase();
    var correo = (c.correo || '').toLowerCase();
    if (filtroNombre && nombre.indexOf(filtroNombre) === -1) return false;
    if (filtroCorreo && correo.indexOf(filtroCorreo) === -1) return false;
    return true;
  });
  
  var opts = '<option value="">Seleccionar correo...</option>';
  filtrados.forEach(function(c) {
    opts += '<option value="'+escapeHtml(c.correo)+'">'+escapeHtml(c.correo)+' ('+escapeHtml(c.nombre)+' '+escapeHtml(c.apellido)+')</option>';
  });
  select.innerHTML = opts;
  info.textContent = filtrados.length + ' de ' + correos.length + ' correos';
}

async function submitBajaCorreo() {
  const correo = document.getElementById('bajaCorreoSelect').value;
  if (!correo) return showToast('Seleccione un correo','warning');
  if (!(await confirmSystem('¿Está seguro? Se dará de baja el correo y todos sus accesos.'))) return;
  showLoading('Registrando solicitud...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading(); showToast(r.message, r.success?'success':'error');
    if (r.success) updateBadges();
  }).withFailureHandler(function(e) {
    hideLoading(); showToast('Error: '+e.message,'error');
  }).registrarSolicitudBajaCorreo({correoSeleccionado: correo, motivo: document.getElementById('bajaCorreoMotivo').value.trim()}, currentUser.usuario);
}

// ===== EQUIPOS (Solicitud) =====
function renderEquipos(page) {
  // La sección "Equipos y Materiales" ahora solo contiene la Solicitud;
  // el inventario se gestiona en la sección "Inventario".
  renderSolicitudEquipo(page);
}

// ===== DESPACHOS (registro con fotos de documentos, fotos y videos) =====
var DESP_MAX_VIDEO_MB = 45; // límite por video para evitar fallos de carga

// Al entrar al módulo se muestra primero el Historial. «Registrar Despacho» abre una ventana emergente
// (no cambia la pestaña activa); «Scanear QR» también es emergente.
function renderDespachos(page){
  let subNav = '<div class="sub-nav">';
  subNav += '<button class="sub-nav-btn" onclick="showDespTab(\'historial\',this)">📋 Historial</button>';
  subNav += '<button class="sub-nav-btn desp-reg-btn" onclick="despAbrirRegistro()"><i class="fa-solid fa-plus"></i> Registrar Despacho</button>';
  subNav += '<button class="sub-nav-btn" onclick="showDespTab(\'masivo\',this)"><i class="fa-solid fa-file-excel"></i> Registro Masivo</button>';
  subNav += '<button class="sub-nav-btn desp-scan-btn" onclick="despAbrirEscaner()"><i class="fa-solid fa-qrcode"></i> Scanear QR</button>';
  subNav += '</div><div id="despContent"></div>';
  page.innerHTML = subNav;
  showDespTab('historial', page.querySelector('.sub-nav-btn'));
}

function showDespTab(tab, el){
  document.querySelectorAll('.sub-nav-btn').forEach(b=>b.classList.remove('active'));
  if(!el){ document.querySelectorAll('#pageContent .sub-nav-btn').forEach(function(b){ var oc=b.getAttribute('onclick')||''; if(oc.indexOf("'"+tab+"'")!==-1) el=b; }); }
  if(el) el.classList.add('active');
  var c=document.getElementById('despContent');
  switch(tab){
    case 'registro': despAbrirRegistro(); return;   // compatibilidad: ahora es una ventana emergente
    case 'historial': renderDespHistorial(c); break;
    case 'masivo': renderDespMasivo(c); break;
  }
}

// ---------- Registro Masivo (Excel «Reporte C» → Despachos + CargaDespachos) ----------
// Lee el Excel en el navegador (SheetJS), ubica los encabezados por su NOMBRE (normalmente en la
// fila 7; los datos desde la fila 8), muestra una vista previa y registra todo en una sola llamada.
var DESP_CARGA_CAMPOS = ['Fecha de Despacho','Nombre de Cliente FP','Zona de Despacho','Modo de Entrega FP','Distrito','Pedido','Número de Teléfono FP','Dirección','Importe','Modo de Pago FP','Observación FP'];
var _despXlsxPromesa = null;
var _despMas = null;   // {archivo, hoja, filaEnc, filas:[], prev:{...}}

function _despCargarXLSX(){
  if(window.XLSX && window.XLSX.read) return Promise.resolve(true);
  if(_despXlsxPromesa) return _despXlsxPromesa;
  function cargar(src){
    return new Promise(function(res){
      var sc=document.createElement('script'); sc.src=src; sc.async=true;
      sc.onload=function(){ res(!!(window.XLSX && window.XLSX.read)); }; sc.onerror=function(){ res(false); };
      document.head.appendChild(sc);
    });
  }
  _despXlsxPromesa=cargar('https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js')
    .then(function(ok){ return ok || cargar('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js'); })
    .then(function(ok){ if(!ok) _despXlsxPromesa=null; return ok; });
  return _despXlsxPromesa;
}

function _despNormEnc(s){ return String(s==null?'':s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/\s+/g,' ').trim(); }

function _despMoneda(n){
  if(typeof n!=='number' || !isFinite(n)) return n ? String(n) : '';
  return 'S/ '+n.toLocaleString('en-US',{minimumFractionDigits:2, maximumFractionDigits:2});
}

function renderDespMasivo(container){
  _despMas=null;
  container.innerHTML=
    '<div class="card"><div class="card-header"><h3>📥 Registro Masivo de Despachos</h3></div><div class="card-body">'+
      '<div class="desp-mas-pasos">'+
        '<div><b>1</b><span><strong>Cargue el Excel</strong> «Reporte C» (.xlsx)</span></div>'+
        '<div><b>2</b><span><strong>Revise</strong> la vista previa</span></div>'+
        '<div><b>3</b><span><strong>Registre:</strong> cada fila crea un despacho con su PDF y código QR</span></div>'+
      '</div>'+
      '<div id="despMasZona"></div>'+
      '<div id="despMasRes"></div>'+
    '</div></div>';
  _despMasZona();
}

function _despMasZona(){
  var z=document.getElementById('despMasZona'); if(!z) return;
  z.innerHTML='<label class="desp-pdf-drop desp-mas-drop" for="despMasInput" ondragover="despPdfDrag(event,true)" ondragleave="despPdfDrag(event,false)" ondrop="despMasDrop(event)">'+
    '<input type="file" id="despMasInput" accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel" hidden onchange="despMasElegido(this)">'+
    '<span class="desp-pdf-ico desp-mas-ico"><i class="fa-solid fa-file-excel"></i></span>'+
    '<span class="desp-pdf-txt"><strong>Toque para elegir el Excel o arrástrelo aquí</strong>'+
    '<span>Encabezados en la fila 7 y datos desde la fila 8. La <b>Descripción</b> de cada despacho será el «Nombre de Cliente FP».</span></span>'+
  '</label>';
}

function despMasElegido(input){ var f=input.files && input.files[0]; input.value=''; if(f) _despMasLeer(f); }
function despMasDrop(ev){
  ev.preventDefault(); if(ev.currentTarget) ev.currentTarget.classList.remove('drag');
  var f=ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0]; if(f) _despMasLeer(f);
}

// Convierte una celda de fecha a 'yyyy-mm-dd' (número de serie de Excel, texto dd/mm/aaaa o texto con fecha)
function _despMasFecha(v){
  if(v===''||v==null) return '';
  var p2=function(n){ return ('0'+n).slice(-2); };
  if(typeof v==='number' && window.XLSX && XLSX.SSF){ var d=XLSX.SSF.parse_date_code(v); if(d && d.y) return d.y+'-'+p2(d.m)+'-'+p2(d.d); }
  if(v instanceof Date && !isNaN(v)) return v.getFullYear()+'-'+p2(v.getMonth()+1)+'-'+p2(v.getDate());
  var s=String(v).trim(), m;
  if((m=s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return m[1]+'-'+p2(m[2])+'-'+p2(m[3]);
  if((m=s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/))) return m[3]+'-'+p2(m[2])+'-'+p2(m[1]);
  var meses={ene:1,jan:1,feb:2,mar:3,abr:4,apr:4,may:5,jun:6,jul:7,ago:8,aug:8,set:9,sep:9,oct:10,nov:11,dic:12,dec:12};
  if((m=_despNormEnc(s).match(/^([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})$/)) && meses[m[1]]) return m[3]+'-'+p2(meses[m[1]])+'-'+p2(m[2]);   // «oct 27, 2026»
  if((m=_despNormEnc(s).match(/^(\d{1,2})\s+(?:de\s+)?([a-z]{3})[a-z]*\.?\s+(?:de\s+)?(\d{4})$/)) && meses[m[2]]) return m[3]+'-'+p2(meses[m[2]])+'-'+p2(m[1]);   // «27 oct 2026»
  return s;
}

// Lee el libro y devuelve {hoja, filaEnc, filas:[{fila, campo:valor…}], faltan:[]}
function _despMasInterpretar(wb){
  var objetivo=_despNormEnc('Nombre de Cliente FP'), mejor=null;
  for(var s=0; s<wb.SheetNames.length && !mejor; s++){
    var ws=wb.Sheets[wb.SheetNames[s]]; if(!ws || !ws['!ref']) continue;
    var rango=XLSX.utils.decode_range(ws['!ref']);
    var filas=XLSX.utils.sheet_to_json(ws, {header:1, raw:true, defval:'', blankrows:true});
    // Encabezados: se prefiere la fila 7; si no está ahí, se busca en las primeras 40 filas
    var candidatos=[6 - rango.s.r]; for(var k=0;k<Math.min(40, filas.length);k++) candidatos.push(k);
    for(var c=0;c<candidatos.length;c++){
      var idx=candidatos[c]; if(idx<0 || idx>=filas.length) continue;
      var norm=(filas[idx]||[]).map(_despNormEnc);
      if(norm.indexOf(objetivo)===-1) continue;
      var mapa={}, faltan=[];
      DESP_CARGA_CAMPOS.forEach(function(campo){ var p=norm.indexOf(_despNormEnc(campo)); if(p===-1) faltan.push(campo); else mapa[campo]=p; });
      mejor={hoja:wb.SheetNames[s], filaEnc:rango.s.r+idx+1, faltan:faltan, filas:[]};
      for(var r=idx+1;r<filas.length;r++){
        var fila=filas[r]||[], o={fila:rango.s.r+r+1}, vacia=true;
        DESP_CARGA_CAMPOS.forEach(function(campo){
          var v=(mapa[campo]===undefined)?'':fila[mapa[campo]];
          if(v===undefined || v===null) v='';
          if(campo==='Fecha de Despacho') v=_despMasFecha(v);
          else if(campo==='Número de Teléfono FP') v=(typeof v==='number')?String(Math.round(v)):String(v).trim();
          else if(campo==='Importe') v=(typeof v==='number')?v:String(v).trim();
          else v=String(v).replace(/\r\n?/g,'\n').trim();
          if(v!=='' ) vacia=false;
          o[campo]=v;
        });
        if(!vacia) mejor.filas.push(o);
      }
      break;
    }
  }
  return mejor;
}

function _despMasLeer(file){
  if(!/\.(xlsx|xls|csv)$/i.test(file.name||'')) return showToast('Seleccione un archivo de Excel (.xlsx)','warning');
  if(file.size > 15*1024*1024) return showToast('El archivo supera 15 MB','warning');
  var res=document.getElementById('despMasRes');
  if(res) res.innerHTML='<div class="desp-mas-cargando"><span class="loader loader-dark"></span> Leyendo «'+escapeHtml(file.name)+'»…</div>';
  _despCargarXLSX().then(function(ok){
    if(!ok) throw new Error('No se pudo cargar el lector de Excel. Revise su conexión e intente de nuevo.');
    return new Promise(function(resolve, reject){
      var rd=new FileReader();
      rd.onload=function(e){ try{ resolve(XLSX.read(new Uint8Array(e.target.result), {type:'array', cellDates:false})); }catch(err){ reject(new Error('El archivo no se pudo leer como Excel.')); } };
      rd.onerror=function(){ reject(new Error('No se pudo leer el archivo.')); };
      rd.readAsArrayBuffer(file);
    });
  }).then(function(wb){
    var r=_despMasInterpretar(wb);
    if(!r) throw new Error('No se encontró la fila de encabezados (con «Nombre de Cliente FP»). Verifique que el archivo tenga la estructura del «Reporte C».');
    if(r.faltan.length) throw new Error('Al archivo le faltan estas columnas: '+r.faltan.join(', ')+'.');
    if(!r.filas.length) throw new Error('El archivo no tiene datos debajo de los encabezados (fila '+r.filaEnc+').');
    _despMas={archivo:file.name, hoja:r.hoja, filaEnc:r.filaEnc, filas:r.filas, prev:null};
    if(res) res.innerHTML='<div class="desp-mas-cargando"><span class="loader loader-dark"></span> Revisando '+r.filas.length+' registros…</div>';
    google.script.run.withSuccessHandler(function(p){
      if(!_despMas || !document.getElementById('despMasRes')) return;
      if(!p || !p.success){ _despMasError((p&&p.message)||'No se pudo revisar el archivo'); return; }
      _despMas.prev=p;
      _despMasPintarVista();
    }).withFailureHandler(function(e){ _despMasError('Error: '+e.message); })
      .previsualizarCargaDespachos(r.filas, currentUser.usuario);
  }).catch(function(e){ _despMasError(e.message||String(e)); });
}

function _despMasError(msg){
  var res=document.getElementById('despMasRes'); if(!res) return;
  res.innerHTML='<div class="desp-pdf-aviso error"><i class="fa-solid fa-circle-xmark"></i> '+escapeHtml(msg)+'</div>';
}

function _despMasPintarVista(){
  var m=_despMas, p=m.prev, res=document.getElementById('despMasRes'); if(!res) return;
  var z=document.getElementById('despMasZona'); if(z) z.innerHTML='';
  var porI={}; (p.estado||[]).forEach(function(e){ porI[e.i]=e; });
  var etiqueta={nuevo:'<span class="desp-mas-est nuevo">Nuevo</span>', duplicado:'<span class="desp-mas-est dup">Ya cargado</span>',
                repetido:'<span class="desp-mas-est rep">Repetido</span>', error:'<span class="desp-mas-est err">Error</span>'};
  var filas=m.filas.map(function(f, i){
    var e=porI[i]||{tipo:'nuevo'};
    return '<tr class="'+e.tipo+'"'+(e.motivo?' title="'+escapeHtml(e.motivo)+'"':'')+'>'+
      '<td class="dm-n">'+f.fila+'</td>'+
      '<td class="dm-f">'+escapeHtml(_despIsoAFecha(f['Fecha de Despacho']))+'</td>'+
      '<td class="dm-c"><strong>'+escapeHtml(f['Nombre de Cliente FP']||'—')+'</strong>'+(e.motivo?'<small>'+escapeHtml(e.motivo)+'</small>':'')+'<span class="dm-est-m">'+(etiqueta[e.tipo]||'')+'</span></td>'+
      '<td class="dm-d">'+escapeHtml(f['Distrito']||'')+'</td>'+
      '<td class="dm-e">'+escapeHtml(f['Modo de Entrega FP']||'')+'</td>'+
      '<td class="dm-i">'+escapeHtml(_despMoneda(typeof f['Importe']==='number'?f['Importe']:(f['Importe']||'')))+'</td>'+
      '<td class="dm-s">'+(etiqueta[e.tipo]||'')+'</td>'+
    '</tr>';
  }).join('');
  var yaHay=(p.duplicados||0)+(p.repetidos||0);
  res.innerHTML=
    '<div class="desp-pdf-chip desp-mas-arch"><span class="desp-pdf-ico desp-mas-ico"><i class="fa-solid fa-file-excel"></i></span>'+
      '<span class="desp-pdf-txt"><strong>'+escapeHtml(m.archivo)+'</strong><span>Hoja «'+escapeHtml(m.hoja)+'» · encabezados en la fila '+m.filaEnc+' · '+m.filas.length+' registros (filas '+m.filas[0].fila+' a '+m.filas[m.filas.length-1].fila+')</span></span>'+
      '<button type="button" class="btn btn-sm btn-outline" onclick="despMasReiniciar()"><i class="fa-solid fa-rotate"></i> Cambiar archivo</button></div>'+
    '<div class="desp-mas-stats">'+
      '<div class="ok"><b>'+p.nuevos+'</b><span>Nuevos</span></div>'+
      '<div class="dup"><b>'+(p.duplicados||0)+'</b><span>Ya cargados</span></div>'+
      '<div class="rep"><b>'+(p.repetidos||0)+'</b><span>Repetidos en el archivo</span></div>'+
      '<div class="err"><b>'+(p.errores||0)+'</b><span>Con errores</span></div>'+
    '</div>'+
    '<div class="desp-mas-cat" id="despMasCatBox">'+
      '<label for="despMasCategoria"><i class="fa-solid fa-tag"></i> Categoría para todos los registros <span class="required">*</span></label>'+
      '<select class="form-input" id="despMasCategoria" onchange="despCatChange(\'despMasCategoria\');_despMasBoton()"><option value="">Cargando categorías…</option></select>'+
      '<small>Se asignará a los despachos que se registren desde este archivo.</small>'+
    '</div>'+
    '<div class="desp-mas-tabla"><table><thead><tr><th class="dm-n">Fila</th><th class="dm-f">Fecha</th><th class="dm-c">Cliente (descripción)</th><th class="dm-d">Distrito</th><th class="dm-e">Entrega</th><th class="dm-i">Importe</th><th class="dm-s">Estado</th></tr></thead><tbody>'+filas+'</tbody></table></div>'+
    (yaHay?'<label class="desp-mas-dup"><input type="checkbox" id="despMasDup" onchange="_despMasBoton()"> Registrar también los '+yaHay+' ya cargados o repetidos (se crearán despachos duplicados)</label>':'')+
    '<div class="desp-mas-acc"><button type="button" class="btn btn-primary" id="despMasBtn" onclick="despMasRegistrar()"></button>'+
      '<button type="button" class="btn btn-outline" onclick="despMasReiniciar()">Cancelar</button></div>'+
    '<div class="desp-mas-falta" id="despMasFalta" hidden><i class="fa-solid fa-circle-info"></i> Seleccione la categoría para continuar.</div>'+
    '<p class="desp-mas-nota"><i class="fa-solid fa-circle-info"></i> Cada registro crea un despacho (Descripción = «Nombre de Cliente FP») y su fila en <b>CargaDespachos</b> con el <b>mismo ID</b>. Luego se genera el <b>PDF</b> de cada uno en Google Drive y su código QR (<b>sin clave</b>) abre el <b>enlace directo del PDF</b>.</p>';
  despPoblarCategorias('despMasCategoria', (_despMas && _despMas.categoria) || '', true);
  _despMasBoton();
}

function _despIsoAFecha(s){ var m=String(s||'').match(/^(\d{4})-(\d{2})-(\d{2})$/); return m?m[3]+'/'+m[2]+'/'+m[1]:String(s||''); }

function _despMasCantidad(){
  var p=_despMas && _despMas.prev; if(!p) return 0;
  var dup=document.getElementById('despMasDup');
  return p.nuevos + ((dup && dup.checked) ? (p.duplicados||0)+(p.repetidos||0) : 0);
}
function _despMasCategoria(){
  var c=document.getElementById('despMasCategoria'), v=c?String(c.value||''):'';
  return (v==='__nueva__') ? '' : v;
}
function _despMasBoton(){
  var b=document.getElementById('despMasBtn'); if(!b) return;
  var n=_despMasCantidad(), cat=_despMasCategoria();
  if(_despMas) _despMas.categoria=cat;
  b.disabled=!n || !cat;
  b.innerHTML='<i class="fa-solid fa-check"></i> '+(n?'Registrar '+n+(n===1?' despacho':' despachos'):'No hay registros nuevos');
  var box=document.getElementById('despMasCatBox'); if(box) box.classList.toggle('ok', !!cat);
  var falta=document.getElementById('despMasFalta'); if(falta) falta.hidden=!(n && !cat);
}
function despMasReiniciar(){ _despMas=null; var r=document.getElementById('despMasRes'); if(r) r.innerHTML=''; _despMasZona(); }

async function despMasRegistrar(){
  var m=_despMas; if(!m || !m.prev) return;
  var n=_despMasCantidad(); if(!n) return;
  var dupEl=document.getElementById('despMasDup'), incluir=!!(dupEl && dupEl.checked);
  var categoria=_despMasCategoria();
  if(!categoria){
    showToast('Seleccione la categoría para los registros','warning');
    var sc=document.getElementById('despMasCategoria'); if(sc){ sc.focus(); sc.scrollIntoView({block:'center', behavior:'smooth'}); }
    return;
  }
  var ok=await confirmSystem('Se registrarán '+n+(n===1?' despacho':' despachos')+' desde «'+m.archivo+'» con la categoría «'+categoria+'». Se generará el PDF de cada uno en Google Drive con su código QR sin clave.', {titulo:'Registro masivo', textoConfirmar:'Registrar'});
  if(!ok) return;
  showLoading('Registrando '+n+(n===1?' despacho':' despachos')+'…');
  google.script.run.withSuccessHandler(function(r){
    hideLoading();
    if(!r || !r.success) return showToast((r&&r.message)||'No se pudo registrar','error');
    showToast(r.message, r.creados?'success':'warning');
    if(r.aviso) setTimeout(function(){ showToast(r.aviso,'warning'); }, 500);
    _despMasResultado(r);
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message,'error'); })
    .registrarCargaDespachos(m.filas, {incluirDuplicados:incluir, archivo:m.archivo, categoria:categoria}, currentUser.usuario);
}

function _despMasResultado(r){
  var m=_despMas||{}, res=document.getElementById('despMasRes'); if(!res) return;
  window._despMasUltima={registros:r.registros||[], archivo:m.archivo||''};
  var om=(r.omitidos||[]);
  res.innerHTML=
    '<div class="desp-mas-fin">'+
      '<div class="dmf-ico"><i class="fa-solid fa-circle-check"></i></div>'+
      '<h4>'+(r.creados?(r.creados+(r.creados===1?' despacho registrado':' despachos registrados')):'No se registraron despachos')+'</h4>'+
      '<p>'+escapeHtml(r.message||'')+'</p>'+
      (r.creados?'<div id="despMasPdf" class="desp-mas-pdf"></div>':'')+
      '<div class="desp-mas-acc centro">'+
        (r.creados?'<button type="button" class="btn btn-primary dmf-bloq" onclick="despMasImprimirQR()"><i class="fa-solid fa-print"></i> Imprimir QR de esta carga</button>':'')+
        '<button type="button" class="btn btn-outline" onclick="showDespTab(\'historial\')"><i class="fa-solid fa-list"></i> Ver en Historial</button>'+
        '<button type="button" class="btn btn-outline" onclick="despMasReiniciar()"><i class="fa-solid fa-file-excel"></i> Cargar otro archivo</button>'+
      '</div>'+
      (om.length?'<details class="desp-mas-omit"><summary>'+om.length+(om.length===1?' fila omitida':' filas omitidas')+'</summary><ul>'+
        om.map(function(o){ return '<li><b>Fila '+o.fila+':</b> '+escapeHtml(o.motivo)+'</li>'; }).join('')+'</ul></details>':'')+
      '<div id="despMasEnlaces"></div>'+
    '</div>';
  // PDF automático de cada registro (con su QR al enlace directo de Drive)
  if(r.creados && (r.registros||[]).length){
    var porFila={}; (m.filas||[]).forEach(function(f){ porFila[f.fila]=f; });
    var items=r.registros.filter(function(reg){ return porFila[reg.fila]; })
      .map(function(reg){ return {datos:_despDatosDesdeFila(porFila[reg.fila], reg, r.categoria), registro:reg}; });
    if(items.length) _despMasProcesarPdfs(items);
  }
  _despMas=null;
}

// ---------- PDF automático de cada registro de la carga ----------
// Se dibuja con jsPDF (texto vectorial: liviano y nítido) y se sube por lotes a Drive.
// Cada despacho queda con su PDF sin clave; su QR abre el enlace directo de Google Drive.
var DESP_PDF_LOTE = 8;

function _despPdfTxt(s){
  return String(s==null?'':s)
    .replace(/[‘’‚′]/g,"'").replace(/[“”„″]/g,'"')
    .replace(/[–—−]/g,'-').replace(/…/g,'...').replace(/ /g,' ')
    .replace(/[^\x09\x0A\x0D\x20-\x7E¡-ÿ]/g,'');   // la fuente estándar del PDF solo admite Latin-1
}
function _despHexRgb(h){
  var m=String(h||'').match(/^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  return m?[parseInt(m[1],16),parseInt(m[2],16),parseInt(m[3],16)]:[15,118,110];
}
function _despMezcla(rgb, f){ return rgb.map(function(c){ return Math.round(c*f + 255*(1-f)); }); }

// Marca (empresa, sistema, color y logo reducido a PNG) — se prepara una sola vez por carga
function _despMarcaPdf(){
  return _despCargarLogo().then(function(img){
    var cfg=(typeof currentConfig!=='undefined' && currentConfig) || {};
    var color=String(cfg.ColorFondoLogin||'').trim();
    if(!/^#[0-9a-f]{6}$/i.test(color) || color.toLowerCase()==='#1a237e') color='#0f766e';
    var m={empresa:String(cfg.NombreEmpresa||'').trim()||'Despachos', sistema:String(cfg.NombreSistema||'').trim()||'Sistema de Solicitudes',
           rgb:_despHexRgb(color), logo:null, logoClaro:false};
    if(img){
      try{
        var esc=Math.min(1, 220/Math.max(img.naturalWidth, img.naturalHeight));
        var c=document.createElement('canvas'); c.width=Math.max(1,Math.round(img.naturalWidth*esc)); c.height=Math.max(1,Math.round(img.naturalHeight*esc));
        c.getContext('2d').drawImage(img,0,0,c.width,c.height);
        m.logo={url:c.toDataURL('image/png'), w:c.width, h:c.height};
        m.logoClaro=_despLogoClaro(img);
      }catch(e){ m.logo=null; }
    }
    return m;
  });
}

// d: {id, cliente, fechaDespacho, telefono, distrito, zona, modoEntrega, modoPago, direccion, importe, pedido, observacion, categoria, registro, usuario}
function _despFichaPdf(d, marca){
  var J=window.jspdf.jsPDF, doc=new J({orientation:'portrait', unit:'mm', format:'a4', compress:true});
  var W=210, M=14, A=W-2*M, y=0, C=marca.rgb, T=[15,42,40], S=[91,112,109], L=[221,230,228];
  var t=_despPdfTxt;
  var nueva=function(){ doc.addPage(); y=18; };
  var cabe=function(h){ if(y+h>276) nueva(); };
  var etiqueta=function(txt,x,yy){ doc.setFont('helvetica','bold'); doc.setFontSize(6.6); doc.setTextColor(S[0],S[1],S[2]); doc.text(t(txt).toUpperCase(), x, yy, {charSpace:0.35}); };

  // Encabezado
  doc.setFillColor(C[0],C[1],C[2]); doc.rect(0,0,W,34,'F');
  var xT=M;
  if(marca.logo){
    var lw=20, lh=20, r=Math.min(16/marca.logo.w, 16/marca.logo.h), iw=marca.logo.w*r, ih=marca.logo.h*r;
    var fondo=marca.logoClaro?_despMezcla(C,0.75):[255,255,255];
    doc.setFillColor(fondo[0],fondo[1],fondo[2]); doc.roundedRect(M,7,lw,lh,3,3,'F');
    try{ doc.addImage(marca.logo.url,'PNG',M+(lw-iw)/2,7+(lh-ih)/2,iw,ih,'logo','FAST'); }catch(e){}
    xT=M+lw+6;
  }
  doc.setTextColor(255,255,255);
  doc.setFont('helvetica','bold'); doc.setFontSize(14.5); doc.text(doc.splitTextToSize(t(marca.empresa), 110)[0], xT, 16);
  doc.setFont('helvetica','normal'); doc.setFontSize(7.5); doc.text('FICHA DE DESPACHO', xT, 22, {charSpace:0.9});
  doc.setFontSize(6.5); doc.text('ID', W-M, 12, {align:'right', charSpace:0.8});
  doc.setFont('courier','bold'); doc.setFontSize(15); doc.text(t(d.id), W-M, 19, {align:'right'});
  doc.setFont('helvetica','normal'); doc.setFontSize(8.5); if(d.fechaDespacho) doc.text(t(d.fechaDespacho), W-M, 25, {align:'right'});
  y=46;

  // Cliente y etiquetas
  etiqueta('Cliente', M, y); y+=7;
  doc.setFont('helvetica','bold'); doc.setFontSize(17); doc.setTextColor(T[0],T[1],T[2]);
  var nom=doc.splitTextToSize(t(d.cliente||'-'), A).slice(0,2);
  doc.text(nom, M, y); y+=nom.length*6.6+1;
  var chips=[d.modoEntrega, d.zona, d.distrito, d.categoria].filter(function(x){ return String(x||'').trim(); });
  if(chips.length){
    var x=M, suave=_despMezcla(C,0.12), borde=_despMezcla(C,0.3);
    doc.setFont('helvetica','bold'); doc.setFontSize(7.8);
    chips.forEach(function(ch){
      var txt=t(ch), w=doc.getTextWidth(txt)+7;
      if(x+w>W-M){ x=M; y+=8; }
      doc.setFillColor(suave[0],suave[1],suave[2]); doc.setDrawColor(borde[0],borde[1],borde[2]); doc.setLineWidth(0.25);
      doc.roundedRect(x,y,w,6,3,3,'FD'); doc.setTextColor(C[0],C[1],C[2]); doc.text(txt, x+3.5, y+4.1);
      x+=w+2.5;
    });
    y+=10;
  } else y+=3;

  // Cuadro de datos (3 columnas) + dirección
  var celdas=[['Fecha de despacho',d.fechaDespacho],['Teléfono',d.telefono],['Distrito',d.distrito],
              ['Zona de despacho',d.zona],['Modo de entrega',d.modoEntrega],['Modo de pago',d.modoPago]];
  var cw=A/3, ch=14;
  doc.setFont('helvetica','bold'); doc.setFontSize(9.5);
  var dir=doc.splitTextToSize(t(d.direccion||'-'), A-8);
  var hDir=7+dir.length*4.6+2, hTot=ch*2+hDir;
  cabe(hTot+2);
  doc.setDrawColor(L[0],L[1],L[2]); doc.setLineWidth(0.3); doc.roundedRect(M,y,A,hTot,2.5,2.5,'S');
  doc.line(M,y+ch,M+A,y+ch); doc.line(M,y+2*ch,M+A,y+2*ch); doc.line(M+cw,y,M+cw,y+2*ch); doc.line(M+2*cw,y,M+2*cw,y+2*ch);
  celdas.forEach(function(c,i){
    var cx=M+(i%3)*cw+4, cy=y+Math.floor(i/3)*ch;
    etiqueta(c[0], cx, cy+5);
    var v=String(c[1]||'').trim();
    doc.setFont('helvetica','bold'); doc.setFontSize(9.5);
    if(v){ doc.setTextColor(T[0],T[1],T[2]); doc.text(doc.splitTextToSize(t(v), cw-7)[0], cx, cy+10.5); }
    else { doc.setTextColor(163,179,176); doc.text('-', cx, cy+10.5); }
  });
  etiqueta('Dirección', M+4, y+2*ch+5);
  doc.setFont('helvetica','bold'); doc.setFontSize(9.5); doc.setTextColor(T[0],T[1],T[2]);
  doc.text(dir, M+4, y+2*ch+10.3);
  y+=hTot+9;

  // Pedido
  var items=String(d.pedido||'').split('\n').map(function(l){ return l.trim(); }).filter(String).map(function(l){
    var m=l.match(/^(.*?)\s+-\s*(\d+(?:[.,]\d+)?)\s*$/);
    return m?{p:m[1].trim(), c:m[2].replace(',','.')}:{p:l, c:''};
  });
  cabe(20); etiqueta('Pedido', M, y); y+=3;
  if(items.length){
    var f=[244,248,247];
    doc.setFillColor(f[0],f[1],f[2]); doc.rect(M,y,A,7,'F');
    etiqueta('#', M+3, y+4.7); etiqueta('Producto', M+12, y+4.7);
    doc.setFont('helvetica','bold'); doc.setFontSize(6.6); doc.text('CANT.', W-M-3, y+4.7, {align:'right'});
    y+=7;
    var unidades=0;
    items.forEach(function(it,i){
      doc.setFont('helvetica','normal'); doc.setFontSize(9.3);
      var lp=doc.splitTextToSize(t(it.p), A-34), h=Math.max(7.5, lp.length*4.3+3.2);
      cabe(h);
      doc.setTextColor(S[0],S[1],S[2]); doc.text(String(i+1), M+3, y+5);
      doc.setTextColor(T[0],T[1],T[2]); doc.text(lp, M+12, y+5);
      doc.setFont('helvetica','bold'); doc.text(t(it.c||'-'), W-M-3, y+5, {align:'right'});
      y+=h; doc.setDrawColor(L[0],L[1],L[2]); doc.line(M,y,W-M,y);
      var n=parseFloat(it.c); if(isFinite(n)) unidades+=n;
    });
    doc.setFont('helvetica','bold'); doc.setFontSize(8); doc.setTextColor(S[0],S[1],S[2]);
    doc.text(items.length+(items.length===1?' producto':' productos'), M+12, y+5);
    if(unidades) doc.text(String(unidades), W-M-3, y+5, {align:'right'});
    y+=11;
  } else {
    doc.setFont('helvetica','normal'); doc.setFontSize(9); doc.setTextColor(163,179,176); doc.text('Sin detalle del pedido.', M, y+5); y+=11;
  }

  // Importe
  cabe(22);
  var suave2=_despMezcla(C,0.08), borde2=_despMezcla(C,0.25);
  doc.setFillColor(suave2[0],suave2[1],suave2[2]); doc.setDrawColor(borde2[0],borde2[1],borde2[2]); doc.setLineWidth(0.3);
  doc.roundedRect(M,y,A,17,2.5,2.5,'FD');
  etiqueta('Importe', M+5, y+7);
  doc.setFont('helvetica','bold'); doc.setFontSize(9); doc.setTextColor(T[0],T[1],T[2]); if(d.modoPago) doc.text(t(d.modoPago), M+5, y+12.5);
  doc.setFontSize(19); doc.setTextColor(C[0],C[1],C[2]);
  doc.text(t((typeof d.importe==='number')?_despMoneda(d.importe):(d.importe||'-')), W-M-5, y+11.3, {align:'right'});
  y+=24;

  // Observación
  if(String(d.observacion||'').trim()){
    doc.setFont('helvetica','normal'); doc.setFontSize(9.5);
    var ob=doc.splitTextToSize(t(d.observacion), A-12), ho=ob.length*4.6+12;
    cabe(ho+2);
    doc.setFillColor(255,251,235); doc.rect(M,y,A,ho,'F'); doc.setFillColor(245,158,11); doc.rect(M,y,1.4,ho,'F');
    doc.setFont('helvetica','bold'); doc.setFontSize(6.6); doc.setTextColor(146,64,14); doc.text('OBSERVACIÓN', M+6, y+6, {charSpace:0.35});
    doc.setFont('helvetica','normal'); doc.setFontSize(9.5); doc.setTextColor(T[0],T[1],T[2]); doc.text(ob, M+6, y+11.5);
    y+=ho+6;
  }

  // Pie en todas las hojas
  var paginas=doc.getNumberOfPages();
  for(var pg=1; pg<=paginas; pg++){
    doc.setPage(pg);
    doc.setDrawColor(L[0],L[1],L[2]); doc.setLineWidth(0.3); if(doc.setLineDashPattern) doc.setLineDashPattern([1,1],0);
    doc.line(M,283,W-M,283); if(doc.setLineDashPattern) doc.setLineDashPattern([],0);
    doc.setFont('helvetica','normal'); doc.setFontSize(7); doc.setTextColor(S[0],S[1],S[2]);
    doc.text(t('Registrado el '+(d.registro||'')+(d.usuario?' por '+d.usuario:'')), M, 288);
    doc.text(t(marca.sistema+' · Despacho '+d.id+(paginas>1?' · Hoja '+pg+' de '+paginas:'')), W-M, 288, {align:'right'});
  }
  doc.setProperties({title:'Despacho '+d.id+' - '+(d.cliente||''), subject:'Ficha de despacho', author:marca.empresa, creator:marca.sistema});
  return doc.output('datauristring');
}

function _despNombrePdfFicha(d){ return ('Despacho '+d.id+' - '+String(d.cliente||'').replace(/[\\\/:*?"<>|]+/g,' ').trim()).slice(0,110)+'.pdf'; }

function _despRunPromesa(fn, args){
  return new Promise(function(res, rej){
    var r=google.script.run.withSuccessHandler(res).withFailureHandler(rej);
    r[fn].apply(r, args);
  });
}

// Genera y sube los PDF de una lista: items [{datos, registro}] — avisa el avance con alAvance(hechos, total, fallas)
async function _despGenerarPdfsLotes(items, alAvance){
  var marca=await _despMarcaPdf(), hechos=0, fallas=[];
  for(var i=0;i<items.length;i+=DESP_PDF_LOTE){
    var parte=items.slice(i, i+DESP_PDF_LOTE), lote=[];
    for(var k=0;k<parte.length;k++){
      try{ lote.push({id:parte[k].datos.id, nombre:_despNombrePdfFicha(parte[k].datos), dataUrl:_despFichaPdf(parte[k].datos, marca)}); }
      catch(e){ fallas.push({id:parte[k].datos.id, message:'No se pudo generar el PDF: '+e.message}); }
      await new Promise(function(r){ setTimeout(r,0); });   // la pantalla sigue respondiendo
    }
    if(lote.length){
      var res=null;
      for(var intento=0; intento<2 && !res; intento++){
        try{ res=await _despRunPromesa('guardarPdfsCargaDespachos', [lote, currentUser.usuario]); }
        catch(e){ if(intento===1) res={success:false, message:e.message}; }
      }
      if(!res || !res.success){ lote.forEach(function(l){ fallas.push({id:l.id, message:(res&&res.message)||'Error al guardar'}); }); }
      else {
        (res.resultados||[]).forEach(function(rr){
          var it=parte.find(function(x){ return x.datos.id===rr.id; });
          if(rr.ok){ hechos++; if(it && it.registro){ it.registro.qrUrl=rr.qrUrl; it.registro.drive=rr.drive; it.registro.pdfId=rr.pdfId; it.registro.pdfNombre=rr.nombre; } }
          else fallas.push({id:rr.id, message:rr.message||'Error'});
        });
        if(res.aviso) showToast(res.aviso,'warning');
      }
    }
    if(alAvance) alAvance(hechos, items.length, fallas);
  }
  return {hechos:hechos, fallas:fallas};
}

// Datos del PDF a partir de una fila del Excel ya registrada
function _despDatosDesdeFila(f, reg, categoria){
  var u=(typeof currentUser!=='undefined' && currentUser) || {};
  return {id:reg.id, cliente:f['Nombre de Cliente FP'], fechaDespacho:_despIsoAFecha(f['Fecha de Despacho']), telefono:f['Número de Teléfono FP'],
    distrito:f['Distrito'], zona:f['Zona de Despacho'], modoEntrega:f['Modo de Entrega FP'], modoPago:f['Modo de Pago FP'],
    direccion:f['Dirección'], importe:(typeof f['Importe']==='number')?f['Importe']:_despImporteNum(f['Importe']), pedido:f['Pedido'], observacion:f['Observación FP'],
    categoria:categoria||reg.categoria||'', registro:(reg.fecha||'')+' '+new Date().toLocaleTimeString('es-PE',{hour:'2-digit',minute:'2-digit'}), usuario:u.nombre||u.usuario||''};
}
function _despImporteNum(v){
  var s=String(v==null?'':v).replace(/s\/\.?/i,'').replace(/\s/g,'');
  if(!s) return '';
  if(/^-?[\d.]+,\d{1,2}$/.test(s)) s=s.replace(/\./g,'').replace(',','.'); else s=s.replace(/,/g,'');
  var n=parseFloat(s); return isFinite(n)?n:'';
}

// Avance en la pantalla de resultado de la carga
function _despMasPdfPintar(estado){
  var box=document.getElementById('despMasPdf'); if(!box) return;
  var pct=estado.total?Math.round(100*estado.hechos/estado.total):0;
  if(estado.fin){
    var f=estado.fallas||[];
    box.className='desp-mas-pdf '+(f.length?'aviso':'ok');
    box.innerHTML='<div class="dmp-tit"><i class="fa-solid '+(f.length?'fa-triangle-exclamation':'fa-file-circle-check')+'"></i> '+
      (f.length ? estado.hechos+' de '+estado.total+' PDF generados · '+f.length+' pendientes' : estado.total+(estado.total===1?' PDF generado':' PDF generados')+' y guardados en Google Drive')+'</div>'+
      '<div class="dmp-barra"><i style="width:'+pct+'%"></i></div>'+
      '<p>'+(f.length ? 'Los despachos pendientes aún no tienen PDF ni código QR. Puede reintentar ahora o generar el PDF luego desde su Detalle.'
                      : 'Cada despacho tiene su PDF sin clave: el código QR abre el <b>enlace directo de Google Drive</b>.')+'</p>'+
      (f.length?'<button type="button" class="btn btn-sm btn-primary" onclick="despMasReintentarPdfs()"><i class="fa-solid fa-rotate"></i> Reintentar '+f.length+' pendientes</button>':'');
    return;
  }
  box.className='desp-mas-pdf';
  box.innerHTML='<div class="dmp-tit"><span class="loader loader-dark"></span> Generando PDF '+Math.min(estado.hechos+1, estado.total)+' de '+estado.total+'…</div>'+
    '<div class="dmp-barra"><i style="width:'+pct+'%"></i></div>'+
    '<p>No cierre esta pestaña hasta que termine. Puede seguir usando el sistema mientras tanto.</p>';
}

var _despMasGenerando=false, _despMasCuenta={total:0, hechos:0};
async function _despMasProcesarPdfs(items, reintento){
  if(_despMasGenerando) return;
  if(!reintento) _despMasCuenta={total:items.length, hechos:0};
  var base=_despMasCuenta.hechos, totalCarga=_despMasCuenta.total;
  _despMasGenerando=true;
  var avisoSalida=function(e){ e.preventDefault(); e.returnValue=''; return ''; };
  window.addEventListener('beforeunload', avisoSalida);
  _despMasBotonesFin(false);
  var total=items.length;
  _despMasPdfPintar({hechos:base, total:totalCarga});
  var r={hechos:0, fallas:[]};
  try{
    var ok=await Promise.all([_despCargarJsPDF(), _despCargarLogo()]);
    if(!ok[0]) throw new Error('No se pudo cargar el generador de PDF. Revise su conexión.');
    r=await _despGenerarPdfsLotes(items, function(h, t, f){ _despMasPdfPintar({hechos:base+h, total:totalCarga}); });
  }catch(e){
    r.fallas=items.filter(function(it){ return !it.registro || !it.registro.pdfId; }).map(function(it){ return {id:it.datos.id, message:e.message}; });
  }finally{
    window.removeEventListener('beforeunload', avisoSalida);
    _despMasGenerando=false;
  }
  var pend=items.filter(function(it){ return r.fallas.some(function(f){ return f.id===it.datos.id; }); });
  window._despMasPendientes=pend;
  _despMasCuenta.hechos=base+(total-pend.length);
  _despMasPdfPintar({hechos:_despMasCuenta.hechos, total:totalCarga, fin:true, fallas:r.fallas});
  _despMasBotonesFin(true);
  _despMasPintarEnlaces();
  if(document.getElementById('despHistCont')) cargarDespHistorial();
  showToast(pend.length ? _despMasCuenta.hechos+' de '+totalCarga+' PDF generados; '+pend.length+' quedaron pendientes.' : 'PDF de los '+totalCarga+' despachos generados en Google Drive.', pend.length?'warning':'success');
}
function despMasReintentarPdfs(){ var p=window._despMasPendientes||[]; if(p.length) _despMasProcesarPdfs(p, true); }

function _despMasBotonesFin(activos){
  document.querySelectorAll('.desp-mas-fin .dmf-bloq').forEach(function(b){ b.disabled=!activos; b.title=activos?'':'Disponible al terminar de generar los PDF'; });
}

// Lista de enlaces directos de Drive de la carga
function _despMasPintarEnlaces(){
  var box=document.getElementById('despMasEnlaces'), u=window._despMasUltima; if(!box || !u) return;
  var con=u.registros.filter(function(r){ return r.drive; });
  if(!con.length){ box.innerHTML=''; return; }
  box.innerHTML='<details class="desp-mas-omit desp-mas-links"><summary><i class="fa-brands fa-google-drive"></i> Enlaces directos de los PDF en Google Drive ('+con.length+')</summary>'+
    '<div class="dml-acc"><button type="button" class="btn btn-sm btn-outline" onclick="despMasCopiarEnlaces()"><i class="fa-regular fa-copy"></i> Copiar todos (para Excel)</button></div>'+
    '<div class="dml-tabla"><table><thead><tr><th>ID</th><th>Cliente</th><th>Enlace del PDF</th></tr></thead><tbody>'+
    con.map(function(r){ return '<tr><td class="dml-id">'+escapeHtml(r.id)+'</td><td>'+escapeHtml(r.descripcion||'')+'</td>'+
      '<td class="dml-url"><a href="'+escapeHtml(r.drive)+'" target="_blank" rel="noopener">'+escapeHtml(r.drive)+'</a></td></tr>'; }).join('')+
    '</tbody></table></div></details>';
}
function despMasCopiarEnlaces(){
  var u=window._despMasUltima; if(!u) return;
  var txt='ID\tCliente\tEnlace del PDF\n'+u.registros.filter(function(r){ return r.drive; }).map(function(r){ return r.id+'\t'+String(r.descripcion||'').replace(/\t/g,' ')+'\t'+r.drive; }).join('\n');
  progCopiar(txt, 'Enlaces de los PDF');
}

// Desde el Detalle: generar el PDF de un despacho de carga masiva que aún no lo tiene
async function despGenerarPdfFicha(){
  var r=window._despDetalle; if(!r || !r.ficha) return;
  showLoading('Generando el PDF del despacho…');
  try{
    var ok=await Promise.all([_despCargarJsPDF(), _despCargarLogo()]);
    if(!ok[0]) throw new Error('No se pudo cargar el generador de PDF.');
    var f=r.ficha;
    var datos={id:r.id, cliente:f.cliente||r.descripcion, fechaDespacho:f.fechaDespacho, telefono:f.telefono, distrito:f.distrito, zona:f.zona,
      modoEntrega:f.modoEntrega, modoPago:f.modoPago, direccion:f.direccion, importe:f.importe, pedido:f.pedido, observacion:f.observacion,
      categoria:r.categoria, registro:(r.fecha||'')+' '+(r.hora||''), usuario:r.nombreUsuario||''};
    var res=await _despGenerarPdfsLotes([{datos:datos}], null);
    hideLoading();
    if(res.fallas.length) return showToast(res.fallas[0].message||'No se pudo generar el PDF','error');
    showToast('PDF generado. El código QR ahora abre el enlace directo de Google Drive.','success');
    despVerDetalle(r.id);
    if(document.getElementById('despHistCont')) cargarDespHistorial();
  }catch(e){ hideLoading(); showToast('Error: '+e.message,'error'); }
}

function despMasImprimirQR(){
  var u=window._despMasUltima; if(!u || !u.registros.length) return;
  if(_despMasGenerando) return showToast('Espere a que terminen de generarse los PDF','warning');
  despImprimirQRMasivo(u.registros, 'Carga masiva «'+u.archivo+'»');
}


// ---------- Registro ----------
// ---------- Registrar Despacho (ventana emergente) ----------
// Capa propia (z-index 950): queda DEBAJO del modal general (1000), de las confirmaciones (2000) y del
// indicador de carga, así «➕ Crear nueva categoría» o la elección de clave del PDF se abren encima
// sin cerrar el formulario ni perder las fotos ya cargadas.
var _despReg = {ov:null};

function despAbrirRegistro(){
  if(_despReg.ov){ var f=_despReg.ov.querySelector('#despDescripcion'); if(f) f.focus(); return; }
  if(typeof RPC!=='undefined' && RPC.modal) RPC.modal();
  var ov=document.createElement('div');
  ov.className='modal-overlay desp-reg-ov';
  ov.style.zIndex='950';
  ov.innerHTML='<div class="modal desp-reg-ventana" role="dialog" aria-modal="true" aria-labelledby="despRegTitulo">'+
    '<div class="modal-header"><h3 id="despRegTitulo">📝 Registrar Despacho</h3>'+
      '<button type="button" class="modal-close" data-r="x" aria-label="Cerrar"><i class="fa-solid fa-xmark"></i></button></div>'+
    '<div class="modal-body desp-reg-cuerpo" id="despRegCuerpo"></div>'+
    '<div class="desp-reg-pie">'+
      '<button type="button" class="btn btn-outline" data-r="cancelar">Cancelar</button>'+
      '<button type="button" class="btn btn-primary" data-r="registrar"><i class="fa-solid fa-check"></i> Registrar Despacho</button>'+
    '</div></div>';
  document.body.appendChild(ov);
  _despReg.ov=ov;
  var q=function(r){ return ov.querySelector('[data-r="'+r+'"]'); };
  q('x').addEventListener('click', function(){ despCerrarRegistro(); });
  q('cancelar').addEventListener('click', function(){ despCerrarRegistro(); });
  q('registrar').addEventListener('click', function(){ submitDespacho(); });
  ov.addEventListener('click', function(e){ if(e.target===ov) despCerrarRegistro(); });
  document.addEventListener('keydown', _despRegTecla);
  renderDespRegistro(document.getElementById('despRegCuerpo'));
  setTimeout(function(){ var d=document.getElementById('despDescripcion'); if(d && window.matchMedia && window.matchMedia('(hover:hover)').matches) d.focus(); }, 300);
}

function _despRegTecla(e){
  if(e.key!=='Escape' || !_despReg.ov) return;
  // Si hay otra ventana encima (nueva categoría, confirmación, carga), Escape es para esa
  var m=document.getElementById('modalOverlay');
  if(m && !m.classList.contains('hidden')) return;
  var otras=Array.prototype.some.call(document.querySelectorAll('.modal-overlay'), function(o){ return o!==_despReg.ov && o.id!=='modalOverlay' && !o.classList.contains('closing') && (parseInt(o.style.zIndex,10)||0)>950; });
  if(otras) return;
  var ld=document.getElementById('loadingOverlay'); if(ld && !ld.classList.contains('hidden') && ld.offsetParent!==null) return;
  despCerrarRegistro();
}

// ¿Hay datos escritos o archivos agregados que se perderían al cerrar?
function _despRegConDatos(){
  var v=function(id){ var el=document.getElementById(id); return el ? String(el.value||'').trim() : ''; };
  var cat=v('despCategoria');
  return !!(v('despDescripcion') || v('despObservaciones') || (cat && cat!=='__nueva__') ||
    (window._despFotosDoc||[]).length || (window._despFotosReg||[]).length || (window._despVideos||[]).length || window._despPdf);
}

async function despCerrarRegistro(forzar){
  var ov=_despReg.ov; if(!ov) return;
  if(!forzar && _despRegConDatos()){
    var ok=await confirmSystem('Hay datos sin registrar en el formulario (descripción, fotos, videos o PDF). Si cierra la ventana, se perderán.',
      {titulo:'¿Cerrar sin registrar?', textoConfirmar:'Cerrar y descartar'});
    if(!ok || _despReg.ov!==ov) return;
  }
  document.removeEventListener('keydown', _despRegTecla);
  _despReg.ov=null;
  window._despFotosDoc=[]; window._despFotosReg=[]; window._despVideos=[]; window._despPdf=null;
  ov.classList.add('closing');
  setTimeout(function(){ if(ov.parentNode) ov.parentNode.removeChild(ov); }, 190);
}

function renderDespRegistro(container){
  if(!container) return despAbrirRegistro();
  window._despFotosDoc=[]; window._despFotosReg=[]; window._despVideos=[];
  var panelCarpeta = (currentUser.rol==='Administrador')
    ? '<details class="desp-reg-carpeta"><summary><i class="fa-brands fa-google-drive"></i> Carpeta de Drive para fotos y videos <small>Administrador</small></summary><div class="desp-reg-carpeta-cuerpo">' +
        '<p style="font-size:0.82em;color:var(--text-light);margin:4px 0 8px;">Pegue el <strong>ID</strong> (o la URL) de la carpeta de Drive donde se guardarán los archivos de Despachos. Déjelo vacío para que el sistema cree una automáticamente.</p>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">' +
          '<input type="text" class="form-input" id="despCarpetaId" placeholder="ID de la carpeta de Drive" style="flex:1;min-width:220px;">' +
          '<button class="btn btn-sm btn-primary" onclick="guardarCarpetaDespachos()">💾 Guardar carpeta</button>' +
        '</div>' +
        '<div id="despCarpetaInfo" style="font-size:0.82em;color:var(--text-light);margin-top:6px;"></div>' +
      '</div></details>'
    : '';
  container.innerHTML = panelCarpeta +
    '<div class="desp-reg-form">' +
    '<div class="form-grid">' +
      '<div class="form-group full-width"><label>Categoría</label><select class="form-input" id="despCategoria" onchange="despCatChange(\'despCategoria\')"><option value="">Seleccionar categoría...</option></select></div>' +
      '<div class="form-group full-width"><label>Descripción <span class="required">*</span></label><textarea class="form-input" id="despDescripcion" rows="2" placeholder="Descripción del despacho"></textarea></div>' +
      '<div class="form-group full-width"><label>Observaciones</label><textarea class="form-input" id="despObservaciones" rows="2" placeholder="Observaciones (opcional)"></textarea></div>' +
    '</div>' +
    '<div style="margin-top:10px;"><label style="font-size:0.9em;font-weight:600;">📄 Fotos de documentos (hasta 3)</label><div id="despFotosDocCont" style="margin-top:4px;"></div></div>' +
    '<div style="margin-top:12px;"><label style="font-size:0.9em;font-weight:600;">📷 Fotos de registro (hasta 5)</label><div id="despFotosRegCont" style="margin-top:4px;"></div></div>' +
    '<div style="margin-top:12px;"><label style="font-size:0.9em;font-weight:600;">🎥 Videos de registro (hasta 2)</label><div id="despVideosCont" style="margin-top:4px;"></div></div>' +
    '<div style="margin-top:14px;"><label style="font-size:0.9em;font-weight:600;">📑 Documento PDF <span style="font-weight:500;color:var(--text-light);">(opcional · 1 archivo · máx. ' + DESP_PDF_MAX_MB + ' MB)</span></label><div id="despPdfCont" style="margin-top:6px;"></div></div>' +
    '</div>';
  window._despPdf = null;
  _despRenderPdf();
  renderDespMedia();
  despPoblarCategorias('despCategoria','',true);
  if(currentUser.rol==='Administrador') cargarCarpetaDespachos();
}

// ---------- Categorías de Despachos ----------
function despPoblarCategorias(selId, selected, incluirNueva){
  var sel=document.getElementById(selId); if(!sel) return;
  google.script.run.withSuccessHandler(function(cats){
    cats=cats||[];
    var html='<option value="">'+(selId==='despFCategoria' ? 'Todas' : 'Seleccionar categoría...')+'</option>';
    var existe=false;
    cats.forEach(function(c){
      var sel2=(selected && c.nombre===selected);
      if(sel2) existe=true;
      html+='<option value="'+escapeHtml(c.nombre)+'"'+(sel2?' selected':'')+'>'+escapeHtml(c.nombre)+'</option>';
    });
    if(selected && !existe) html+='<option value="'+escapeHtml(selected)+'" selected>'+escapeHtml(selected)+'</option>';
    if(incluirNueva) html+='<option value="__nueva__">➕ Crear nueva categoría</option>';
    sel.innerHTML=html;
    sel.dataset.prev = selected || '';
    window._despCats = cats;
    if(selId==='despMasCategoria') _despMasBoton();
  }).withFailureHandler(function(){}).obtenerCategoriasDespachos();
}

function despCatChange(selId){
  var sel=document.getElementById(selId); if(!sel) return;
  if(sel.value==='__nueva__'){
    sel.value = sel.dataset.prev || '';
    despCrearCategoria(selId);
  } else {
    sel.dataset.prev = sel.value;
  }
}

function despCrearCategoria(selId){
  window._despCatTargetSel = selId;
  var formHtml='<div class="form-group"><label>Nombre de la nueva categoría <span class="required">*</span></label><input type="text" class="form-input" id="despNuevaCatNombre" placeholder="Ej: Documentos, Mercadería, Equipos"></div>'+
    '<div style="display:flex;gap:10px;margin-top:12px;"><button class="btn btn-primary" onclick="submitNuevaCategoriaDespacho()">➕ Crear</button><button class="btn btn-outline" onclick="closeModal()">Cancelar</button></div>';
  showModal('➕ Nueva categoría de Despacho', formHtml);
}

function submitNuevaCategoriaDespacho(){
  var nombre=document.getElementById('despNuevaCatNombre').value.trim();
  if(!nombre) return showToast('Escriba el nombre de la categoría','warning');
  showLoading('Creando categoría...');
  google.script.run.withSuccessHandler(function(r){
    hideLoading();
    if(!r||!r.success) return showToast((r&&r.message)||'No se pudo crear','error');
    showToast(r.message,'success');
    closeModal();
    var selId=window._despCatTargetSel||'despCategoria';
    despPoblarCategorias(selId, r.nombre, (selId==='despCategoria' || selId==='despMasCategoria'));
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message,'error'); })
    .registrarCategoriaDespacho(nombre, currentUser.usuario);
}

// ---------- Carpeta de Drive (Administrador) ----------
function cargarCarpetaDespachos(){
  var inp=document.getElementById('despCarpetaId'); var info=document.getElementById('despCarpetaInfo');
  if(!inp) return;
  google.script.run.withSuccessHandler(function(r){
    if(!r) return;
    inp.value = r.id || '';
    _despMostrarInfoCarpeta(r);
  }).withFailureHandler(function(){}).obtenerConfigCarpetaDespachos();
}

function _despMostrarInfoCarpeta(r){
  var info=document.getElementById('despCarpetaInfo'); if(!info) return;
  if(!r.id){ info.innerHTML='Sin carpeta fija: se creará una automáticamente al registrar.'; return; }
  if(r.accesible){
    info.innerHTML='Carpeta actual: <strong>'+escapeHtml(r.nombre||'')+'</strong>'+(r.url?(' · <a href="'+r.url+'" target="_blank">Abrir en Drive</a>'):'');
  } else {
    info.innerHTML='<span style="color:#d32f2f;">⚠️ La carpeta configurada no es accesible. Verifique el ID y los permisos.</span>';
  }
}

function guardarCarpetaDespachos(){
  var inp=document.getElementById('despCarpetaId'); if(!inp) return;
  var val=inp.value.trim();
  showLoading('Guardando carpeta...');
  google.script.run.withSuccessHandler(function(r){
    hideLoading();
    showToast((r&&r.message)||'Listo',(r&&r.success)?'success':'error');
    if(r&&r.success){ inp.value=r.id||''; _despMostrarInfoCarpeta(r); }
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message,'error'); })
    .guardarCarpetaDespachosId(val, currentUser.rol);
}

// Máximo de archivos por tipo (igual que en el servidor: DESP_MEDIA_TIPOS).
var DESP_MEDIA_MAX = {doc:3, reg:5, vid:2};

function renderDespMedia(){
  _despRenderGrupo('despFotosDocCont', window._despFotosDoc, DESP_MEDIA_MAX.doc, 'doc', false);
  _despRenderGrupo('despFotosRegCont', window._despFotosReg, DESP_MEDIA_MAX.reg, 'reg', false);
  _despRenderGrupo('despVideosCont', window._despVideos, DESP_MEDIA_MAX.vid, 'vid', true);
}

function _despRenderGrupo(contId, arr, max, key, esVideo){
  var cont=document.getElementById(contId); if(!cont) return;
  var prev=arr.map(function(item, idx){
    var media = esVideo
      ? '<video src="'+item+'" style="height:70px;width:92px;object-fit:cover;border:1px solid #ccc;border-radius:4px;background:#000;" muted></video>'
      : '<img src="'+item+'" style="height:70px;width:92px;object-fit:cover;border:1px solid #ccc;border-radius:4px;">';
    return '<div style="position:relative;display:inline-block;margin:3px;">'+media+
      '<button onclick="despQuitarMedia(\''+key+'\','+idx+')" style="position:absolute;top:-6px;right:-6px;background:#d32f2f;color:#fff;border:none;border-radius:50%;width:18px;height:18px;cursor:pointer;font-size:11px;line-height:1;">×</button></div>';
  }).join('');
  var botones='';
  if(arr.length<max){
    var accept = esVideo ? 'video/*' : 'image/*';
    var multiple = esVideo ? '' : 'multiple';
    botones =
      ' <input type="file" accept="'+accept+'" capture="environment" style="display:none;" id="despCam_'+key+'" onchange="despAddMedia(\''+key+'\',this,'+max+','+esVideo+')">' +
      '<input type="file" accept="'+accept+'" '+multiple+' style="display:none;" id="despGal_'+key+'" onchange="despAddMedia(\''+key+'\',this,'+max+','+esVideo+')">' +
      '<button class="btn btn-sm btn-primary" onclick="document.getElementById(\'despCam_'+key+'\').click()">'+(esVideo?'🎥 Grabar':'📷 Tomar foto')+'</button> ' +
      '<button class="btn btn-sm btn-outline" onclick="document.getElementById(\'despGal_'+key+'\').click()">'+(esVideo?'📁 Elegir video':'🖼️ Galería')+'</button>';
  } else {
    botones = ' <span style="font-size:0.8em;color:var(--text-light);">(máximo alcanzado)</span>';
  }
  cont.innerHTML = prev + botones;
}

function _despArr(key){ return key==='doc'?window._despFotosDoc:(key==='reg'?window._despFotosReg:window._despVideos); }

function despAddMedia(key, input, max, esVideo){
  var files=Array.prototype.slice.call(input.files||[]);
  var arr=_despArr(key);
  var disp=max-arr.length;
  if(files.length>disp) showToast('Máximo '+max+(esVideo?' videos':' fotos'),'warning');
  files.slice(0, Math.max(0,disp)).forEach(function(file){
    if(esVideo){
      if(!/^video\//.test(file.type)){ showToast('Debe ser un video','warning'); return; }
      if(file.size > DESP_MAX_VIDEO_MB*1024*1024){ showToast('El video supera '+DESP_MAX_VIDEO_MB+' MB. Use uno más corto.','warning'); return; }
    } else {
      if(!/^image\//.test(file.type)) return;
    }
    var reader=new FileReader();
    reader.onload=function(e){ arr.push(e.target.result); renderDespMedia(); };
    reader.readAsDataURL(file);
  });
  input.value='';
}

function despQuitarMedia(key, idx){ _despArr(key).splice(idx,1); renderDespMedia(); }

function submitDespacho(){
  var descripcion=document.getElementById('despDescripcion').value.trim();
  if(!descripcion) return showToast('La descripción es obligatoria','warning');
  var catEl=document.getElementById('despCategoria');
  var categoria=(catEl && catEl.value!=='__nueva__') ? catEl.value : '';
  var datos={
    descripcion: descripcion,
    categoria: categoria,
    observaciones: document.getElementById('despObservaciones').value.trim(),
    fotosDoc: (window._despFotosDoc||[]).slice(0,3),
    fotosRegistro: (window._despFotosReg||[]).slice(0,5),
    videos: (window._despVideos||[]).slice(0,2)
  };
  var pdfPendiente = window._despPdf;
  var clavePdf = '';
  if(pdfPendiente){
    var cl=_despLeerClave('despPdfClave');
    if(cl.error) return showToast(cl.error,'warning');
    clavePdf=cl.valor;
  }
  showLoading('Registrando despacho...');
  google.script.run.withSuccessHandler(function(r){
    hideLoading();
    if(!r||!r.success) return showToast((r&&r.message)||'No se pudo registrar','error');
    window._despFotosDoc=[]; window._despFotosReg=[]; window._despVideos=[]; window._despPdf=null; window._despPdfClave=''; window._despPdfClaveModo='auto';
    despCerrarRegistro(true);
    if(!pdfPendiente){ showToast(r.message,'success'); showDespTab('historial'); return; }
    // El PDF se sube en una segunda llamada: si falla, el despacho ya quedó registrado.
    showLoading('Subiendo el PDF y generando el código QR...');
    google.script.run.withSuccessHandler(function(p){
      hideLoading();
      showDespTab('historial');
      if(p && p.claveEnUso){
        showToast('Despacho registrado. '+p.message,'warning');
        _despModalAdjuntar(r.id, pdfPendiente, p.message);
        return;
      }
      if(!p||!p.success){
        showToast('Despacho registrado, pero el PDF no se pudo subir: '+((p&&p.message)||'error desconocido')+' Puede adjuntarlo desde «Detalle».','warning');
        return;
      }
      despMostrarQR({id:r.id, descripcion:datos.descripcion, categoria:datos.categoria, fecha:_despHoy(), pdf:p.pdf},
        {titulo:'✅ Despacho registrado con su código QR', aviso:p.aviso, claveGenerada:p.claveGenerada});
    }).withFailureHandler(function(e){
      hideLoading(); showDespTab('historial');
      showToast('Despacho registrado, pero el PDF no se pudo subir ('+e.message+'). Puede adjuntarlo desde «Detalle».','warning');
    }).subirPdfDespacho(r.id, {nombre:pdfPendiente.nombre, dataUrl:pdfPendiente.dataUrl, clave:clavePdf}, currentUser.usuario);
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message,'error'); })
    .registrarDespacho(datos, currentUser.usuario);
}

// ---------- Historial ----------
// ---------- Historial ----------
// · Rango de fechas por defecto: el día actual (atajos Hoy / 7 días / Este mes / Todo).
// · Vista «Fichas» o «Lista» (se recuerda en este navegador).
// · Se actualiza solo: cada 15 s consulta una "versión" liviana del servidor y recarga la
//   lista únicamente si alguien registró, editó, agregó archivos o eliminó un despacho.
var DESP_AUTO_SEG = 15;
var _despAuto = {timer:null, ver:null, ocupado:false, ticks:0, hora:null};
var _despHistFirma = '', _despHistIds = null, _despBuscarT = null;

function _despHoyISO(desplazDias){
  var d=new Date(); if(desplazDias) d.setDate(d.getDate()+desplazDias);
  return d.getFullYear()+'-'+('0'+(d.getMonth()+1)).slice(-2)+'-'+('0'+d.getDate()).slice(-2);
}
function _despVista(){ try{ return localStorage.getItem('despVista')==='lista' ? 'lista' : 'fichas'; }catch(e){ return 'fichas'; } }

function renderDespHistorial(container){
  var hoy=_despHoyISO();
  var vista=_despVista();
  _despHistFirma=''; _despHistIds=null;
  container.innerHTML =
    '<div class="card"><div class="card-header desp-hist-cab"><h3>📋 Historial de Despachos</h3>' +
      '<div class="desp-hist-herr">' +
      '<button type="button" class="btn btn-sm btn-primary desp-qr-masivo-btn" onclick="despImprimirQRMasivo()" title="PDF con los códigos QR de los despachos mostrados (12 por hoja)"><i class="fa-solid fa-print"></i> <span>Imprimir QR masivo</span></button>' +
      '<div class="desp-vista-sw" role="group" aria-label="Tipo de vista">' +
        '<button type="button" data-vista="fichas" class="'+(vista==='fichas'?'activo':'')+'" onclick="despCambiarVista(\'fichas\')" title="Vista de fichas"><i class="fa-solid fa-table-cells-large"></i><span>Fichas</span></button>' +
        '<button type="button" data-vista="lista" class="'+(vista==='lista'?'activo':'')+'" onclick="despCambiarVista(\'lista\')" title="Vista de lista"><i class="fa-solid fa-list"></i><span>Lista</span></button>' +
      '</div></div></div><div class="card-body">' +
    '<div class="desp-filtros">' +
      '<div class="desp-f-buscar"><label>Buscar</label><input type="text" class="form-input" id="despFTexto" placeholder="Descripción, observación, usuario..." oninput="despBuscarDiferido()"></div>' +
      '<div class="desp-f-cat"><label>Categoría</label><select class="form-input" id="despFCategoria" onchange="cargarDespHistorial()"><option value="">Todas</option></select></div>' +
      '<div class="desp-f-fecha"><label>Desde</label><input type="date" class="form-input" id="despFDesde" value="'+hoy+'" onchange="cargarDespHistorial()"></div>' +
      '<div class="desp-f-fecha"><label>Hasta</label><input type="date" class="form-input" id="despFHasta" value="'+hoy+'" onchange="cargarDespHistorial()"></div>' +
      '<button class="btn btn-sm btn-outline" onclick="despLimpiarFiltros()">🧹 Limpiar</button>' +
    '</div>' +
    '<div class="desp-rangos" id="despRangos">' +
      '<button type="button" data-r="hoy" onclick="despRango(\'hoy\')">Hoy</button>' +
      '<button type="button" data-r="7" onclick="despRango(\'7\')">Últimos 7 días</button>' +
      '<button type="button" data-r="mes" onclick="despRango(\'mes\')">Este mes</button>' +
      '<button type="button" data-r="todo" onclick="despRango(\'todo\')">Todo</button>' +
    '</div>' +
    '<div class="desp-hist-resumen" id="despHistResumen"></div>' +
    '<div id="despHistCont"><div class="empty-state"><div class="loader loader-dark"></div></div></div>' +
    '</div></div>';
  despPoblarCategorias('despFCategoria','',false);
  _despMarcarRango();
  cargarDespHistorial();
  _despAutoIniciar();
}

function despBuscarDiferido(){
  clearTimeout(_despBuscarT);
  _despBuscarT=setTimeout(cargarDespHistorial, 300);
}

function despCambiarVista(v){
  try{ localStorage.setItem('despVista', v); }catch(e){}
  document.querySelectorAll('.desp-vista-sw button').forEach(function(b){ b.classList.toggle('activo', b.getAttribute('data-vista')===v); });
  _despHistFirma='';
  _despPintarHistorial(window._despHist||[], false);
}

function despRango(r){
  var d=document.getElementById('despFDesde'), h=document.getElementById('despFHasta'); if(!d||!h) return;
  var hoy=_despHoyISO();
  if(r==='hoy'){ d.value=hoy; h.value=hoy; }
  else if(r==='7'){ d.value=_despHoyISO(-6); h.value=hoy; }
  else if(r==='mes'){ d.value=hoy.slice(0,8)+'01'; h.value=hoy; }
  else { d.value=''; h.value=''; }
  cargarDespHistorial();
}

// Resalta el atajo que coincide con las fechas elegidas
function _despMarcarRango(){
  var d=(document.getElementById('despFDesde')||{}).value||'', h=(document.getElementById('despFHasta')||{}).value||'';
  var hoy=_despHoyISO(), act='';
  if(!d && !h) act='todo';
  else if(h===hoy && d===hoy) act='hoy';
  else if(h===hoy && d===_despHoyISO(-6)) act='7';
  else if(h===hoy && d===hoy.slice(0,8)+'01') act='mes';
  document.querySelectorAll('#despRangos button').forEach(function(b){ b.classList.toggle('activo', b.getAttribute('data-r')===act); });
  return act;
}

function despLimpiarFiltros(){
  ['despFTexto','despFCategoria'].forEach(function(id){ var el=document.getElementById(id); if(el) el.value=''; });
  var hoy=_despHoyISO();
  var d=document.getElementById('despFDesde'), h=document.getElementById('despFHasta');
  if(d) d.value=hoy; if(h) h.value=hoy;
  cargarDespHistorial();
}

// opts.silencioso: actualización automática (sin indicador de carga)
function cargarDespHistorial(opts){
  opts=opts||{};
  var cont=document.getElementById('despHistCont'); if(!cont) return;
  var txt=document.getElementById('despFTexto');
  var cat=document.getElementById('despFCategoria');
  var desde=document.getElementById('despFDesde');
  var hasta=document.getElementById('despFHasta');
  var rango=_despMarcarRango();
  var filtros={ texto: txt?txt.value:'', categoria: cat?cat.value:'', desde: desde?desde.value:'', hasta: hasta?hasta.value:'' };
  var clave=JSON.stringify(filtros);
  if(!opts.silencioso && cont.getAttribute('data-filtros')!==clave){
    cont.setAttribute('data-filtros', clave); _despHistIds=null;
    if(cont.querySelector('.desp-hist-item')) cont.classList.add('desp-hist-cargando');
  }
  rpcLista(); google.script.run.withSuccessHandler(function(lista){
    // Respuesta de una búsqueda anterior: se descarta
    if(cont.getAttribute('data-filtros')!==clave && !opts.silencioso) return;
    if(opts.silencioso && cont.getAttribute('data-filtros') && cont.getAttribute('data-filtros')!==clave) return;
    cont.classList.remove('desp-hist-cargando');
    window._despHist=lista||[];
    _despAuto.hora=new Date();
    if(opts.silencioso) window._moSilencioHasta=Date.now()+120;   // actualización automática: sin animaciones de entrada
    _despPintarHistorial(window._despHist, true, rango);
  }).withFailureHandler(function(e){
    cont.classList.remove('desp-hist-cargando');
    if(opts.silencioso && window._despHist) return;   // sin conexión: se mantiene lo que se ve
    cont.innerHTML='<div class="empty-state"><div class="empty-icon">⚠️</div><p>Error: '+escapeHtml(e.message||String(e))+'</p></div>';
  }).obtenerDespachos(filtros);
}

function _despPintarHistorial(lista, marcarNuevos, rango){
  var cont=document.getElementById('despHistCont'); if(!cont) return;
  var vista=_despVista();
  rango = rango || _despMarcarRango();
  _despPintarResumen(lista.length, rango);
  var firma=vista+'|'+JSON.stringify(lista);
  if(firma===_despHistFirma) return;   // nada cambió: no se repinta (sin parpadeos)
  _despHistFirma=firma;
  // Registros que aparecieron desde la última vez (solo en actualizaciones, no al filtrar)
  var previos=_despHistIds, nuevos={};
  if(marcarNuevos && previos) lista.forEach(function(r){ if(!previos[r.id]) nuevos[r.id]=1; });
  _despHistIds={}; lista.forEach(function(r){ _despHistIds[r.id]=1; });

  if(!lista.length){
    var hoySolo=(rango==='hoy');
    cont.innerHTML='<div class="empty-state"><div class="empty-icon">🚚</div><p>'+
      (hoySolo ? 'Aún no hay despachos registrados hoy.' : 'No hay despachos que coincidan con los filtros.')+'</p>'+
      (rango!=='todo' ? '<button class="btn btn-sm btn-outline" onclick="despRango(\'todo\')">Ver todos los despachos</button>' : '')+'</div>';
    return;
  }
  cont.innerHTML = (vista==='lista') ? _despHtmlLista(lista, nuevos) : _despHtmlFichas(lista, nuevos);
  _despVigilarAncho();
}

// Vista Lista compacta (fecha · descripción · acciones) según el ANCHO REAL disponible para la
// lista, no el de la pantalla: así funciona igual en celulares, celulares en horizontal, tablets
// con el menú lateral abierto o el sistema dentro de otra página.
var DESP_LISTA_COMPACTA_PX = 720, _despRO = null, _despROTimer = null;
function _despListaCompacta(){
  var c=document.getElementById('despHistCont');
  var w=c ? c.clientWidth : 0;
  return w>0 ? w<DESP_LISTA_COMPACTA_PX : window.innerWidth<=760;
}
function _despAjustarLista(){
  var wrap=document.querySelector('#despHistCont .desp-lista-wrap'); if(!wrap) return;
  var compacta=_despListaCompacta();
  if(wrap.classList.contains('dl-compacta')!==compacta) wrap.classList.toggle('dl-compacta', compacta);
}
function _despVigilarAncho(){
  var c=document.getElementById('despHistCont'); if(!c) return;
  if(window.ResizeObserver){
    if(!_despRO) _despRO=new ResizeObserver(function(){ clearTimeout(_despROTimer); _despROTimer=setTimeout(_despAjustarLista, 60); });
    _despRO.disconnect(); _despRO.observe(c);
  } else if(!window._despResizeOk){
    window._despResizeOk=true;
    window.addEventListener('resize', function(){ clearTimeout(_despROTimer); _despROTimer=setTimeout(_despAjustarLista, 120); });
    window.addEventListener('orientationchange', function(){ setTimeout(_despAjustarLista, 250); });
  }
}

function _despPintarResumen(n, rango){
  var el=document.getElementById('despHistResumen'); if(!el) return;
  var txtRango={hoy:'hoy', '7':'en los últimos 7 días', mes:'este mes', todo:'en total'}[rango] || 'en el rango elegido';
  var h=_despAuto.hora;
  var hora=h ? h.toLocaleTimeString('es-PE',{hour:'2-digit',minute:'2-digit'}) : '';
  el.innerHTML='<span><strong>'+n+'</strong> '+(n===1?'despacho':'despachos')+' '+txtRango+'</span>'+
    '<span class="desp-vivo" title="La lista se actualiza sola cada '+DESP_AUTO_SEG+' segundos"><i></i>Actualización automática'+(hora?' · '+hora:'')+'</span>';
}

function _despBotonesAcciones(r, compacto){
  var puedeAgregar=(r.nFotosDoc<DESP_MEDIA_MAX.doc || r.nFotosReg<DESP_MEDIA_MAX.reg || r.nVideos<DESP_MEDIA_MAX.vid);
  var b=function(clase, onclick, icono, texto, titulo){
    return '<button class="btn btn-sm '+clase+'" onclick="'+onclick+'" title="'+titulo+'" aria-label="'+titulo+'">'+icono+(compacto?'':' '+texto)+'</button>';
  };
  var id="'"+r.id+"'";
  return b('btn-outline','despVerDetalle('+id+')','<i class="fa-solid fa-eye"></i>','Detalle','Ver detalle') +
    (puedeAgregar ? b('btn-outline','despVerDetalle('+id+',{irA:\'media\'})','<i class="fa-solid fa-photo-film"></i>','Agregar','Agregar fotos o videos') : '') +
    (r.qrUrl ? b('btn-outline','despQRDesdeLista('+id+')','<i class="fa-solid fa-qrcode"></i>','QR','Código QR del PDF') : '') +
    ((r.tienePdf && r.pdfProtegido && _despPuedeVerClave(r)) ? b('btn-outline desp-verclave-btn','despVerClavePdf('+id+')','<i class="fa-solid fa-key"></i>','Ver clave','Ver la clave del PDF') : '') +
    (hasAction('editar') ? b('btn-outline','despEditar('+id+')','<i class="fa-solid fa-pen"></i>','Editar','Editar') : '') +
    (currentUser.rol==='Administrador' ? b('btn-danger','despEliminar('+id+')','<i class="fa-solid fa-trash"></i>','Eliminar','Eliminar') : '');
}

function _despHtmlArchivos(r){
  return (r.tieneFicha ? '<span class="desp-ficha-tag" title="Registrado por carga masiva"><i class="fa-solid fa-file-excel"></i> Carga masiva</span>' : '')+
    '<span class="desp-arch" title="Fotos de documentos">📄 '+r.nFotosDoc+'</span>'+
    '<span class="desp-arch" title="Fotos de registro">📷 '+r.nFotosReg+'</span>'+
    '<span class="desp-arch" title="Videos">🎥 '+r.nVideos+'</span>'+
    (r.tienePdf ? '<span class="desp-pdf-tag"><i class="fa-solid fa-file-pdf"></i> PDF'+(r.pdfProtegido?' <i class="fa-solid fa-lock" title="Protegido con clave"></i>':'')+'</span>' : '');
}

function _despHtmlFichas(lista, nuevos){
  return '<div class="desp-fichas">' + lista.map(function(r){
    var desc=escapeHtml(r.descripcion||'');
    if(desc.length>120) desc=desc.substring(0,120)+'…';
    var mods=(r.modificadoPor?(' · ✏️ '+escapeHtml(r.modificadoPor)):'');
    var catBadge=(r.categoria?'<span class="badge badge-info" style="margin-bottom:6px;display:inline-block;">🏷️ '+escapeHtml(r.categoria)+'</span><br>':'');
    return '<div class="desp-ficha desp-hist-item'+(nuevos[r.id]?' desp-nuevo':'')+'" data-id="'+escapeHtml(r.id)+'">' +
      (nuevos[r.id]?'<span class="desp-nuevo-tag">Nuevo</span>':'') + catBadge +
      '<div style="font-weight:600;margin-bottom:6px;">'+desc+'</div>' +
      (r.carga ? '<div class="desp-carga-linea">'+[r.carga.distrito?'<span><i class="fa-solid fa-location-dot"></i> '+escapeHtml(r.carga.distrito)+'</span>':'',
          r.carga.modoEntrega?'<span><i class="fa-solid fa-truck-fast"></i> '+escapeHtml(r.carga.modoEntrega)+'</span>':'',
          (typeof r.carga.importe==='number')?'<span class="imp">'+escapeHtml(_despMoneda(r.carga.importe))+'</span>':''].join('')+'</div>' : '') +
      '<div class="desp-ficha-meta">' + _despHtmlArchivos(r) +
        '<br>'+escapeHtml(r.fecha||'')+' '+escapeHtml(r.hora||'')+' · '+escapeHtml(r.nombreUsuario||'')+mods +
      '</div>' +
      '<div class="desp-ficha-acc">' + _despBotonesAcciones(r, false) + '</div>' +
    '</div>';
  }).join('') + '</div>';
}

function _despHtmlLista(lista, nuevos){
  var filas=lista.map(function(r){
    var desc=escapeHtml(r.descripcion||'');
    return '<tr class="desp-hist-item'+(nuevos[r.id]?' desp-nuevo':'')+'" data-id="'+escapeHtml(r.id)+'">' +
      '<td class="dl-fecha" data-label="Fecha"><strong>'+escapeHtml(r.fecha||'')+'</strong><span>'+escapeHtml(r.hora||'')+'</span></td>' +
      '<td class="dl-desc" data-label="Despacho">' +
        '<a href="javascript:void(0)" onclick="despVerDetalle(\''+r.id+'\')" class="dl-titulo">'+desc+'</a>' +
        (nuevos[r.id]?' <span class="desp-nuevo-tag">Nuevo</span>':'') +
        (r.categoria?'<span class="dl-cat">🏷️ '+escapeHtml(r.categoria)+'</span>':'') +
      '</td>' +
      '<td class="dl-arch" data-label="Archivos">'+_despHtmlArchivos(r)+'</td>' +
      '<td class="dl-usr" data-label="Registró">'+escapeHtml(r.nombreUsuario||'')+(r.modificadoPor?'<span>✏️ '+escapeHtml(r.modificadoPor)+'</span>':'')+'</td>' +
      '<td class="dl-acc" data-label="">'+_despBotonesAcciones(r, true)+'</td>' +
    '</tr>';
  }).join('');
  return '<div class="desp-lista-wrap'+(_despListaCompacta()?' dl-compacta':'')+'"><table class="desp-lista"><thead><tr>' +
    '<th>Fecha</th><th>Despacho</th><th>Archivos</th><th>Registró</th><th class="dl-acc">Acciones</th>' +
    '</tr></thead><tbody>'+filas+'</tbody></table></div>';
}

// ---------- Actualización automática ----------
function _despAutoIniciar(){
  _despAutoDetener();
  _despAuto.ver=null; _despAuto.ticks=0;
  _despAutoTick();   // toma la versión actual como punto de partida
  _despAuto.timer=setInterval(_despAutoTick, DESP_AUTO_SEG*1000);
}
function _despAutoDetener(){ if(_despAuto.timer) clearInterval(_despAuto.timer); _despAuto.timer=null; _despAuto.ocupado=false; }
function _despAutoTick(){
  if(!document.getElementById('despHistCont') || !currentUser){ _despAutoDetener(); return; }
  if(document.hidden || _despAuto.ocupado) return;
  _despAuto.ocupado=true; _despAuto.ticks++;
  google.script.run.withSuccessHandler(function(v){
    _despAuto.ocupado=false;
    if(!document.getElementById('despHistCont')) return _despAutoDetener();
    var antes=_despAuto.ver; _despAuto.ver=v||antes;
    // Cambió la versión → recargar. Además, cada ~2 min se revisa igual (por si se editó la hoja a mano).
    if((antes!==null && v && v!==antes) || _despAuto.ticks%8===0) cargarDespHistorial({silencioso:true});
    else if(_despHistFirma){ _despAuto.hora=new Date(); _despPintarResumen((window._despHist||[]).length, _despMarcarRango()); }
  }).withFailureHandler(function(){ _despAuto.ocupado=false; }).verificarVersionDespachos();
}
// Al volver a la pestaña del navegador, revisar de inmediato
document.addEventListener('visibilitychange', function(){
  if(!document.hidden && _despAuto.timer && document.getElementById('despHistCont')) _despAutoTick();
});

function despVerDetalle(id, opts){
  opts=opts||{};
  showLoading('Cargando detalle...');
  google.script.run.withSuccessHandler(function(r){
    hideLoading();
    if(!r||!r.success) return showToast((r&&r.message)||'No encontrado','error');
    window._despDetalleActual = id;
    function quien(f){ return f.operario ? '<figcaption class="desp-thumb-op" title="Cargada por '+escapeHtml(f.operario)+(f.fecha?' el '+escapeHtml(f.fecha)+' '+escapeHtml(f.hora||''):'')+'"><i class="fa-solid fa-user-gear"></i> '+escapeHtml(f.operario)+(f.fecha?'<small>'+escapeHtml(f.fecha)+' '+escapeHtml(f.hora||'')+'</small>':'')+'</figcaption>' : ''; }
    function thumbs(arr){ return (arr||[]).map(function(f){ return '<figure class="desp-thumb"><a href="'+f.open+'" target="_blank" title="Abrir en Drive"><img src="'+f.view+'" referrerpolicy="no-referrer" onerror="this.onerror=null;this.src=\'https://drive.google.com/thumbnail?id='+f.id+'\'" alt=""></a>'+quien(f)+'</figure>'; }).join('') || '<span style="color:var(--text-light);">—</span>'; }
    var vids=(r.videos||[]).map(function(v){ return '<figure class="desp-thumb desp-thumb-vid"><iframe src="'+v.preview+'" allow="autoplay"></iframe><a href="'+v.open+'" target="_blank" style="font-size:0.8em;">Abrir video en Drive</a>'+quien(v)+'</figure>'; }).join('') || '<span style="color:var(--text-light);">—</span>';
    var logHtml=(r.observacionesLog||[]).map(function(o){
      return '<div style="border-left:3px solid var(--primary-soft-border);padding:4px 10px;margin-bottom:6px;background:var(--primary-softer);border-radius:0 6px 6px 0;">' +
        escapeHtml(o.texto)+'<br><span style="font-size:0.78em;color:var(--text-light);">'+escapeHtml(o.nombreUsuario||'')+' · '+escapeHtml(o.fecha||'')+' '+escapeHtml(o.hora||'')+'</span></div>';
    }).join('') || '<span style="color:var(--text-light);font-size:0.85em;">Sin observaciones adicionales.</span>';

    var html = '<div style="font-size:0.9em;line-height:1.7;">' +
      '<div style="background:var(--primary-softer);border-radius:8px;padding:10px 12px;margin-bottom:12px;border:1px solid var(--primary-soft-border);">' +
        (r.categoria?('<strong>Categoría:</strong> '+escapeHtml(r.categoria)+'<br>'):'')+
        '<strong>Descripción:</strong> '+escapeHtml(r.descripcion||'-')+
        (r.observaciones?('<br><strong>Observaciones:</strong> '+escapeHtml(r.observaciones)):'')+
        '<br><span style="font-size:0.82em;color:var(--text-light);">'+escapeHtml(r.fecha||'')+' '+escapeHtml(r.hora||'')+' · Registró: '+escapeHtml(r.nombreUsuario||'')+(r.modificadoPor?(' · Modificó: '+escapeHtml(r.modificadoPor)):'')+'</span>' +
      '</div>' +
      _despHtmlFichaDetalle(r) +
      _despHtmlPdfDetalle(r) +
      '<div id="despMediaDet">' +
        '<div id="despOperarioBox" class="desp-oper"></div>' +
        _despHtmlSeccionMedia(r, 'doc', thumbs(r.fotosDoc)) +
        _despHtmlSeccionMedia(r, 'reg', thumbs(r.fotosRegistro)) +
        _despHtmlSeccionMedia(r, 'vid', vids) +
      '</div>' +
      '<div style="margin-bottom:6px;"><strong>🗒️ Observaciones adicionales</strong></div>'+logHtml +
      '<div style="margin-top:10px;display:flex;gap:6px;flex-wrap:wrap;align-items:flex-start;">' +
        '<textarea class="form-input" id="despNuevaObs" rows="2" placeholder="Agregar una observación..." style="flex:1;min-width:200px;"></textarea>' +
        '<button class="btn btn-sm btn-primary" onclick="despAgregarObs(\''+r.id+'\')">➕ Agregar</button>' +
      '</div>' +
      '<div style="display:flex;gap:10px;margin-top:14px;flex-wrap:wrap;">' +
        (hasAction('editar') ? '<button class="btn btn-outline" onclick="despEditar(\''+r.id+'\')">✏️ Editar despacho</button>' : '') +
        '<button class="btn btn-outline" onclick="closeModal()">Cerrar</button>' +
      '</div></div>';
    // Archivos elegidos y aún no subidos: se conservan al refrescar el mismo despacho.
    var mismo = (window._despAdd && window._despAdd.id===r.id && opts.conservar);
    var antes = mismo ? window._despAdd.pend : null;
    window._despAdd = {id:r.id, subiendo:false, operario: mismo ? window._despAdd.operario : null, pidiendo:false,
      n:{doc:(r.fotosDoc||[]).length, reg:(r.fotosRegistro||[]).length, vid:(r.videos||[]).length},
      pend:antes || {doc:[], reg:[], vid:[]}};
    showModal('👁️ Detalle del Despacho', html);
    _despRenderOperario();
    ['doc','reg','vid'].forEach(_despRenderAgregar);
    if(opts.irA==='media' && !window._despAdd.operario) despIniciarAgregarFotos();
    if(opts.irA){
      var destino=document.getElementById(opts.irA==='media' ? 'despMediaDet' : 'despSec_'+opts.irA);
      if(destino) setTimeout(function(){ destino.scrollIntoView({block:'start', behavior:'smooth'}); }, 120);
    }
    window._despDetalle = r;
    if(r.pdf && r.pdf.existe) _despPintarQR('despQrDet', _despUrlQrDe(r.pdf), 132);
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message,'error'); })
    .obtenerDespachoDetalle(id);
}

// ---------- Operario que carga las fotos (botón «Agregar fotos» del Detalle) ----------
function _despOperariosRecientes(){ try{ var a=JSON.parse(localStorage.getItem('despOperarios')||'[]'); return Array.isArray(a)?a.slice(0,6):[]; }catch(e){ return []; } }
function _despGuardarOperario(n){
  try{ var a=_despOperariosRecientes().filter(function(x){ return x.toLowerCase()!==n.toLowerCase(); }); a.unshift(n); localStorage.setItem('despOperarios', JSON.stringify(a.slice(0,6))); }catch(e){}
}
function _despTodoLleno(){ var st=window._despAdd; return !!st && ['doc','reg','vid'].every(function(k){ return st.n[k]>=DESP_MEDIA_MAX[k]; }); }

function _despRenderOperario(){
  var st=window._despAdd, box=document.getElementById('despOperarioBox'); if(!st || !box) return;
  if(st.operario){
    box.className='desp-oper activo';
    box.innerHTML='<div class="dop-txt"><i class="fa-solid fa-user-gear"></i><span>Cargando fotos como <b>'+escapeHtml(st.operario)+'</b><small>Cada foto o video que suba quedará registrado con este nombre.</small></span></div>'+
      '<div class="dop-acc"><button type="button" class="btn btn-sm btn-outline" onclick="despCambiarOperario()"><i class="fa-solid fa-pen"></i> Cambiar</button>'+
      '<button type="button" class="btn btn-sm btn-outline" onclick="despTerminarAgregarFotos()"><i class="fa-solid fa-check"></i> Terminar</button></div>';
    return;
  }
  if(st.pidiendo){
    var rec=_despOperariosRecientes();
    box.className='desp-oper pidiendo';
    box.innerHTML='<label for="despOperarioNombre"><i class="fa-solid fa-user-gear"></i> Nombre del operario que carga las fotos <span class="required">*</span></label>'+
      '<div class="dop-form"><input type="text" class="form-input" id="despOperarioNombre" maxlength="80" autocomplete="name" placeholder="Ej.: Juan Pérez" onkeydown="if(event.key===\'Enter\'){event.preventDefault();despConfirmarOperario();}">'+
      '<button type="button" class="btn btn-primary" onclick="despConfirmarOperario()"><i class="fa-solid fa-arrow-right"></i> Continuar</button>'+
      '<button type="button" class="btn btn-outline" onclick="despCancelarOperario()">Cancelar</button></div>'+
      (rec.length?'<div class="dop-rec"><span>Recientes:</span>'+rec.map(function(n){ return '<button type="button" onclick="despUsarOperario(this.textContent)">'+escapeHtml(n)+'</button>'; }).join('')+'</div>':'')+
      '<div class="dop-err" id="despOperarioErr" hidden></div>';
    setTimeout(function(){ var i=document.getElementById('despOperarioNombre'); if(i) i.focus(); }, 60);
    return;
  }
  var lleno=_despTodoLleno();
  box.className='desp-oper';
  box.innerHTML='<button type="button" class="btn btn-primary" onclick="despIniciarAgregarFotos()"'+(lleno?' disabled':'')+'><i class="fa-solid fa-camera"></i> Agregar fotos</button>'+
    '<small>'+(lleno?'Ya se alcanzó el máximo de fotos y videos de este despacho.':'Se pedirá el nombre del operario: quedará registrado en cada foto que cargue.')+'</small>';
}
function despIniciarAgregarFotos(){
  var st=window._despAdd; if(!st) return;
  if(_despTodoLleno()) return showToast('Este despacho ya tiene el máximo de fotos y videos','warning');
  st.pidiendo=true; _despRenderOperario();
  var box=document.getElementById('despMediaDet'); if(box) setTimeout(function(){ box.scrollIntoView({block:'start', behavior:'smooth'}); }, 80);
}
function despUsarOperario(n){ var i=document.getElementById('despOperarioNombre'); if(i){ i.value=n; } despConfirmarOperario(); }
function despConfirmarOperario(){
  var st=window._despAdd; if(!st) return;
  var i=document.getElementById('despOperarioNombre'), v=String(i?i.value:'').replace(/\s+/g,' ').trim();
  var err=document.getElementById('despOperarioErr');
  if(v.length<3){ if(err){ err.hidden=false; err.textContent='Escriba el nombre del operario (mínimo 3 letras).'; } if(i) i.focus(); return; }
  st.operario=v.slice(0,80); st.pidiendo=false;
  _despGuardarOperario(st.operario);
  _despRenderOperario(); ['doc','reg','vid'].forEach(_despRenderAgregar);
  showToast('Operario: '+st.operario+'. Ya puede agregar las fotos.','success');
}
function despCancelarOperario(){ var st=window._despAdd; if(!st) return; st.pidiendo=false; _despRenderOperario(); }
function despCambiarOperario(){
  var st=window._despAdd; if(!st || st.subiendo) return;
  st.operario=null; st.pidiendo=true; _despRenderOperario(); ['doc','reg','vid'].forEach(_despRenderAgregar);
}
async function despTerminarAgregarFotos(){
  var st=window._despAdd; if(!st || st.subiendo) return;
  var pend=st.pend.doc.length+st.pend.reg.length+st.pend.vid.length;
  if(pend){
    var ok=await confirmSystem('Hay '+pend+(pend===1?' archivo elegido que no se ha subido':' archivos elegidos que no se han subido')+'. ¿Descartarlos?', {titulo:'Terminar', textoConfirmar:'Descartar'});
    if(!ok) return;
    st.pend={doc:[], reg:[], vid:[]};
  }
  st.operario=null; st.pidiendo=false;
  _despRenderOperario(); ['doc','reg','vid'].forEach(_despRenderAgregar);
}

// ---------- Agregar fotos y videos a un despacho registrado ----------
var DESP_MEDIA_INFO = {
  doc:{campo:'fotosDoc',      titulo:'📄 Fotos de documentos', plural:'fotos de documentos', video:false},
  reg:{campo:'fotosRegistro', titulo:'📷 Fotos de registro',   plural:'fotos de registro',   video:false},
  vid:{campo:'videos',        titulo:'🎥 Videos de registro',  plural:'videos',              video:true}
};

function _despHtmlSeccionMedia(r, key, contenido){
  var inf=DESP_MEDIA_INFO[key], n=(r[inf.campo]||[]).length, max=DESP_MEDIA_MAX[key];
  return '<div class="desp-media-sec" id="despSec_'+key+'">' +
    '<div class="desp-media-cab"><strong>'+inf.titulo+'</strong>' +
      '<span class="desp-media-cont'+(n>=max?' lleno':'')+'" data-cont="'+key+'">'+n+' / '+max+'</span></div>' +
    '<div class="desp-media-lista">'+contenido+'</div>' +
    '<div class="desp-media-add" id="despAdd_'+key+'"></div>' +
  '</div>';
}

function _despRenderAgregar(key){
  var st=window._despAdd, box=document.getElementById('despAdd_'+key);
  if(!st || !box) return;
  var inf=DESP_MEDIA_INFO[key], max=DESP_MEDIA_MAX[key], n=st.n[key], pend=st.pend[key];
  var libres=max-n-pend.length;
  var cont=document.querySelector('[data-cont="'+key+'"]');
  if(cont){ cont.textContent=n+' / '+max; cont.classList.toggle('lleno', n>=max); }
  if(!st.operario){ box.innerHTML=''; return; }   // primero se indica el operario con «Agregar fotos»
  if(n>=max){
    box.innerHTML='<div class="desp-media-tope"><i class="fa-solid fa-circle-check"></i> Máximo alcanzado: '+max+' de '+max+' '+inf.plural+'.</div>';
    return;
  }
  var html='';
  if(pend.length){
    html+='<div class="desp-media-pend">' + pend.map(function(it, i){
      var media = inf.video ? '<video src="'+it.data+'" muted playsinline></video><span class="desp-media-play"><i class="fa-solid fa-play"></i></span>'
                            : '<img src="'+it.data+'" alt="">';
      return '<div class="desp-media-item">'+media+
        '<button type="button" class="desp-media-x" onclick="despQuitarPendiente(\''+key+'\','+i+')" title="Quitar" aria-label="Quitar">×</button></div>';
    }).join('') + '</div>';
  }
  html+='<div class="desp-media-acc">';
  if(libres>0){
    var accept = inf.video ? 'video/*' : 'image/*';
    html+='<input type="file" accept="'+accept+'" capture="environment" hidden id="despAddCam_'+key+'" onchange="despElegirPendiente(\''+key+'\',this)">' +
      '<input type="file" accept="'+accept+'" '+(inf.video?'':'multiple')+' hidden id="despAddGal_'+key+'" onchange="despElegirPendiente(\''+key+'\',this)">' +
      '<button type="button" class="btn btn-sm btn-outline" onclick="document.getElementById(\'despAddCam_'+key+'\').click()">'+(inf.video?'🎥 Grabar':'📷 Tomar foto')+'</button>' +
      '<button type="button" class="btn btn-sm btn-outline" onclick="document.getElementById(\'despAddGal_'+key+'\').click()">'+(inf.video?'📁 Elegir video':'🖼️ Galería')+'</button>';
  }
  if(pend.length){
    html+='<button type="button" class="btn btn-sm btn-primary" onclick="despSubirPendientes(\''+key+'\')"><i class="fa-solid fa-cloud-arrow-up"></i> Subir '+pend.length+'</button>' +
      '<button type="button" class="btn btn-sm btn-outline" onclick="despCancelarPendientes(\''+key+'\')">Cancelar</button>';
  }
  html+='</div>';
  html+='<div class="desp-media-hint">' + (libres>0
    ? 'Puede agregar '+libres+' más (máximo '+max+').'
    : 'Con estos archivos se completa el máximo de '+max+'.') + '</div>';
  box.innerHTML=html;
}

function despElegirPendiente(key, input){
  var st=window._despAdd; if(!st) return;
  var inf=DESP_MEDIA_INFO[key], max=DESP_MEDIA_MAX[key];
  var files=Array.prototype.slice.call(input.files||[]); input.value='';
  var libres=max-st.n[key]-st.pend[key].length;
  if(libres<=0) return showToast('Ya alcanzó el máximo de '+max+' '+inf.plural,'warning');
  if(files.length>libres) showToast('Solo puede agregar '+libres+' más (máximo '+max+' '+inf.plural+'). '+(libres===1?'Se tomó el primero.':'Se tomaron los primeros '+libres+'.'),'warning');
  files.slice(0, libres).forEach(function(file){
    if(inf.video){
      if(!/^video\//.test(file.type)) return showToast('Debe ser un video','warning');
      if(file.size > DESP_MAX_VIDEO_MB*1024*1024) return showToast('El video supera '+DESP_MAX_VIDEO_MB+' MB. Use uno más corto.','warning');
    } else {
      if(!/^image\//.test(file.type)) return showToast('Debe ser una imagen','warning');
      if(file.size > 25*1024*1024) return showToast('La imagen supera 25 MB','warning');
    }
    var reader=new FileReader();
    reader.onload=function(e){
      // Puede haberse cerrado o cambiado el despacho mientras se leía
      if(window._despAdd!==st) return;
      if(st.n[key]+st.pend[key].length>=max) return;
      st.pend[key].push({data:e.target.result, nombre:file.name});
      _despRenderAgregar(key);
    };
    reader.readAsDataURL(file);
  });
}

function despQuitarPendiente(key, i){
  var st=window._despAdd; if(!st || st.subiendo) return;
  st.pend[key].splice(i,1); _despRenderAgregar(key);
}
function despCancelarPendientes(key){
  var st=window._despAdd; if(!st || st.subiendo) return;
  st.pend[key]=[]; _despRenderAgregar(key);
}

// Sube los archivos uno por uno (cargas más livianas y avance visible).
// El servidor nunca pasa del máximo: si otro usuario completó el cupo, se detiene y avisa.
function despSubirPendientes(key){
  var st=window._despAdd; if(!st || st.subiendo || !st.pend[key].length) return;
  var inf=DESP_MEDIA_INFO[key], total=st.pend[key].length, subidos=0, mensaje='', tipoMsg='success';
  st.subiendo=true;
  var fin=function(){
    hideLoading(); st.subiendo=false;
    if(subidos>0){
      if(!mensaje) mensaje = subidos===1 ? 'Se agregó 1 archivo a '+inf.plural+'.' : 'Se agregaron '+subidos+' '+inf.plural+'.';
      showToast(mensaje, tipoMsg);
      if(document.getElementById('despHistCont')) cargarDespHistorial();
      if(window._despAdd===st) despVerDetalle(st.id, {irA:key, conservar:true});
    } else {
      showToast(mensaje || 'No se pudo subir el archivo','error');
      if(window._despAdd===st) _despRenderAgregar(key);
    }
  };
  var siguiente=function(){
    if(!st.pend[key].length) return fin();
    showLoading(inf.video ? 'Subiendo video '+(subidos+1)+' de '+total+'…' : 'Subiendo foto '+(subidos+1)+' de '+total+'…');
    google.script.run.withSuccessHandler(function(r){
      if(!r || !r.success){
        if(r && r.lleno){ st.n[key]=r.total; st.pend[key]=[]; }
        mensaje=(r && r.message) || 'No se pudo subir el archivo';
        if(subidos>0){ mensaje='Se agregaron '+subidos+'. '+mensaje; tipoMsg='warning'; }
        return fin();
      }
      subidos+=r.agregados; st.n[key]=r.total; st.pend[key].shift();
      if(r.restantes<=0 && st.pend[key].length){
        st.pend[key]=[]; tipoMsg='warning';
        mensaje='Se agregaron '+subidos+'. Se alcanzó el máximo de '+r.max+' '+inf.plural+': el resto no se subió.';
        return fin();
      }
      siguiente();
    }).withFailureHandler(function(e){
      mensaje='Error: '+e.message + (subidos>0 ? ' (se agregaron '+subidos+')' : '');
      if(subidos>0) tipoMsg='warning';
      fin();
    }).agregarArchivosDespacho(st.id, key, [st.pend[key][0].data], currentUser.usuario, st.operario);
  };
  siguiente();
}

function despAgregarObs(id){
  var el=document.getElementById('despNuevaObs');
  var texto=el?el.value.trim():'';
  if(!texto) return showToast('Escriba la observación','warning');
  showLoading('Agregando...');
  google.script.run.withSuccessHandler(function(r){
    hideLoading();
    showToast((r&&r.message)||'Listo',(r&&r.success)?'success':'error');
    if(r&&r.success){ despVerDetalle(id); }
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message,'error'); })
    .agregarObservacionDespacho(id, texto, currentUser.usuario);
}

function despEditar(id){
  if(!hasAction('editar')) return showToast('No tiene permiso para editar','warning');
  var r=(window._despHist||[]).find(function(x){ return String(x.id)===String(id); });
  // Si no está en la lista en memoria, pedir el detalle
  if(!r){
    google.script.run.withSuccessHandler(function(d){ if(d&&d.success) _despFormEditar(d); else showToast('No encontrado','error'); }).obtenerDespachoDetalle(id);
    return;
  }
  _despFormEditar(r);
}

function _despFormEditar(r){
  var p=r.pdf||null;
  window._despEd={ id:r.id,
    tiene: !!(r.tienePdf || (p && p.id)),
    protegido: !!(r.pdfProtegido || (p && p.protegido)),
    nombre: r.pdfNombre || (p && p.nombre) || '',
    nuevo:null, modo:null, valor:'' };
  var formHtml='<input type="hidden" id="despEdId" value="'+escapeHtml(r.id)+'">'+
    '<div class="form-group"><label>Categoría</label><select class="form-input" id="despEdCategoria"><option value="">Seleccionar categoría...</option></select></div>'+
    '<div class="form-group"><label>Descripción <span class="required">*</span></label><textarea class="form-input" id="despEdDescripcion" rows="2">'+escapeHtml(r.descripcion||'')+'</textarea></div>'+
    '<div class="form-group"><label>Observaciones</label><textarea class="form-input" id="despEdObservaciones" rows="3">'+escapeHtml(r.observaciones||'')+'</textarea></div>'+
    '<div class="desp-ed-pdf"><label class="desp-ed-tit">📑 Documento PDF <span>(opcional · 1 archivo · máx. '+DESP_PDF_MAX_MB+' MB)</span></label>'+
      '<div id="despEdPdfMsg"></div><div id="despEdPdf"></div></div>'+
    '<div style="display:flex;gap:10px;margin-top:14px;"><button class="btn btn-primary" onclick="submitDespEditar()">💾 Guardar</button><button class="btn btn-outline" onclick="closeModal()">Cancelar</button></div>';
  showModal('✏️ Editar Despacho', formHtml);
  despPoblarCategorias('despEdCategoria', r.categoria||'', false);
  _despEdRenderPdf();
}

// Sección del PDF dentro de «Editar despacho»: adjuntar (si no tiene) o reemplazar, y poner/cambiar/quitar la clave.
function _despEdRenderPdf(){
  var st=window._despEd, box=document.getElementById('despEdPdf'); if(!st || !box) return;
  var input='<input type="file" id="despEdPdfInput" accept="application/pdf,.pdf" hidden onchange="despEdPdfElegido(this)">';
  var chipNuevo=function(sub){
    return '<div class="desp-pdf-chip desp-ed-nuevo"><span class="desp-pdf-ico"><i class="fa-solid fa-file-pdf"></i></span>'+
      '<span class="desp-pdf-txt"><strong>'+escapeHtml(st.nuevo.nombre)+'</strong><span>'+_despTamano(st.nuevo.tamano)+' · '+sub+'</span></span>'+
      '<button type="button" class="desp-pdf-x" onclick="despEdQuitarNuevo()" title="No usar este archivo" aria-label="No usar este archivo"><i class="fa-solid fa-xmark"></i></button></div>';
  };
  var oninput='window._despEd&&(window._despEd.valor=this.value)';
  var html=input;
  if(!st.tiene){
    if(!st.nuevo){
      html+='<label class="desp-pdf-drop" for="despEdPdfInput" ondragover="despPdfDrag(event,true)" ondragleave="despPdfDrag(event,false)" ondrop="despEdPdfDrop(event)">'+
        '<span class="desp-pdf-ico"><i class="fa-solid fa-file-arrow-up"></i></span>'+
        '<span class="desp-pdf-txt"><strong>Este despacho no tiene PDF. Toque para elegir uno o arrástrelo aquí</strong>'+
        '<span><i class="fa-solid fa-qrcode"></i> Se generará su código QR al guardar</span></span></label>';
    } else {
      html+=chipNuevo('se adjuntará al guardar y se generará su código QR')+
        _despHtmlCampoClave('despEdClave', {modo: st.modo||'auto', valor: st.valor, oninput: oninput});
    }
  } else {
    var tag = st.protegido
      ? '<span class="desp-clave-tag on"><i class="fa-solid fa-lock"></i> Protegido con clave</span>'
      : '<span class="desp-clave-tag"><i class="fa-solid fa-lock-open"></i> Sin clave</span>';
    html+='<div class="desp-pdf-chip desp-ed-actual'+(st.nuevo?' reemplazado':'')+'"><span class="desp-pdf-ico"><i class="fa-solid fa-file-pdf"></i></span>'+
      '<span class="desp-pdf-txt"><strong>'+escapeHtml(st.nombre||'Documento.pdf')+'</strong><span>'+(st.nuevo?'Archivo actual · se reemplazará':'Archivo actual')+' · '+tag+'</span></span>'+
      (st.nuevo ? '' : '<button type="button" class="btn btn-sm btn-outline" onclick="document.getElementById(\'despEdPdfInput\').click()"><i class="fa-solid fa-rotate"></i> Reemplazar</button>')+
    '</div>';
    if(st.nuevo) html+=chipNuevo('nuevo archivo · se conserva el código QR');
    if(st.protegido){
      html+=_despHtmlCampoClave('despEdClave', {modo: st.modo||'mantener', valor: st.valor, oninput: oninput,
        etiqueta:'Clave del PDF', mantener:'Mantener', textoAuto:'Generar nueva', textoManual:'Escribir nueva', textoSin:'Quitar clave',
        ayuda:{ ninguna:'Se <strong>quitará la clave</strong>: el QR abrirá el PDF directo en Google Drive. Vuelva a imprimir la etiqueta.',
                auto:'Se generará una nueva clave de <strong>6 dígitos</strong> (la anterior deja de funcionar). El código QR no cambia.',
                manual:'Escriba la nueva clave (mínimo 4 caracteres, <strong>única</strong>). La anterior deja de funcionar; el código QR no cambia.' }});
    } else {
      html+=_despHtmlCampoClave('despEdClave', {modo: st.modo||'ninguna', valor: st.valor, oninput: oninput,
        etiqueta:'Clave del PDF', textoSin:'Sin clave', textoManual:'Escribir',
        ayuda:{ ninguna:'El PDF sigue sin clave: al escanear el QR se abre directo en Google Drive.',
                auto:'Se protegerá con un número de <strong>6 dígitos</strong> único. <strong>El código QR cambiará</strong> (pasará a pedir la clave): vuelva a imprimir la etiqueta.',
                manual:'Escriba la clave (mínimo 4 caracteres, <strong>única</strong>). <strong>El código QR cambiará</strong>: vuelva a imprimir la etiqueta.' }});
      // reordenar visualmente: «Sin clave» primero (es lo que tiene hoy)
      html=html.replace(/(<div class="desp-clave-modos"[^>]*>)([\s\S]*?)(<label class="desp-modo"><input type="radio" name="despEdClave-modo" value="ninguna"[\s\S]*?<\/label>)/, '$1$3$2');
    }
  }
  box.innerHTML=html;
}

function despEdPdfElegido(input){
  var f=input.files && input.files[0]; input.value='';
  _despLeerPdf(f, function(p){ if(window._despEd){ window._despEd.nuevo=p; _despEdMsg(''); _despEdRenderPdf(); } });
}
function despEdPdfDrop(ev){
  ev.preventDefault();
  if(ev.currentTarget) ev.currentTarget.classList.remove('drag');
  var f=ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
  _despLeerPdf(f, function(p){ if(window._despEd){ window._despEd.nuevo=p; _despEdRenderPdf(); } });
}
function despEdQuitarNuevo(){ var st=window._despEd; if(!st) return; st.nuevo=null; if(!st.tiene){ st.modo=null; st.valor=''; } _despEdRenderPdf(); }
function _despEdMsg(texto, tipo){
  var el=document.getElementById('despEdPdfMsg'); if(!el) return;
  el.innerHTML = texto ? '<div class="desp-pdf-aviso'+(tipo==='error'?' error':'')+'"><i class="fa-solid '+(tipo==='error'?'fa-circle-xmark':'fa-circle-info')+'"></i> '+escapeHtml(texto)+'</div>' : '';
}

// Qué hay que hacer con el PDF al guardar: {subir:{clave}, clave, reemplazar, quitarClave, error}
function _despEdPlan(){
  var st=window._despEd, plan={};
  if(!st) return plan;
  if(!st.tiene){
    if(!st.nuevo) return plan;
    var c=_despLeerClave('despEdClave');
    if(c.error) return {error:c.error};
    plan.subir={clave:c.valor};
    return plan;
  }
  var cl=_despLeerClave('despEdClave');
  if(cl.error) return {error:cl.error};
  if(cl.modo==='auto') plan.clave='__AUTO__';
  else if(cl.modo==='manual') plan.clave=cl.valor;
  else if(cl.modo==='ninguna' && st.protegido){ plan.clave=''; plan.quitarClave=true; }
  if(st.nuevo) plan.reemplazar=true;
  return plan;
}

async function submitDespEditar(){
  var descripcion=document.getElementById('despEdDescripcion').value.trim();
  if(!descripcion) return showToast('La descripción es obligatoria','warning');
  var catEl=document.getElementById('despEdCategoria');
  var datos={ id:document.getElementById('despEdId').value, descripcion:descripcion, observaciones:document.getElementById('despEdObservaciones').value.trim(), categoria: catEl?catEl.value:'' };
  var st=window._despEd, plan=_despEdPlan();
  if(plan.error) return showToast(plan.error,'warning');
  if(plan.quitarClave){
    var ok=await confirmSystem('¿Quitar la clave del PDF? Cualquier persona que escanee el QR podrá verlo, y deberá volver a imprimir la etiqueta.', {titulo:'Quitar clave', textoConfirmar:'Quitar clave', peligro:true});
    if(!ok) return;
  }
  showLoading('Guardando...');
  google.script.run.withSuccessHandler(function(r){
    if(!r || !r.success){ hideLoading(); return showToast((r&&r.message)||'No se pudo guardar','error'); }
    if(!plan.subir && plan.clave===undefined && !plan.reemplazar){
      hideLoading(); showToast(r.message,'success'); closeModal(); cargarDespHistorial(); return;
    }
    _despEdAplicarPdf(st, plan);
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message,'error'); })
    .actualizarDespacho(datos, currentUser.usuario);
}

// Aplica los cambios del PDF en orden (clave → archivo). Si algo falla, lo ya hecho queda
// guardado y el formulario se actualiza para que «Guardar» solo reintente lo pendiente.
function _despEdAplicarPdf(st, plan){
  var id=st.id, mensajes=[], generada='', cambioQR=false, avisos=[];
  var pasos=[];
  if(plan.subir) pasos.push('subir');
  if(plan.clave!==undefined) pasos.push('clave');
  if(plan.reemplazar) pasos.push('reemplazar');
  var refrescar=function(){ if(document.getElementById('despHistCont')) cargarDespHistorial(); };
  var fallo=function(msg, claveEnUso){
    hideLoading(); refrescar();
    if(window._despEd!==st) return showToast(msg,'error');
    if(claveEnUso){ st.modo='manual'; }
    _despEdRenderPdf();
    _despEdMsg('Los datos del despacho se guardaron'+(mensajes.length?' ('+mensajes.join(' ')+')':'')+', pero: '+msg, 'error');
    showToast(msg,'error');
    var box=document.getElementById('despEdPdf'); if(box) box.scrollIntoView({block:'nearest', behavior:'smooth'});
  };
  var fin=function(){
    hideLoading(); refrescar();
    // Sin frases repetidas (p. ej. «El código QR no cambia.» de la clave y del reemplazo)
    var vistas={}; mensajes=[mensajes.join(' ').match(/[^.!]+[.!]?/g)||[]][0].map(function(x){ return x.trim(); })
      .filter(function(x){ if(!x || vistas[x]) return false; vistas[x]=1; return true; });
    if(avisos.length) setTimeout(function(){ showToast(avisos.join(' '),'warning'); }, 400);
    if(generada){ _despMostrarQRDe(id, {titulo:'✅ Despacho actualizado', claveGenerada:generada, volver:true}); showToast(mensajes.join(' '),'success'); return; }
    closeModal();
    showToast('Despacho actualizado. '+mensajes.join(' '), cambioQR?'warning':'success');
  };
  var siguiente=function(){
    var paso=pasos.shift(); if(!paso) return fin();
    if(paso==='clave'){
      showLoading(plan.clave==='' ? 'Quitando la clave...' : 'Guardando la clave...');
      google.script.run.withSuccessHandler(function(res){
        if(!res || !res.success) return fallo((res&&res.message)||'No se pudo cambiar la clave', res&&res.claveEnUso);
        st.protegido=!!res.protegido; st.modo=null; st.valor='';
        mensajes.push(res.message); if(res.cambioQR) cambioQR=true; if(res.claveGenerada) generada=res.claveGenerada;
        siguiente();
      }).withFailureHandler(function(e){ fallo('Error: '+e.message); }).cambiarClavePdfDespacho(id, plan.clave, currentUser.usuario);
      return;
    }
    var nuevo=st.nuevo; if(!nuevo) return siguiente();
    showLoading(paso==='subir' ? 'Subiendo el PDF y generando el código QR...' : 'Reemplazando el PDF...');
    var archivo={nombre:nuevo.nombre, dataUrl:nuevo.dataUrl};
    if(paso==='subir') archivo.clave=plan.subir.clave;   // al reemplazar se conserva la clave (ya se aplicó antes)
    google.script.run.withSuccessHandler(function(res){
      if(!res || !res.success) return fallo((res&&res.message)||'No se pudo subir el PDF', res&&res.claveEnUso);
      st.tiene=true; st.nuevo=null; st.modo=null; st.valor='';
      if(res.pdf){ st.nombre=res.pdf.nombre||nuevo.nombre; st.protegido=!!res.pdf.protegido; }
      mensajes.push(res.message); if(res.reemplazo && !res.mismoQR) cambioQR=true;
      if(res.claveGenerada) generada=res.claveGenerada;
      if(res.aviso) avisos.push(res.aviso);
      siguiente();
    }).withFailureHandler(function(e){ fallo('Error: '+e.message); }).subirPdfDespacho(id, archivo, currentUser.usuario);
  };
  siguiente();
}

async function despEliminar(id){
  var ok=await confirmSystem('¿Eliminar este despacho? Esta acción no se puede deshacer.', {peligro:true, titulo:'Eliminar despacho', textoConfirmar:'Eliminar'});
  if(!ok) return;
  showLoading('Eliminando...');
  google.script.run.withSuccessHandler(function(r){
    hideLoading(); showToast((r&&r.message)||'Listo',(r&&r.success)?'success':'error'); if(r&&r.success) cargarDespHistorial();
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message,'error'); })
    .eliminarDespacho(id, currentUser.rol);
}

// ---------- Documento PDF con código QR ----------
// El PDF se guarda en Drive (lectura con enlace) y el QR, generado aquí en el navegador,
// abre el visor de Google Drive: funciona en cualquier celular, tablet o PC sin iniciar sesión.
var DESP_PDF_MAX_MB = 20;
var _despQrPromesa = null;

function _despHoy(){ var d=new Date(); return ('0'+d.getDate()).slice(-2)+'/'+('0'+(d.getMonth()+1)).slice(-2)+'/'+d.getFullYear(); }
function _despTamano(b){
  b=Number(b)||0;
  if(b>=1048576) return (b/1048576).toFixed(1)+' MB';
  if(b>=1024) return Math.round(b/1024)+' KB';
  return b+' B';
}

// Zona de carga del formulario de registro
function _despRenderPdf(){
  var cont=document.getElementById('despPdfCont'); if(!cont) return;
  var p=window._despPdf;
  if(p){
    cont.innerHTML='<div class="desp-pdf-chip">'+
      '<span class="desp-pdf-ico"><i class="fa-solid fa-file-pdf"></i></span>'+
      '<span class="desp-pdf-txt"><strong>'+escapeHtml(p.nombre)+'</strong><span>'+_despTamano(p.tamano)+' · su código QR se generará al registrar</span></span>'+
      '<button type="button" class="desp-pdf-x" onclick="despQuitarPdfForm()" title="Quitar PDF" aria-label="Quitar PDF"><i class="fa-solid fa-xmark"></i></button>'+
    '</div>'+
    _despHtmlCampoClave('despPdfClave', {modo: window._despPdfClaveModo||'auto', valor: window._despPdfClave||'', oninput: 'window._despPdfClave=this.value'});
    return;
  }
  cont.innerHTML='<label class="desp-pdf-drop" for="despPdfInput" ondragover="despPdfDrag(event,true)" ondragleave="despPdfDrag(event,false)" ondrop="despPdfDrop(event)">'+
    '<input type="file" id="despPdfInput" accept="application/pdf,.pdf" onchange="despPdfElegido(this)" hidden>'+
    '<span class="desp-pdf-ico"><i class="fa-solid fa-file-arrow-up"></i></span>'+
    '<span class="desp-pdf-txt"><strong>Toque para elegir un PDF o arrástrelo aquí</strong>'+
    '<span><i class="fa-solid fa-qrcode"></i> Se generará un código QR para verlo desde cualquier dispositivo</span></span>'+
  '</label>';
}

function _despLeerPdf(file, cb){
  if(!file) return;
  var esPdf=/pdf/i.test(file.type||'') || /\.pdf$/i.test(file.name||'');
  if(!esPdf) return showToast('Seleccione un archivo PDF','warning');
  if(!file.size) return showToast('El archivo está vacío','warning');
  if(file.size > DESP_PDF_MAX_MB*1024*1024) return showToast('El PDF supera '+DESP_PDF_MAX_MB+' MB. Comprímalo o divídalo antes de subirlo.','warning');
  var reader=new FileReader();
  reader.onload=function(e){
    var url=String(e.target.result||''), coma=url.indexOf(',');
    if(url.substr(coma+1,5)!=='JVBER') return showToast('El archivo no es un PDF válido','warning');   // "%PDF"
    cb({nombre:file.name||'Documento.pdf', tamano:file.size, dataUrl:url});
  };
  reader.onerror=function(){ showToast('No se pudo leer el archivo','error'); };
  reader.readAsDataURL(file);
}

function despPdfElegido(input){
  var f=input.files && input.files[0]; input.value='';
  _despLeerPdf(f, function(p){ window._despPdf=p; _despRenderPdf(); });
}
function despPdfDrag(ev, activo){ ev.preventDefault(); if(ev.currentTarget) ev.currentTarget.classList.toggle('drag', !!activo); }
function despPdfDrop(ev){
  ev.preventDefault();
  if(ev.currentTarget) ev.currentTarget.classList.remove('drag');
  var f=ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
  _despLeerPdf(f, function(p){ window._despPdf=p; _despRenderPdf(); });
}
function despQuitarPdfForm(){ window._despPdf=null; window._despPdfClave=''; window._despPdfClaveModo='auto'; _despRenderPdf(); }

// Campo "Clave para ver el PDF con el QR" (opcional). En blanco = el QR abre el PDF sin pedir clave.
// Selector de la clave del PDF: Automática (6 dígitos únicos, predeterminada) · Escribir · Sin clave.
// opciones: {modo, valor, sinClave:true|false, textoSin, textoAuto, onchange}
var DESP_CLAVE_AYUDA = {
  auto: 'El sistema generará un número de <strong>6 dígitos</strong> que no se repite en otros despachos. Se mostrará al guardar para que lo comparta.',
  manual: 'Escriba su propia clave (mínimo 4 caracteres). <strong>Debe ser única</strong>: no puede repetirse en otro despacho.',
  ninguna: 'Al escanear el QR se abrirá el PDF directamente en Google Drive, sin pedir clave.',
  mantener: 'Se conserva la clave actual. El código QR no cambia.'
};
var _DESP_AYUDA_CAMPO = {};   // textos de ayuda propios de un campo: {pref: {modo: html}}
function _despAyudaClave(pref, modo){ return ((_DESP_AYUDA_CAMPO[pref]||{})[modo]) || DESP_CLAVE_AYUDA[modo] || ''; }
function _despHtmlCampoClave(pref, opciones){
  opciones=opciones||{};
  var modo=opciones.modo||'auto', conSin=opciones.sinClave!==false;
  _DESP_AYUDA_CAMPO[pref]=opciones.ayuda||null;
  var radio=function(valor, icono, texto, sub){
    return '<label class="desp-modo"><input type="radio" name="'+pref+'-modo" value="'+valor+'"'+(modo===valor?' checked':'')+' onchange="_despModoClave(\''+pref+'\')">'+
      '<span><i class="fa-solid '+icono+'"></i> '+texto+(sub?'<small>'+sub+'</small>':'')+'</span></label>';
  };
  return '<div class="desp-clave" id="'+pref+'">'+
    '<label class="desp-clave-tit"><i class="fa-solid fa-lock"></i> '+(opciones.etiqueta||'Clave para ver el PDF con el QR')+'</label>'+
    '<div class="desp-clave-modos'+(opciones.mantener?' cuatro':'')+'" role="radiogroup" aria-label="Tipo de clave">'+
      (opciones.mantener ? radio('mantener','fa-lock', opciones.mantener, '') : '')+
      radio('auto','fa-wand-magic-sparkles', opciones.textoAuto||'Automática', '6 dígitos')+
      radio('manual','fa-pen', opciones.textoManual||'Escribir', '')+
      (conSin ? radio('ninguna','fa-lock-open', opciones.textoSin||'Sin clave', '') : '')+
    '</div>'+
    '<div class="desp-clave-in" data-manual'+(modo==='manual'?'':' hidden')+'>'+
      '<input type="password" class="form-input" id="'+pref+'-valor" maxlength="64" autocomplete="new-password" autocapitalize="off" spellcheck="false" placeholder="Escriba la clave (mínimo 4 caracteres)" value="'+escapeHtml(opciones.valor||'')+'"'+(opciones.oninput?' oninput="'+opciones.oninput+'"':'')+'>'+
      '<button type="button" class="desp-clave-ojo" onclick="despVerClave(\''+pref+'-valor\',this)" aria-label="Mostrar clave" title="Mostrar clave"><i class="fa-regular fa-eye"></i></button>'+
    '</div>'+
    '<small data-ayuda>'+_despAyudaClave(pref, modo)+'</small>'+
  '</div>';
}
function _despModoClave(pref){
  var cont=document.getElementById(pref); if(!cont) return;
  var sel=cont.querySelector('input[name="'+pref+'-modo"]:checked'), modo=sel?sel.value:'auto';
  var man=cont.querySelector('[data-manual]'); if(man) man.hidden=(modo!=='manual');
  var ay=cont.querySelector('[data-ayuda]'); if(ay) ay.innerHTML=_despAyudaClave(pref, modo);
  if(modo==='manual'){ var inp=document.getElementById(pref+'-valor'); if(inp) setTimeout(function(){ inp.focus(); }, 30); }
  if(pref==='despPdfClave') window._despPdfClaveModo=modo;
  if(pref==='despEdClave' && window._despEd) window._despEd.modo=modo;
}
// Devuelve {modo, valor, error}: valor = '__AUTO__' (automática), la clave escrita, o '' (sin clave).
function _despLeerClave(pref){
  var cont=document.getElementById(pref);
  if(!cont) return {modo:'auto', valor:'__AUTO__'};
  var sel=cont.querySelector('input[name="'+pref+'-modo"]:checked'), modo=sel?sel.value:'auto';
  if(modo==='mantener') return {modo:modo, valor:undefined};
  if(modo==='auto') return {modo:modo, valor:'__AUTO__'};
  if(modo==='ninguna') return {modo:modo, valor:''};
  var v=((document.getElementById(pref+'-valor')||{}).value||'').trim();
  if(!v) return {modo:modo, valor:'', error:'Escriba la clave o elija «Automática»'};
  if(v.length<4) return {modo:modo, valor:v, error:'La clave debe tener al menos 4 caracteres'};
  return {modo:modo, valor:v};
}
// Recuadro con la clave generada
function _despHtmlClaveGenerada(clave){
  var vis=String(clave).replace(/^(\d{3})(\d{3})$/, '$1 $2');
  return '<div class="desp-clave-generada" role="status">'+
    '<div class="dcg-tit"><i class="fa-solid fa-key"></i> Clave del PDF</div>'+
    '<div class="dcg-num" aria-label="Clave '+escapeHtml(String(clave).split('').join(' '))+'">'+escapeHtml(vis)+'</div>'+
    '<button type="button" class="btn btn-sm btn-outline" onclick="progCopiar(\''+escapeHtml(clave)+'\',\'Clave\')"><i class="fa-regular fa-copy"></i> Copiar clave</button>'+
    '<p>Compártala con quien deba ver el documento. Puede volver a consultarla con <strong>«Ver clave»</strong> en el Historial o en el Detalle del despacho.</p>'+
  '</div>';
}
// Trae el detalle del despacho y muestra su QR (con la clave generada, si la hay)
function _despMostrarQRDe(id, opts){
  google.script.run.withSuccessHandler(function(d){
    if(!d || !d.success || !d.pdf) return despVerDetalle(id);
    window._despDetalle=d;
    despMostrarQR(d, opts);
  }).withFailureHandler(function(){ despVerDetalle(id); }).obtenerDespachoDetalle(id);
}
function despVerClave(idInput, btn){
  var inp=document.getElementById(idInput); if(!inp) return;
  var ver=inp.type==='password'; inp.type=ver?'text':'password';
  btn.innerHTML=ver?'<i class="fa-regular fa-eye-slash"></i>':'<i class="fa-regular fa-eye"></i>';
  btn.setAttribute('aria-label', ver?'Ocultar clave':'Mostrar clave');
}

// Librería del QR (carga perezosa, con CDN de respaldo)
function _despCargarQR(){
  if(window.qrcode) return Promise.resolve(true);
  if(_despQrPromesa) return _despQrPromesa;
  function cargar(src){
    return new Promise(function(res){
      var s=document.createElement('script'); s.src=src; s.async=true;
      s.onload=function(){ res(!!window.qrcode); }; s.onerror=function(){ res(false); };
      document.head.appendChild(s);
    });
  }
  _despQrPromesa=cargar('https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js')
    .then(function(ok){ return ok || cargar('https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js'); })
    .then(function(ok){ if(!ok) _despQrPromesa=null; return ok; });
  return _despQrPromesa;
}

function _despRect(g,x,y,w,h,r){
  g.beginPath(); g.moveTo(x+r,y);
  g.arcTo(x+w,y,x+w,y+h,r); g.arcTo(x+w,y+h,x,y+h,r); g.arcTo(x,y+h,x,y,r); g.arcTo(x,y,x+w,y,r);
  g.closePath();
}

// ---------- Logo de la empresa para el centro del QR ----------
// Usa el logotipo configurado (data URL). Si aún no se cargó ('HAS_LOGO'), lo pide al servidor una sola vez.
var _despLogo = { src:'', promesa:null, pendiente:null };

function _despCargarLogo(){
  var src=(typeof currentConfig!=='undefined' && currentConfig && currentConfig.LogotipoURL) || '';
  if(src!=='HAS_LOGO') return _despImagenLogo(src);
  if(_despLogo.pendiente) return _despLogo.pendiente;
  _despLogo.pendiente=new Promise(function(res){
    google.script.run.withSuccessHandler(function(logo){
      logo=String(logo||'');
      currentConfig.LogotipoURL=logo;
      if(typeof refreshLogos==='function') refreshLogos();
      res(logo);
    }).withFailureHandler(function(){ res(''); }).obtenerLogoEmpresa();
  }).then(function(logo){ _despLogo.pendiente=null; return _despImagenLogo(logo); });
  return _despLogo.pendiente;
}

function _despImagenLogo(src){
  src=String(src||'');
  if(src.indexOf('data:image/')!==0) return Promise.resolve(null);   // solo data URL (no "ensucia" el canvas)
  if(_despLogo.src===src && _despLogo.promesa) return _despLogo.promesa;
  _despLogo.src=src;
  _despLogo.promesa=new Promise(function(res){
    var img=new Image();
    img.onload=function(){ res(img.naturalWidth && img.naturalHeight ? img : null); };
    img.onerror=function(){ res(null); };
    img.src=src;
  });
  return _despLogo.promesa;
}

// ¿El logo es casi blanco (p. ej. logo blanco sin fondo)? Entonces se pinta sobre el color del sistema.
function _despLogoClaro(img){
  try{
    var t=document.createElement('canvas'); t.width=t.height=24;
    var g=t.getContext('2d'); g.drawImage(img,0,0,24,24);
    var d=g.getImageData(0,0,24,24).data, suma=0, peso=0;
    for(var i=0;i<d.length;i+=4){ var a=d[i+3]/255; if(a<0.1) continue; suma+=a*(0.2126*d[i]+0.7152*d[i+1]+0.0722*d[i+2]); peso+=a; }
    return peso>0 && (suma/peso)>232;
  }catch(e){ return false; }
}

// Dibuja el QR en un canvas de ~px píxeles. Con logo: corrección H y el logo de la empresa al centro.
// Sin logo configurado: corrección Q y un sello "PDF".
function _despQRCanvas(texto, px, logo){
  var qr=qrcode(0, logo?'H':'Q'); qr.addData(texto); qr.make();
  var n=qr.getModuleCount(), margen=4, total=n+margen*2;
  var esc=Math.max(2, Math.floor(px/total));
  var c=document.createElement('canvas'); c.width=c.height=total*esc;
  var g=c.getContext('2d');
  g.fillStyle='#ffffff'; g.fillRect(0,0,c.width,c.height);
  g.fillStyle='#0b2f2c';
  for(var r=0;r<n;r++) for(var k=0;k<n;k++) if(qr.isDark(r,k)) g.fillRect((k+margen)*esc,(r+margen)*esc,esc,esc);
  if(logo){
    // Tamaño del logo (en módulos) respetando su proporción; el recuadro blanco
    // (logo + 1 módulo de margen por lado) no supera el 9 % del código.
    var ar=logo.naturalWidth/logo.naturalHeight, maxW=n*0.36, maxH=n*0.26, limite=n*n*0.09;
    var h=maxH, w=h*ar;
    if(w>maxW){ w=maxW; h=w/ar; }
    while((w+2)*(h+2)>limite && h>2){ h*=0.96; w=h*ar; }
    var cx=(margen+n/2)*esc, bw=(w+2)*esc, bh=(h+2)*esc;
    c._qrMeta={qr:qr, n:n, margen:margen, esc:esc, centro:{x:cx-bw/2-esc*0.5, y:cx-bh/2-esc*0.5, w:bw+esc, h:bh+esc}};
    var fondo=_despLogoClaro(logo)?'#0f766e':'#ffffff';
    g.fillStyle=fondo; _despRect(g, cx-bw/2, cx-bh/2, bw, bh, esc*1.4); g.fill();
    if(fondo==='#ffffff'){ g.strokeStyle='rgba(15,42,40,0.10)'; g.lineWidth=Math.max(1,esc*0.25); g.stroke(); }
    g.imageSmoothingEnabled=true; g.imageSmoothingQuality='high';
    g.drawImage(logo, cx-w*esc/2, cx-h*esc/2, w*esc, h*esc);
    return c;
  }
  var m=Math.max(5, Math.round(n*0.17)); if((n-m)%2) m++;
  var x0=(margen+(n-m)/2)*esc, lado=m*esc;
  c._qrMeta={qr:qr, n:n, margen:margen, esc:esc, centro:{x:x0-esc*0.8, y:x0-esc*0.8, w:lado+esc*1.6, h:lado+esc*1.6}};
  g.fillStyle='#ffffff'; _despRect(g, x0-esc*0.6, x0-esc*0.6, lado+esc*1.2, lado+esc*1.2, esc*1.4); g.fill();
  g.fillStyle='#0f766e'; _despRect(g, x0+esc*0.2, x0+esc*0.2, lado-esc*0.4, lado-esc*0.4, esc*1.1); g.fill();
  g.fillStyle='#ffffff'; g.textAlign='center'; g.textBaseline='middle';
  g.font='800 '+Math.round(lado*0.33)+'px "Plus Jakarta Sans", Arial, sans-serif';
  g.fillText('PDF', x0+lado/2, x0+lado/2+esc*0.15);
  return c;
}

function _despPintarQR(contId, url, cssPx){
  var cont=document.getElementById(contId); if(!cont) return;
  cont.innerHTML='<div class="loader loader-dark"></div>';
  Promise.all([_despCargarQR(), _despCargarLogo()]).then(function(res){
    var ok=res[0], logo=res[1];
    cont=document.getElementById(contId); if(!cont) return;
    if(!ok){ cont.innerHTML='<div class="desp-qr-err"><i class="fa-solid fa-triangle-exclamation"></i> No se pudo generar el QR. Use «Copiar enlace».</div>'; return; }
    var c=_despQRCanvas(url, cssPx*3, logo);
    c.style.width=cssPx+'px'; c.style.height=cssPx+'px';
    c.setAttribute('role','img'); c.setAttribute('aria-label','Código QR del documento PDF');
    cont.innerHTML=''; cont.appendChild(c);
  });
}

// Panel del PDF dentro del Detalle
function _despPuedeClave(r){
  return hasAction('editar') || (r && String(r.usuario||'')===String(currentUser.usuario||''));
}

// ¿Puede ver la clave? Quien registró el despacho, un usuario con permiso de edición o el Administrador
// (el servidor vuelve a comprobarlo).
function _despPuedeVerClave(r){
  return currentUser.rol==='Administrador' || hasAction('editar') || (r && String(r.usuario||'')===String(currentUser.usuario||''));
}

// Ventana «Ver clave»: se abre encima de lo que esté en pantalla (Historial o Detalle).
function despVerClavePdf(id){
  var ov=document.createElement('div');
  ov.className='modal-overlay desp-clave-ov';
  ov.style.zIndex='2100';
  ov.innerHTML='<div class="modal desp-clave-ventana desp-verclave" role="dialog" aria-modal="true" aria-labelledby="dvcTitulo">'+
    '<div class="desp-clave-cuerpo">'+
      '<button type="button" class="desp-clave-cerrar" data-r="x" aria-label="Cerrar"><i class="fa-solid fa-xmark"></i></button>'+
      '<div class="desp-clave-icono"><i class="fa-solid fa-key"></i></div>'+
      '<h3 id="dvcTitulo">Clave del PDF</h3>'+
      '<div data-r="c"><div class="dvc-cargando"><span class="loader loader-dark"></span> Consultando la clave…</div></div>'+
    '</div></div>';
  document.body.appendChild(ov);
  var q=function(r){ return ov.querySelector('[data-r="'+r+'"]'); };
  var cont=q('c');
  function cerrar(){ document.removeEventListener('keydown', tecla); ov.classList.add('closing'); setTimeout(function(){ if(ov.parentNode) ov.parentNode.removeChild(ov); }, 190); }
  function tecla(e){ if(e.key==='Escape') cerrar(); }
  document.addEventListener('keydown', tecla);
  ov.addEventListener('click', function(e){ if(e.target===ov) cerrar(); });
  q('x').addEventListener('click', cerrar);

  function mostrar(r){
    var vis=String(r.clave).replace(/^(\d{3})(\d{3})$/, '$1 $2');
    cont.innerHTML=
      (r.descripcion?'<p class="dvc-desc">'+escapeHtml(r.descripcion)+'</p>':'')+
      '<div class="dvc-clave" aria-label="Clave '+escapeHtml(String(r.clave).split('').join(' '))+'">'+escapeHtml(vis)+'</div>'+
      '<div class="dvc-acc">'+
        '<button type="button" class="btn btn-primary" data-r="cp"><i class="fa-regular fa-copy"></i> Copiar clave</button>'+
        '<button type="button" class="btn btn-outline" data-r="cx">Cerrar</button>'+
      '</div>'+
      '<p class="dvc-nota"><i class="fa-solid fa-shield-halved"></i> Compártala solo con quien deba ver el documento.</p>';
    q('cp').addEventListener('click', function(){ progCopiar(String(r.clave), 'Clave'); });
    q('cx').addEventListener('click', cerrar);
  }
  function aviso(icono, texto, conGenerar){
    cont.innerHTML='<div class="dvc-aviso"><i class="fa-solid '+icono+'"></i><span>'+escapeHtml(texto)+'</span></div>'+
      '<div class="dvc-acc">'+
        (conGenerar?'<button type="button" class="btn btn-primary" data-r="gen"><i class="fa-solid fa-wand-magic-sparkles"></i> Generar nueva clave</button>':'')+
        '<button type="button" class="btn btn-outline" data-r="cx">Cerrar</button>'+
      '</div>'+
      (conGenerar?'<p class="dvc-nota">La clave anterior dejará de funcionar. El código QR impreso <strong>no cambia</strong>.</p>':'');
    q('cx').addEventListener('click', cerrar);
    var g=q('gen'); if(g) g.addEventListener('click', generar);
  }
  function generar(){
    cont.innerHTML='<div class="dvc-cargando"><span class="loader loader-dark"></span> Generando una nueva clave…</div>';
    google.script.run.withSuccessHandler(function(res){
      if(!res || !res.success) return aviso('fa-circle-xmark', (res&&res.message)||'No se pudo generar la clave', false);
      showToast('Nueva clave generada. La anterior ya no funciona.','success');
      mostrar({clave:res.claveGenerada});
      if(document.getElementById('despHistCont')) cargarDespHistorial();
      if(window._despDetalleActual===id && document.getElementById('despQrDet')) despVerDetalle(id);
    }).withFailureHandler(function(e){ aviso('fa-circle-xmark', 'Error: '+e.message, false); })
      .cambiarClavePdfDespacho(id, '__AUTO__', currentUser.usuario);
  }
  google.script.run.withSuccessHandler(function(r){
    if(!ov.parentNode) return;
    if(r && r.success && r.protegido) return mostrar(r);
    if(r && r.success) return aviso('fa-lock-open', r.message||'Este PDF no tiene clave.', false);
    aviso(r && r.codigo==='no_recuperable' ? 'fa-circle-info' : 'fa-circle-xmark', (r&&r.message)||'No se pudo consultar la clave', !!(r && r.puedeGenerar));
  }).withFailureHandler(function(e){ if(ov.parentNode) aviso('fa-circle-xmark', 'Error: '+e.message, false); })
    .verClavePdfDespacho(id, currentUser.usuario);
}

// Datos del registro masivo (hoja CargaDespachos) dentro del Detalle. El QR y el enlace son los del PDF.
function _despHtmlFichaDetalle(r){
  var f=r.ficha; if(!f) return '';
  var dato=function(et, v){ return v ? '<div><dt>'+et+'</dt><dd>'+escapeHtml(v)+'</dd></div>' : ''; };
  var pedido=String(f.pedido||'').split('\n').filter(function(l){ return l.trim(); });
  var conPdf=!!(r.pdf && r.pdf.existe);
  return '<div class="desp-pdf-panel desp-ficha-panel con-pdf">'+
    '<div class="desp-pdf-body">'+
      '<div class="desp-pdf-name"><i class="fa-solid fa-file-excel"></i> <span>Datos del registro masivo</span></div>'+
      '<div class="desp-pdf-meta">'+(conPdf
        ? '<span class="desp-clave-tag"><i class="fa-solid fa-file-pdf"></i> PDF generado</span> · Su código QR abre el PDF directo en Google Drive (abajo).'
        : '<span class="desp-clave-tag"><i class="fa-solid fa-triangle-exclamation"></i> Sin PDF</span> · Genere el PDF para obtener su código QR y su enlace de Google Drive.')+'</div>'+
      '<dl class="desp-ficha-datos">'+
        dato('Cliente', f.cliente)+dato('Fecha de despacho', f.fechaDespacho)+dato('Teléfono', f.telefono)+
        dato('Distrito', f.distrito)+dato('Zona', f.zona)+dato('Entrega', f.modoEntrega)+
        dato('Pago', f.modoPago)+((typeof f.importe==='number')?dato('Importe', _despMoneda(f.importe)):'')+
        (f.direccion?'<div class="ancho"><dt>Dirección</dt><dd>'+escapeHtml(f.direccion)+'</dd></div>':'')+
        (pedido.length?'<div class="ancho"><dt>Pedido</dt><dd>'+pedido.map(escapeHtml).join('<br>')+'</dd></div>':'')+
        (f.observacion?'<div class="ancho"><dt>Observación</dt><dd>'+escapeHtml(f.observacion)+'</dd></div>':'')+
      '</dl>'+
      (conPdf ? '' : '<div class="desp-pdf-acciones"><button class="btn btn-sm btn-primary" onclick="despGenerarPdfFicha()"><i class="fa-solid fa-file-pdf"></i> Generar PDF</button></div>')+
    '</div>'+
  '</div>';
}

function _despHtmlPdfDetalle(r){
  var puedeEditar=hasAction('editar');
  var p=r.pdf;
  var input='<input type="file" id="despPdfDetInput" accept="application/pdf,.pdf" hidden onchange="despAdjuntarPdfDetalle(\''+r.id+'\',this)">';
  var btnSubir=function(txt, icono){ return '<button class="btn btn-sm btn-primary" onclick="document.getElementById(\'despPdfDetInput\').click()"><i class="fa-solid '+icono+'"></i> '+txt+'</button>'; };
  if(!p){
    return '<div class="desp-pdf-panel vacio">'+input+
      '<span class="desp-pdf-ico"><i class="fa-regular fa-file-pdf"></i></span>'+
      '<span class="desp-pdf-txt"><strong>Sin documento PDF</strong><span>Adjunte un PDF para generar su código QR (con o sin clave).</span></span>'+
      btnSubir('Adjuntar PDF','fa-paperclip')+
    '</div>';
  }
  if(!p.existe){
    return '<div class="desp-pdf-panel vacio alerta">'+input+
      '<span class="desp-pdf-ico"><i class="fa-solid fa-triangle-exclamation"></i></span>'+
      '<span class="desp-pdf-txt"><strong>El PDF «'+escapeHtml(p.nombre)+'» ya no está disponible en Drive</strong>'+
      '<span>'+(puedeEditar?'Vuelva a subirlo: el código QR seguirá siendo el mismo.':'Pida a un usuario con permiso de edición que lo vuelva a subir.')+'</span></span>'+
      (puedeEditar?btnSubir('Subir de nuevo','fa-rotate'):'')+
    '</div>';
  }
  var avisos='';
  if(p.protegido && !p.qrVisor) avisos+='<div class="desp-pdf-aviso"><i class="fa-solid fa-link-slash"></i> No se pudo determinar la URL /exec del sistema: configúrela en «Link del visor QR» (Configuración → Empresa). Mientras tanto el QR abre Google Drive'+(p.protegido?' y <strong>no pedirá la clave</strong>.':'.')+'</div>';
  else if(!p.protegido && !p.publico) avisos+='<div class="desp-pdf-aviso"><i class="fa-solid fa-lock"></i> Drive no permitió compartir el archivo con «cualquier persona con el enlace»; el QR lo abrirá igualmente a través del visor del sistema.</div>';
  var estadoClave = p.protegido
    ? '<span class="desp-clave-tag on"><i class="fa-solid fa-lock"></i> Protegido con clave</span>'
    : '<span class="desp-clave-tag"><i class="fa-solid fa-lock-open"></i> Sin clave</span>';
  return '<div class="desp-pdf-panel">'+input+
    '<button type="button" class="desp-pdf-qr" id="despQrDet" onclick="despQRDesdeDetalle()" title="Ampliar código QR" aria-label="Ampliar código QR"></button>'+
    '<div class="desp-pdf-body">'+
      '<div class="desp-pdf-name"><i class="fa-solid fa-file-pdf"></i> <span>'+escapeHtml(p.nombre)+'</span></div>'+
      '<div class="desp-pdf-meta">'+estadoClave+(p.tamano?' · '+_despTamano(p.tamano):'')+' · '+(p.protegido?'Al escanear el código se pedirá la clave.':(p.qrTipo==='drive'?'Al escanear el código se abre el PDF directo en Google Drive.':'Al escanear el código se abre el PDF.'))+'</div>'+
      avisos+
      '<div class="desp-pdf-acciones">'+
        (p.protegido
          ? '<button class="btn btn-sm btn-primary" onclick="despAbrirPdfConClave()"><i class="fa-solid fa-lock"></i> Ver PDF</button>'
          : '<a class="btn btn-sm btn-primary" href="'+escapeHtml(p.drive)+'" target="_blank" rel="noopener"><i class="fa-solid fa-up-right-from-square"></i> Ver PDF</a>')+
        '<button class="btn btn-sm btn-outline" onclick="despQRDesdeDetalle()"><i class="fa-solid fa-qrcode"></i> QR y etiqueta</button>'+
        (!p.protegido && p.publico ? '<button class="btn btn-sm btn-outline" onclick="despTogglePreview(this)"><i class="fa-regular fa-eye"></i> Vista previa</button>' : '')+
        '<button class="btn btn-sm btn-outline" onclick="progCopiar(_despUrlArchivo(window._despDetalle.pdf),\'Enlace del PDF en Drive\')"><i class="fa-regular fa-copy"></i> Copiar enlace</button>'+
        ((p.protegido && _despPuedeVerClave(r)) ? '<button class="btn btn-sm btn-outline desp-verclave-btn" onclick="despVerClavePdf(\''+r.id+'\')"><i class="fa-solid fa-eye"></i> Ver clave</button>' : '')+
        (_despPuedeClave(r) ? '<button class="btn btn-sm btn-outline" onclick="despCambiarClave(\''+r.id+'\')"><i class="fa-solid fa-key"></i> '+(p.protegido?'Cambiar clave':'Poner clave')+'</button>' : '')+
        (puedeEditar
          ? '<button class="btn btn-sm btn-outline" onclick="document.getElementById(\'despPdfDetInput\').click()"><i class="fa-solid fa-rotate"></i> Reemplazar</button>'+
            '<button class="btn btn-sm btn-danger" onclick="despQuitarPdf(\''+r.id+'\')"><i class="fa-solid fa-trash-can"></i> Quitar</button>'
          : '')+
      '</div>'+
    '</div>'+
    '<div class="desp-pdf-preview" id="despPdfPrev" hidden></div>'+
  '</div>';
}

function despTogglePreview(btn){
  var box=document.getElementById('despPdfPrev'), r=window._despDetalle;
  if(!box || !r || !r.pdf) return;
  if(!box.hidden){ box.hidden=true; box.innerHTML=''; if(btn) btn.innerHTML='<i class="fa-regular fa-eye"></i> Vista previa'; return; }
  box.innerHTML='<iframe src="'+escapeHtml(r.pdf.preview)+'" title="Vista previa del PDF" loading="lazy" allow="autoplay"></iframe>';
  box.hidden=false;
  if(btn) btn.innerHTML='<i class="fa-regular fa-eye-slash"></i> Ocultar vista';
}

function _despEnviarPdf(id, p, clave, reemplazo){
  showLoading(reemplazo?'Reemplazando el PDF...':'Subiendo el PDF y generando el código QR...');
  var archivo={nombre:p.nombre, dataUrl:p.dataUrl};
  if(clave!==undefined) archivo.clave=clave;
  google.script.run.withSuccessHandler(function(res){
    hideLoading();
    if(res && res.claveEnUso && !reemplazo){ _despModalAdjuntar(id, p, res.message); return; }
    if(!res || !res.success) return showToast((res&&res.message)||'No se pudo subir el PDF','error');
    showToast(res.message, (res.reemplazo && !res.mismoQR) ? 'warning' : 'success');
    if(res.aviso) setTimeout(function(){ showToast(res.aviso,'warning'); }, 400);
    if(res.claveGenerada) _despMostrarQRDe(id, {titulo:'✅ PDF adjuntado', claveGenerada:res.claveGenerada, volver:true});
    else despVerDetalle(id);
    if(document.getElementById('despHistCont')) cargarDespHistorial();
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message,'error'); })
    .subirPdfDespacho(id, archivo, currentUser.usuario);
}

function despAdjuntarPdfDetalle(id, input){
  var f=input.files && input.files[0]; input.value='';
  if(!f) return;
  var actual=(window._despDetalle && window._despDetalle.pdf) || null;
  _despLeerPdf(f, async function(p){
    if(actual){
      // Reemplazo: se conservan el QR y la clave actual.
      var ok=await confirmSystem('Se reemplazará «'+actual.nombre+'» por «'+p.nombre+'».\n\n'+(actual.protegido?'El código QR y su clave no cambian.':'Se conservará el mismo archivo de Drive, así que el código QR no cambia.'), {titulo:'Reemplazar PDF', textoConfirmar:'Reemplazar'});
      if(!ok) return;
      _despEnviarPdf(id, p, undefined, true);
      return;
    }
    // Primer PDF: permite definir la clave antes de subirlo.
    _despModalAdjuntar(id, p, '');
  });
}

function _despModalAdjuntar(id, p, error){
  window._despPdfDet={id:id, p:p};
  showModal('📎 Adjuntar PDF',
    '<div class="desp-pdf-chip" style="margin-bottom:12px;"><span class="desp-pdf-ico"><i class="fa-solid fa-file-pdf"></i></span>'+
    '<span class="desp-pdf-txt"><strong>'+escapeHtml(p.nombre)+'</strong><span>'+_despTamano(p.tamano)+'</span></span></div>'+
    (error?'<div class="desp-pdf-aviso" style="background:var(--danger-soft);color:var(--danger);"><i class="fa-solid fa-circle-xmark"></i> '+escapeHtml(error)+'</div>':'')+
    _despHtmlCampoClave('despDetClave')+
    '<div style="display:flex;gap:10px;margin-top:16px;flex-wrap:wrap;">'+
      '<button class="btn btn-primary" onclick="despConfirmarAdjuntar()"><i class="fa-solid fa-cloud-arrow-up"></i> Subir y generar QR</button>'+
      '<button class="btn btn-outline" onclick="despVerDetalle(\''+escapeHtml(id)+'\')">Cancelar</button>'+
    '</div>');
  if(error) setTimeout(function(){ var r=document.querySelector('#despDetClave input[value="manual"]'); if(r){ r.checked=true; _despModoClave('despDetClave'); } }, 50);
}

// ---------- Ventana emergente de clave (dentro del sistema) ----------
// Pide la clave del PDF, la valida en el servidor y abre el archivo en Google Drive.
function despAbrirPdfConClave(){
  var ov=document.createElement('div');
  ov.className='modal-overlay desp-clave-ov';
  ov.style.zIndex='2100';
  ov.innerHTML='<div class="modal desp-clave-ventana" role="dialog" aria-modal="true" aria-labelledby="dcvTitulo">'+
    '<div class="desp-clave-cuerpo">'+
      '<button type="button" class="desp-clave-cerrar" data-r="x" aria-label="Cerrar"><i class="fa-solid fa-xmark"></i></button>'+
      '<div class="desp-clave-icono"><i class="fa-solid fa-lock"></i></div>'+
      '<h3 id="dcvTitulo">Documento protegido</h3>'+
      '<p>Ingrese la clave del documento para abrirlo.</p>'+
      '<form data-r="f" autocomplete="off" novalidate>'+
        '<div class="desp-clave-in"><input type="password" class="form-input" data-r="i" maxlength="64" placeholder="Clave del documento" autocapitalize="off" spellcheck="false" aria-label="Clave del documento">'+
        '<button type="button" class="desp-clave-ojo" data-r="o" aria-label="Mostrar clave"><i class="fa-regular fa-eye"></i></button></div>'+
        '<div data-r="m" role="alert" aria-live="assertive"></div>'+
        '<button type="submit" class="btn btn-primary" data-r="b" style="width:100%;margin-top:12px;justify-content:center;"><i class="fa-solid fa-unlock-keyhole"></i> Abrir documento</button>'+
      '</form>'+
    '</div></div>';
  document.body.appendChild(ov);
  var q=function(r){ return ov.querySelector('[data-r="'+r+'"]'); };
  var inp=q('i'), msg=q('m'), btn=q('b'), ocupado=false;
  function cerrar(){ document.removeEventListener('keydown', tecla); ov.classList.add('closing'); setTimeout(function(){ if(ov.parentNode) ov.parentNode.removeChild(ov); }, 190); }
  function tecla(e){ if(e.key==='Escape') cerrar(); }
  function error(t){ msg.innerHTML='<div class="desp-clave-error"><i class="fa-solid fa-circle-xmark"></i> '+escapeHtml(t)+'</div>'; inp.value=''; inp.focus();
    var c=inp.parentNode; c.classList.remove('sacudir'); void c.offsetWidth; c.classList.add('sacudir'); }
  document.addEventListener('keydown', tecla);
  ov.addEventListener('click', function(e){ if(e.target===ov) cerrar(); });
  q('x').addEventListener('click', cerrar);
  q('o').addEventListener('click', function(){ var ver=inp.type==='password'; inp.type=ver?'text':'password'; this.innerHTML=ver?'<i class="fa-regular fa-eye-slash"></i>':'<i class="fa-regular fa-eye"></i>'; inp.focus(); });
  q('f').addEventListener('submit', function(ev){
    ev.preventDefault();
    if(ocupado) return;
    var clave=inp.value;
    if(!clave.trim()) return error('Ingrese la clave');
    ocupado=true; btn.disabled=true; btn.innerHTML='<span class="loader" style="width:16px;height:16px;border-width:2px;"></span> Verificando…'; msg.innerHTML='';
    google.script.run.withSuccessHandler(function(r){
      ocupado=false; btn.disabled=false; btn.innerHTML='<i class="fa-solid fa-unlock-keyhole"></i> Abrir documento';
      if(!r || !r.success) return error(r && r.codigo==='clave' ? 'Clave incorrecta' : ((r && r.message) || 'No se pudo validar la clave'));
      var w=null;
      try{ w=window.open(r.url, '_blank'); if(w) w.opener=null; }catch(e){}
      if(w){ cerrar(); return; }
      // El navegador bloqueó la ventana: se ofrece el enlace para abrirlo con un clic
      q('f').innerHTML='<div class="desp-clave-ok"><i class="fa-solid fa-circle-check"></i> Clave correcta</div>'+
        '<a class="btn btn-primary" href="'+escapeHtml(r.url)+'" target="_blank" rel="noopener" style="width:100%;margin-top:12px;justify-content:center;"><i class="fa-solid fa-file-pdf"></i> Abrir '+escapeHtml(r.nombre||'documento')+'</a>';
      var a=q('f').querySelector('a'); if(a) a.addEventListener('click', function(){ setTimeout(cerrar, 300); });
    }).withFailureHandler(function(e){
      ocupado=false; btn.disabled=false; btn.innerHTML='<i class="fa-solid fa-unlock-keyhole"></i> Abrir documento';
      error('Error: '+e.message);
    }).qrPdfClave(clave, '');
  });
  setTimeout(function(){ inp.focus(); }, 120);
}

function despConfirmarAdjuntar(){
  var d=window._despPdfDet; if(!d) return;
  var cl=_despLeerClave('despDetClave');
  if(cl.error) return showToast(cl.error,'warning');
  window._despPdfDet=null;
  _despEnviarPdf(d.id, d.p, cl.valor, false);
}

// Poner, cambiar o quitar la clave del QR
function despCambiarClave(id){
  var r=window._despDetalle; if(!r || !r.pdf) return;
  var prot=!!r.pdf.protegido;
  showModal(prot?'🔑 Cambiar clave del QR':'🔒 Proteger el PDF con clave',
    '<p style="font-size:0.88em;color:var(--text-light);margin:0 0 12px;line-height:1.55;">'+
      (prot?'El PDF está protegido. Genere una clave nueva, escriba una, o quítela para que el QR abra el PDF <strong>sin pedir clave</strong>.'
           :'Al escanear el QR se pedirá esta clave antes de mostrar el PDF.')+
      (prot?' Si cambia la clave, el código QR impreso no cambia; si la quita, el QR pasará a abrir el PDF directo en Drive y deberá volver a imprimir la etiqueta.'
           :' <strong>Atención:</strong> el código QR cambiará (pasa de abrir Drive directamente a pedir la clave), así que deberá volver a imprimir la etiqueta.')+
      ' La clave debe ser <strong>única</strong>: no puede repetirse en otro despacho.</p>'+
    _despHtmlCampoClave('despNuevaClave', {etiqueta: prot?'Nueva clave':'Clave', sinClave: prot, textoSin:'Quitar clave', textoAuto: prot?'Generar nueva':'Automática'})+
    '<p style="font-size:0.78em;color:var(--text-light);margin:8px 0 0;">La clave se guarda cifrada: puede consultarla cuando quiera con «Ver clave».</p>'+
    '<div style="display:flex;gap:10px;margin-top:16px;flex-wrap:wrap;">'+
      '<button class="btn btn-primary" onclick="despGuardarClave(\''+escapeHtml(id)+'\')"><i class="fa-solid fa-floppy-disk"></i> Guardar</button>'+
      '<button class="btn btn-outline" onclick="despVerDetalle(\''+escapeHtml(id)+'\')">Cancelar</button>'+
    '</div>');
}

async function despGuardarClave(id){
  var r=window._despDetalle||{};
  var cl=_despLeerClave('despNuevaClave');
  if(cl.error) return showToast(cl.error,'warning');
  var clave=cl.valor;
  if(cl.modo==='ninguna'){
    var ok=await confirmSystem('¿Quitar la clave? Cualquier persona que escanee el QR podrá ver el PDF.', {titulo:'Quitar clave', textoConfirmar:'Quitar clave', peligro:true});
    if(!ok) return;
  }
  showLoading('Guardando la clave...');
  google.script.run.withSuccessHandler(function(res){
    hideLoading();
    showToast((res&&res.message)||'Listo', (res&&res.success)?((res.cambioQR&&res.protegido)?'warning':'success'):'error');
    if(res && res.success){
      if(res.claveGenerada) _despMostrarQRDe(id, {titulo:'🔑 Nueva clave generada', claveGenerada:res.claveGenerada, volver:true});
      else despVerDetalle(id);
      if(document.getElementById('despHistCont')) cargarDespHistorial();
    }
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message,'error'); })
    .cambiarClavePdfDespacho(id, clave, currentUser.usuario);
}

async function despQuitarPdf(id){
  var ok=await confirmSystem('¿Quitar el PDF de este despacho?\n\nEl archivo se enviará a la papelera de Drive y su código QR dejará de funcionar.', {peligro:true, titulo:'Quitar PDF', textoConfirmar:'Quitar PDF'});
  if(!ok) return;
  showLoading('Quitando el PDF...');
  google.script.run.withSuccessHandler(function(res){
    hideLoading();
    showToast((res&&res.message)||'Listo', (res&&res.success)?'success':'error');
    if(res && res.success){ despVerDetalle(id); if(document.getElementById('despHistCont')) cargarDespHistorial(); }
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message,'error'); })
    .quitarPdfDespacho(id, currentUser.usuario);
}

// Enlace que codifica el QR (con clave: ventana de clave; sin clave: Drive) y enlace del archivo (siempre Drive).
function _despUrlQrDe(p){ return (p && (p.qr || p.ver)) || ''; }
function _despUrlArchivo(p){
  if(!p) return '';
  if(p.drive) return p.drive;
  if(p.id) return 'https://drive.google.com/file/d/'+p.id+'/view';
  return p.ver || '';
}

function despQRDesdeLista(id){
  var r=(window._despHist||[]).find(function(x){ return String(x.id)===String(id); });
  if(!r || !r.pdfId || !r.qrUrl) return despVerDetalle(id);
  despMostrarQR({id:r.id, descripcion:r.descripcion, categoria:r.categoria, fecha:r.fecha,
    pdf:{id:r.pdfId, nombre:r.pdfNombre, qr:r.qrUrl, drive:'https://drive.google.com/file/d/'+r.pdfId+'/view', protegido:!!r.pdfProtegido}});
}

function despQRDesdeDetalle(){
  var r=window._despDetalle; if(!r || !r.pdf) return;
  despMostrarQR(r, {volver:true});
}

// Ventana del código QR: ver, copiar, compartir, descargar o imprimir la etiqueta.
function despMostrarQR(d, opts){
  if(!d || !d.pdf) return;
  opts=opts||{};
  window._despQR=d;
  var p=d.pdf;
  var meta=[d.categoria, d.fecha, d.id?('ID '+d.id):''].filter(Boolean).map(escapeHtml).join(' · ');
  var html='<div class="desp-qr-modal">'+
    (opts.claveGenerada?_despHtmlClaveGenerada(opts.claveGenerada):'')+
    (opts.aviso?'<div class="desp-pdf-aviso"><i class="fa-solid fa-lock"></i> '+escapeHtml(opts.aviso)+'</div>':'')+
    '<div class="desp-qr-card">'+
      '<div class="desp-qr-big" id="despQrGrande"></div>'+
      '<div class="desp-qr-cap"><i class="fa-solid fa-mobile-screen-button"></i> Escanee con la cámara para ver el PDF</div>'+
    '</div>'+
    '<div class="desp-qr-desc">'+escapeHtml(d.descripcion||'Despacho')+'</div>'+
    (meta?'<div class="desp-qr-meta">'+meta+'</div>':'')+
    '<div class="desp-qr-file"><i class="fa-solid fa-file-pdf"></i> '+escapeHtml(p.nombre||'Documento.pdf')+'</div>'+
    '<div class="desp-qr-clave">'+(p.protegido
      ? '<span class="desp-clave-tag on"><i class="fa-solid fa-lock"></i> Protegido con clave: se pedirá al escanear</span>'
      : '<span class="desp-clave-tag"><i class="fa-solid fa-lock-open"></i> Sin clave: el QR abre el PDF directo en Google Drive</span>')+'</div>'+
    (p.protegido?'<div id="despVisorEstado"></div>':'')+
    '<div class="desp-qr-link-tit"><i class="fa-brands fa-google-drive"></i> Enlace directo del archivo en Google Drive</div>'+
    '<div class="desp-qr-link">'+
      '<input type="text" class="form-input" readonly value="'+escapeHtml(_despUrlArchivo(p))+'" onclick="this.select()" aria-label="Enlace del PDF en Google Drive">'+
      '<button class="btn btn-sm btn-outline" onclick="progCopiar(_despUrlArchivo(window._despQR.pdf),\'Enlace del PDF en Drive\')"><i class="fa-regular fa-copy"></i> Copiar</button>'+
    '</div>'+
    '<div class="desp-qr-actions">'+
      (p.protegido
        ? '<button class="btn btn-primary" onclick="despAbrirPdfConClave()"><i class="fa-solid fa-lock"></i> Ver PDF</button>'
        : '<a class="btn btn-primary" href="'+escapeHtml(_despUrlArchivo(p))+'" target="_blank" rel="noopener"><i class="fa-solid fa-up-right-from-square"></i> Ver PDF</a>')+
      '<button class="btn btn-outline" onclick="despDescargarSoloQR()"><i class="fa-solid fa-qrcode"></i> Descargar solo QR</button>'+
      '<button class="btn btn-outline" onclick="despDescargarEtiqueta()"><i class="fa-solid fa-download"></i> Descargar etiqueta</button>'+
      '<button class="btn btn-outline" onclick="despImprimirEtiqueta()"><i class="fa-solid fa-print"></i> Imprimir etiqueta</button>'+
      (navigator.share?'<button class="btn btn-outline" onclick="despCompartirPdf()"><i class="fa-solid fa-share-nodes"></i> Compartir</button>':'')+
    '</div>'+
    '<p class="desp-qr-hint"><i class="fa-solid fa-circle-info"></i> Pegue la etiqueta en el paquete o en el documento físico. Quien escanee el código podrá ver el PDF sin iniciar sesión en el sistema'+(p.protegido?', siempre que ingrese la clave correcta.':'.')+'</p>'+
    (opts.volver?'<div class="desp-qr-volver"><button class="btn btn-outline btn-sm" onclick="despVerDetalle(\''+escapeHtml(d.id)+'\')"><i class="fa-solid fa-arrow-left"></i> Volver al detalle</button></div>':'')+
  '</div>';
  showModal(opts.titulo || '🔳 Código QR del documento', html);
  _despPintarQR('despQrGrande', _despUrlQrDe(p), 220);
  if(p.protegido) despRevisarVisorPublico('despVisorEstado', false);
}

// Comprueba que la ventana de clave (…/exec?pdf=clave) abra sin iniciar sesión; si no, explica cómo corregirlo.
function despRevisarVisorPublico(contId, forzar){
  var cont=document.getElementById(contId); if(!cont) return;
  if(forzar) cont.innerHTML='<div class="desp-visor-estado"><span class="loader loader-dark" style="width:14px;height:14px;border-width:2px;"></span> Comprobando la ventana de clave…</div>';
  google.script.run.withSuccessHandler(function(r){
    cont=document.getElementById(contId); if(!cont || !r) return;
    if(r.publico){
      cont.innerHTML = forzar ? '<div class="desp-visor-estado ok"><i class="fa-solid fa-circle-check"></i> '+escapeHtml(r.message)+'</div>' : '';
      return;
    }
    cont.innerHTML='<div class="desp-visor-estado mal"><i class="fa-solid fa-triangle-exclamation"></i><div><strong>La ventana de clave no es pública.</strong> '+escapeHtml(r.message)+
      (r.url?'<br><span style="word-break:break-all;opacity:.8;">'+escapeHtml(r.url)+'</span>':'')+
      '<br><button type="button" class="btn btn-sm btn-outline" style="margin-top:6px;" onclick="despRevisarVisorPublico(\''+contId+'\', true)"><i class="fa-solid fa-rotate"></i> Volver a comprobar</button></div></div>';
  }).withFailureHandler(function(e){
    cont=document.getElementById(contId);
    if(cont && forzar) cont.innerHTML='<div class="desp-visor-estado mal"><i class="fa-solid fa-triangle-exclamation"></i> No se pudo comprobar: '+escapeHtml(e.message)+'</div>';
  }).verificarVisorPublico(!!forzar);
}

function despCompartirPdf(){
  var d=window._despQR; if(!d) return;
  var url=_despUrlQrDe(d.pdf);
  try{
    navigator.share({title:'Despacho: '+(d.descripcion||''), text:'Documento PDF del despacho', url:url})
      .catch(function(e){ if(!e || e.name!=='AbortError') progCopiar(url,'Enlace del PDF'); });
  }catch(e){ progCopiar(url,'Enlace del PDF'); }
}

// Recorta un texto con "…" para que quepa en el ancho indicado.
function _despAjustar(g, texto, ancho){
  texto=String(texto||'');
  if(g.measureText(texto).width<=ancho) return texto;
  while(texto.length>1 && g.measureText(texto+'…').width>ancho) texto=texto.slice(0,-1);
  return texto.replace(/\s+$/,'')+'…';
}
function _despLineas(g, texto, ancho, max){
  var palabras=String(texto||'').split(/\s+/).filter(Boolean), lineas=[], actual='';
  for(var i=0;i<palabras.length;i++){
    var prueba=actual?actual+' '+palabras[i]:palabras[i];
    if(g.measureText(prueba).width<=ancho || !actual){ actual=prueba; continue; }
    lineas.push(actual); actual=palabras[i];
    if(lineas.length===max){ actual=''; lineas[max-1]=_despAjustar(g, lineas[max-1]+' '+palabras.slice(i).join(' '), ancho); break; }
  }
  if(actual) lineas.push(actual);
  return lineas.slice(0,max).map(function(l){ return _despAjustar(g,l,ancho); });
}

// ---------- Imprimir QR masivo ----------
// PDF A4 con los códigos QR de los despachos MOSTRADOS (según el filtro aplicado):
// 12 por hoja (3 columnas × 4 filas), solo el QR con la descripción debajo.
// Cada celda tiene siempre el mismo tamaño, aunque haya menos de 12 códigos.
var DESP_MASIVO = { cols:3, filas:4, margen:10, sep:4, pagW:210, pagH:297 };   // milímetros
var _despPdfLibPromesa = null;

function _despCargarJsPDF(){
  if(window.jspdf && window.jspdf.jsPDF) return Promise.resolve(true);
  if(_despPdfLibPromesa) return _despPdfLibPromesa;
  function cargar(src){
    return new Promise(function(res){
      var sc=document.createElement('script'); sc.src=src; sc.async=true;
      sc.onload=function(){ res(!!(window.jspdf && window.jspdf.jsPDF)); }; sc.onerror=function(){ res(false); };
      document.head.appendChild(sc);
    });
  }
  _despPdfLibPromesa=cargar('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js')
    .then(function(ok){ return ok || cargar('https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js'); })
    .then(function(ok){ if(!ok) _despPdfLibPromesa=null; return ok; });
  return _despPdfLibPromesa;
}

function _despMasivoCelda(){
  var M=DESP_MASIVO;
  var w=(M.pagW-2*M.margen-(M.cols-1)*M.sep)/M.cols, h=(M.pagH-2*M.margen-(M.filas-1)*M.sep)/M.filas;
  return {w:w, h:h};
}

// Celda: QR + descripción (hasta 2 líneas), con la misma proporción que la celda del PDF.
function _despCeldaQR(d, logo){
  var cel=_despMasivoCelda();
  var W=720, H=Math.round(W*cel.h/cel.w), pad=26, F='"Plus Jakarta Sans", Arial, sans-serif';
  var fuente=31, alto=40, zonaTxt=10+fuente+alto+10;
  var sup=d.id ? 14 : pad, arriba=d.id ? 82 : 0;
  var ladoMax=Math.min(W-2*pad, H-sup-arriba-zonaTxt);
  var c=document.createElement('canvas'); c.width=W; c.height=H;
  var g=c.getContext('2d');
  g.fillStyle='#ffffff'; g.fillRect(0,0,W,H);
  if(d.id) _despPintarIdQR(g, d.id, W/2, sup, 46);
  // El QR se dibuja a su tamaño nativo (módulos de píxeles enteros, sin estirar): bordes nítidos al imprimir
  // Vectorial (PDF masivo): el QR ocupa todo el espacio disponible; se genera a 3× solo para el recuadro del logo.
  var qr=_despQRCanvas(d.qr, d.vectorial ? ladoMax*3 : ladoMax, logo), lado=d.vectorial ? ladoMax : Math.min(qr.width, ladoMax);
  var yQr=sup+arriba+Math.max(0, Math.floor((ladoMax-lado)/2));
  var xQr=Math.round((W-lado)/2);
  c._qr={canvas:qr, x:xQr, y:yQr, lado:lado, W:W, H:H};
  if(!d.vectorial){
    g.imageSmoothingEnabled=false;
    g.drawImage(qr, xQr, yQr, lado, lado);
    g.imageSmoothingEnabled=true;
  }
  g.fillStyle='#0f2a28'; g.font='700 '+fuente+'px '+F; g.textAlign='center'; g.textBaseline='alphabetic';
  var lineas=_despLineas(g, d.descripcion||'Despacho', W-2*pad, 2);
  var y0=yQr+lado+10+fuente + (lineas.length===1 ? Math.round(alto/2) : 0);
  lineas.forEach(function(l,i){ g.fillText(l, W/2, y0+i*alto); });
  return c;
}

// Dibuja el QR de la celda como módulos vectoriales en el PDF (nítido a cualquier
// resolución de impresión) y encima, como imagen, solo el recuadro central (logo/PDF).
function _despQRVectorPdf(doc, q, x, y, k, alias){
  var meta=q && q.canvas && q.canvas._qrMeta;
  if(!meta){ if(q && q.canvas) doc.addImage(q.canvas.toDataURL('image/png'),'PNG', x+q.x*k, y+q.y*k, q.lado*k, q.lado*k, alias, 'FAST'); return; }
  var s=q.lado/q.canvas.width;   // píxeles del lienzo del QR → píxeles de la celda
  var n=meta.n, esc=meta.esc*s, mod=esc*k, x0=x+(q.x+meta.margen*esc)*k, y0=y+(q.y+meta.margen*esc)*k, solape=mod*0.02;
  doc.setFillColor(11,47,44);
  for(var r=0;r<n;r++){
    var c0=-1;
    for(var col=0;col<=n;col++){
      var osc=col<n && meta.qr.isDark(r,col);
      if(osc && c0<0) c0=col;
      else if(!osc && c0>=0){ doc.rect(x0+c0*mod, y0+r*mod, (col-c0)*mod+solape, mod+solape, 'F'); c0=-1; }
    }
  }
  var ce=meta.centro, cv=document.createElement('canvas');
  cv.width=Math.ceil(ce.w); cv.height=Math.ceil(ce.h);
  cv.getContext('2d').drawImage(q.canvas, ce.x, ce.y, cv.width, cv.height, 0, 0, cv.width, cv.height);
  doc.addImage(cv.toDataURL('image/png'),'PNG', x+(q.x+ce.x*s)*k, y+(q.y+ce.y*s)*k, cv.width*s*k, cv.height*s*k, alias, 'FAST');
}

async function despImprimirQRMasivo(listaPropia, etiquetaFiltro){
  var propia=Array.isArray(listaPropia);
  var lista=propia ? listaPropia : (window._despHist||[]);
  if((!propia && !document.getElementById('despHistCont')) || !lista.length) return showToast('No hay despachos en la lista. Ajuste el filtro.','warning');
  var conQR=lista.filter(function(r){ return !!r.qrUrl; });
  var sinQR=lista.length-conQR.length;
  if(!conQR.length) return showToast('Ninguno de los '+lista.length+' despachos mostrados tiene PDF con código QR.','warning');
  var M=DESP_MASIVO, porHoja=M.cols*M.filas, hojas=Math.ceil(conQR.length/porHoja);
  var ok=await confirmSystem(
    'Se generará un PDF con '+conQR.length+(conQR.length===1?' código QR':' códigos QR')+' de los despachos mostrados en '+hojas+(hojas===1?' hoja':' hojas')+' A4 ('+porHoja+' por hoja).'+
    (sinQR ? '\n\n'+sinQR+(sinQR===1?' despacho no tiene':' despachos no tienen')+' código QR (sin PDF) y no se '+(sinQR===1?'incluye':'incluyen')+'.' : ''),
    {titulo:'Imprimir QR masivo', textoConfirmar:'Generar PDF'});
  if(!ok) return;
  showLoading('Preparando los códigos QR...');
  try{
    var res=await Promise.all([_despCargarQR(), _despCargarLogo(), _despCargarJsPDF()]);
    if(!res[0]) throw new Error('no se pudo cargar el generador de QR');
    if(!res[2]) throw new Error('no se pudo cargar el generador de PDF. Revise su conexión.');
    var logo=res[1];
    if(document.fonts && document.fonts.load){ try{ await document.fonts.load('700 34px "Plus Jakarta Sans"'); }catch(eF){} }
    var doc=new window.jspdf.jsPDF({orientation:'portrait', unit:'mm', format:'a4', compress:true});
    var cel=_despMasivoCelda();
    var filtro=etiquetaFiltro || _despDescribirFiltro();
    for(var i=0;i<conQR.length;i++){
      var pos=i%porHoja;
      if(i>0 && pos===0) doc.addPage();
      if(pos===0) _despMasivoPie(doc, Math.floor(i/porHoja)+1, hojas, filtro);
      if(i%4===0){ _despLoadingTexto('Generando código '+(i+1)+' de '+conQR.length+'…'); await new Promise(function(r){ setTimeout(r,0); }); }
      var r=conQR[i];
      var c=_despCeldaQR({qr:r.qrUrl, descripcion:r.descripcion, id:r.id, vectorial:true}, logo);
      var col=pos%M.cols, fila=Math.floor(pos/M.cols);
      var x=M.margen+col*(cel.w+M.sep), y=M.margen+fila*(cel.h+M.sep);
      doc.addImage(c.toDataURL('image/png'), 'PNG', x, y, cel.w, cel.h, 'qr'+i, 'FAST');
      _despQRVectorPdf(doc, c._qr, x, y, cel.w/c._qr.W, 'qrc'+i);
      // Guía de corte muy tenue
      doc.setDrawColor(205,214,212); doc.setLineWidth(0.15);
      if(doc.setLineDashPattern) doc.setLineDashPattern([1.2,1.2],0);
      doc.roundedRect(x, y, cel.w, cel.h, 2, 2, 'S');
      if(doc.setLineDashPattern) doc.setLineDashPattern([],0);
    }
    var nombre='QR_Despachos_'+_despHoyISO()+'.pdf';
    var blob=doc.output('blob');
    hideLoading();
    _despMasivoListo(blob, nombre, conQR.length, hojas, sinQR);
  }catch(e){
    hideLoading();
    showToast('No se pudo generar el PDF: '+(e && e.message || e),'error');
  }
}

function _despLoadingTexto(t){
  var el=document.querySelector('#loadingOverlay p, #loadingOverlay .loading-text, .loading-overlay p');
  if(el) el.textContent=t; else showLoading(t);
}

function _despDescribirFiltro(){
  var v=function(id){ var el=document.getElementById(id); return el?String(el.value||'').trim():''; };
  var fmt=function(iso){ var m=iso.match(/^(\d{4})-(\d{2})-(\d{2})$/); return m?m[3]+'/'+m[2]+'/'+m[1]:iso; };
  var d=v('despFDesde'), h=v('despFHasta'), partes=[];
  if(d && h) partes.push(d===h ? fmt(d) : fmt(d)+' al '+fmt(h));
  else if(d) partes.push('desde '+fmt(d)); else if(h) partes.push('hasta '+fmt(h)); else partes.push('todas las fechas');
  if(v('despFCategoria')) partes.push(v('despFCategoria'));
  if(v('despFTexto')) partes.push('«'+v('despFTexto')+'»');
  return partes.join(' · ');
}

// Pie discreto en el margen inferior (no ocupa espacio de las celdas)
function _despMasivoPie(doc, pagina, total, filtro){
  var M=DESP_MASIVO;
  var empresa=(typeof currentConfig!=='undefined' && currentConfig && currentConfig.NombreEmpresa) || '';
  doc.setFont('helvetica','normal'); doc.setFontSize(7); doc.setTextColor(140,155,152);
  var txt=(empresa?empresa+' · ':'')+'Despachos · '+filtro;
  doc.text(doc.splitTextToSize(txt, 150)[0], M.margen, M.pagH-4);
  doc.text('Hoja '+pagina+' de '+total, M.pagW-M.margen, M.pagH-4, {align:'right'});
}

function _despMasivoListo(blob, nombre, n, hojas, sinQR){
  var url=URL.createObjectURL(blob);
  window._despMasivo={url:url, nombre:nombre};
  // Descarga inmediata
  var a=document.createElement('a'); a.href=url; a.download=nombre;
  document.body.appendChild(a); a.click(); a.parentNode.removeChild(a);
  showModal('🖨️ Imprimir QR masivo',
    '<div class="desp-masivo-ok">'+
      '<div class="dmo-ico"><i class="fa-solid fa-file-pdf"></i></div>'+
      '<div><strong>'+escapeHtml(nombre)+'</strong>'+
      '<span>'+n+(n===1?' código QR':' códigos QR')+' · '+hojas+(hojas===1?' hoja':' hojas')+' A4 · 12 por hoja · '+_despTamano(blob.size)+'</span>'+
      (sinQR?'<span class="dmo-nota"><i class="fa-solid fa-circle-info"></i> '+sinQR+(sinQR===1?' despacho sin PDF no se incluyó.':' despachos sin PDF no se incluyeron.')+'</span>':'')+
      '</div></div>'+
    '<p style="font-size:0.85em;color:var(--text-light);margin:12px 0 0;line-height:1.55;">El PDF se descargó. Al imprimir, elija tamaño <strong>A4</strong> y escala <strong>100 %</strong> (tamaño real) para que los códigos conserven su medida. Las líneas punteadas sirven de guía para recortar.</p>'+
    '<div style="display:flex;gap:10px;margin-top:16px;flex-wrap:wrap;">'+
      '<button class="btn btn-primary" onclick="despMasivoAbrir()"><i class="fa-solid fa-print"></i> Abrir para imprimir</button>'+
      '<button class="btn btn-outline" onclick="despMasivoDescargar()"><i class="fa-solid fa-download"></i> Descargar de nuevo</button>'+
      '<button class="btn btn-outline" onclick="closeModal()">Cerrar</button>'+
    '</div>');
}
function despMasivoAbrir(){
  var m=window._despMasivo; if(!m) return;
  var w=null; try{ w=window.open(m.url, '_blank'); }catch(e){}
  if(!w) despMasivoDescargar();
}
function despMasivoDescargar(){
  var m=window._despMasivo; if(!m) return;
  var a=document.createElement('a'); a.href=m.url; a.download=m.nombre;
  document.body.appendChild(a); a.click(); a.parentNode.removeChild(a);
}

// Etiqueta imprimible (900×1240 px ≈ 8 × 11 cm a 300 ppp)
function _despEtiqueta(d){
  var logo=null;
  return Promise.all([_despCargarQR(), _despCargarLogo()]).then(function(res){
    if(!res[0]) throw new Error('no se pudo cargar el generador de QR');
    logo=res[1];
    if(!document.fonts || !document.fonts.load) return;
    return Promise.all([
      document.fonts.load('800 44px "Plus Jakarta Sans"'), document.fonts.load('600 26px "Plus Jakarta Sans"'),
      document.fonts.load('900 40px "Font Awesome 6 Free"')
    ]).catch(function(){});
  }).then(function(){
    var W=900, H=1240, F='"Plus Jakarta Sans", Arial, sans-serif';
    var c=document.createElement('canvas'); c.width=W; c.height=H;
    var g=c.getContext('2d');
    g.fillStyle='#ffffff'; g.fillRect(0,0,W,H);
    // Marco y encabezado
    g.save(); _despRect(g,6,6,W-12,H-12,40); g.clip();
    var grad=g.createLinearGradient(0,0,W,200); grad.addColorStop(0,'#0f766e'); grad.addColorStop(1,'#134e4a');
    g.fillStyle=grad; g.fillRect(0,0,W,196);
    g.fillStyle='#eef6f4'; g.fillRect(0,H-96,W,96);
    g.restore();
    g.strokeStyle='#cfdcd9'; g.lineWidth=4; _despRect(g,6,6,W-12,H-12,40); g.stroke();

    var hayIcono=document.fonts && document.fonts.check && document.fonts.check('900 40px "Font Awesome 6 Free"');
    var xTxt=70;
    if(hayIcono){
      g.fillStyle='rgba(255,255,255,0.16)'; g.beginPath(); g.arc(112,98,52,0,Math.PI*2); g.fill();
      g.fillStyle='#ffffff'; g.font='900 46px "Font Awesome 6 Free"'; g.textAlign='center'; g.textBaseline='middle';
      g.fillText('',112,100);
      xTxt=190;
    }
    g.textAlign='left'; g.textBaseline='alphabetic';
    g.fillStyle='rgba(255,255,255,0.78)'; g.font='700 24px '+F;
    g.fillText('DOCUMENTO DE DESPACHO', xTxt, 82);
    g.fillStyle='#ffffff'; g.font='800 44px '+F;
    var empresa=(typeof currentConfig!=='undefined' && currentConfig && currentConfig.NombreEmpresa) || 'Sistema de Solicitudes';
    g.fillText(_despAjustar(g, empresa, W-xTxt-60), xTxt, 140);

    // Código QR
    var qr=_despQRCanvas(_despUrlQrDe(d.pdf), 640, logo);
    g.imageSmoothingEnabled=false;
    g.drawImage(qr, 140, 226, 620, 620);
    g.imageSmoothingEnabled=true;

    g.textAlign='center';
    g.fillStyle='#0f766e';
    if(d.pdf.protegido){
      // Aviso de clave: candado + texto, centrados
      var cap='Escanee e ingrese la clave para ver el PDF';
      g.font='800 29px '+F;
      var tw=g.measureText(cap).width, ic=hayIcono?40:0, x0=W/2-(tw+ic)/2;
      if(hayIcono){ g.font='900 27px "Font Awesome 6 Free"'; g.textAlign='left'; g.fillText('\uf023', x0, 902); g.font='800 29px '+F; }
      g.textAlign='left'; g.fillText(cap, x0+ic, 902); g.textAlign='center';
    } else {
      g.font='800 34px '+F;
      g.fillText('Escanee para ver el documento PDF', W/2, 902);
    }
    g.fillStyle='#0f2a28'; g.font='700 30px '+F;
    _despLineas(g, d.descripcion||'Despacho', W-140, 2).forEach(function(l,i){ g.fillText(l, W/2, 962+i*40); });
    g.fillStyle='#5b706d'; g.font='600 24px '+F;
    var meta=[d.categoria, d.fecha, d.id?('ID '+d.id):''].filter(Boolean).join('  ·  ');
    if(meta) g.fillText(_despAjustar(g, meta, W-140), W/2, 1062);
    g.fillStyle='#8fa3a0'; g.font='500 22px '+F;
    g.fillText(_despAjustar(g, 'PDF: '+(d.pdf.nombre||'Documento.pdf'), W-140), W/2, 1100);
    g.fillStyle='#5b706d'; g.font='600 21px '+F;
    var sistema=(typeof currentConfig!=='undefined' && currentConfig && currentConfig.NombreSistema) || 'Sistema de Solicitudes';
    var pie=(sistema===empresa)?sistema:(sistema+' · '+empresa);
    g.fillText(_despAjustar(g, pie, W-120), W/2, H-42);
    return c;
  });
}

// «ID 631DD91B» centrado: etiqueta pequeña en gris + número del registro en negrita (color del sistema)
// Recuadro «ID: 631DD91B» centrado arriba del QR (bien visible también al imprimir 12 por hoja).
// yTop = borde superior del recuadro; tam = tamaño del número. Devuelve el alto ocupado.
function _despPintarIdQR(g, id, cx, yTop, tam){
  id=String(id||'').trim(); if(!id) return 0;
  var F='"Plus Jakarta Sans", Arial, sans-serif', MONO='ui-monospace, "SF Mono", Menlo, Consolas, "Courier New", monospace';
  var tEt=Math.round(tam*0.72), et='ID:', sep=Math.round(tam*0.32), padX=Math.round(tam*0.6), alto=Math.round(tam*1.55);
  g.save();
  g.font='800 '+tEt+'px '+F; var wEt=g.measureText(et).width;
  g.font='800 '+tam+'px '+MONO; var wId=g.measureText(id).width;
  var ancho=wEt+sep+wId+2*padX, x0=cx-ancho/2;
  // Recuadro CLARO: un bloque oscuro junto al código dificulta la lectura del QR en impresiones pequeñas
  g.fillStyle='#e8f5f2'; _despRect(g, x0, yTop, ancho, alto, alto/2); g.fill();
  g.strokeStyle='#7cc4b8'; g.lineWidth=Math.max(2, Math.round(tam*0.06)); g.stroke();
  g.textBaseline='middle'; g.textAlign='left';
  var yc=yTop+alto/2+tam*0.04;
  g.fillStyle='#4b6b66'; g.font='800 '+tEt+'px '+F; g.fillText(et, x0+padX, yc);
  g.fillStyle='#0f5c55'; g.font='800 '+tam+'px '+MONO; g.fillText(id, x0+padX+wEt+sep, yc);
  g.restore();
  return alto;
}

// Imagen con SOLO el código QR, el ID del registro arriba y la descripción debajo (fondo blanco, lista para pegar en documentos).
function _despImagenSoloQR(d){
  var logo=null;
  return Promise.all([_despCargarQR(), _despCargarLogo()]).then(function(res){
    if(!res[0]) throw new Error('no se pudo cargar el generador de QR');
    logo=res[1];
    if(document.fonts && document.fonts.load) return document.fonts.load('700 34px "Plus Jakarta Sans"').catch(function(){});
  }).then(function(){
    var F='"Plus Jakarta Sans", Arial, sans-serif', W=900, M=40, lado=W-2*M;
    var qr=_despQRCanvas(_despUrlQrDe(d.pdf), 900, logo);
    var medir=document.createElement('canvas').getContext('2d');
    medir.font='700 36px '+F;
    var lineas=_despLineas(medir, d.descripcion||'Despacho', W-2*M, 3);
    var arriba=d.id ? 112 : 0;                      // recuadro «ID: …» encima del QR
    var H=M+arriba+lado+28+lineas.length*48+M;
    var c=document.createElement('canvas'); c.width=W; c.height=H;
    var g=c.getContext('2d');
    g.fillStyle='#ffffff'; g.fillRect(0,0,W,H);
    if(d.id) _despPintarIdQR(g, d.id, W/2, M-6, 58);
    g.imageSmoothingEnabled=false;
    g.drawImage(qr, M, M+arriba, lado, lado);
    g.imageSmoothingEnabled=true;
    g.fillStyle='#0f2a28'; g.font='700 36px '+F; g.textAlign='center'; g.textBaseline='alphabetic';
    lineas.forEach(function(l,i){ g.fillText(l, W/2, M+arriba+lado+28+36+i*48); });
    return c;
  });
}

function despDescargarSoloQR(){
  var d=window._despQR; if(!d) return;
  showLoading('Generando imagen del QR...');
  _despImagenSoloQR(d).then(function(c){
    hideLoading();
    var a=document.createElement('a'); a.href=c.toDataURL('image/png');
    a.download='QR_'+String(d.id||'despacho').replace(/[^\w-]/g,'')+'.png';
    document.body.appendChild(a); a.click(); a.parentNode.removeChild(a);
    showToast('Imagen del QR descargada','success');
  }).catch(function(e){ hideLoading(); showToast('No se pudo generar la imagen: '+e.message,'error'); });
}

function _despNombreEtiqueta(d){ return 'QR_Despacho_'+String(d.id||'').replace(/[^\w-]/g,'')+'.png'; }

function despDescargarEtiqueta(){
  var d=window._despQR; if(!d) return;
  showLoading('Generando etiqueta...');
  _despEtiqueta(d).then(function(c){
    hideLoading();
    var a=document.createElement('a'); a.href=c.toDataURL('image/png'); a.download=_despNombreEtiqueta(d);
    document.body.appendChild(a); a.click(); a.parentNode.removeChild(a);
    showToast('Etiqueta descargada','success');
  }).catch(function(e){ hideLoading(); showToast('No se pudo generar la etiqueta: '+e.message,'error'); });
}

function despImprimirEtiqueta(){
  var d=window._despQR; if(!d) return;
  showLoading('Preparando impresión...');
  _despEtiqueta(d).then(function(c){
    hideLoading();
    var png=c.toDataURL('image/png');
    var ifr=document.createElement('iframe');
    ifr.setAttribute('aria-hidden','true');
    ifr.style.cssText='position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
    document.body.appendChild(ifr);
    var w=ifr.contentWindow, doc=w.document;
    doc.open();
    doc.write('<!doctype html><html><head><meta charset="utf-8"><title>Etiqueta QR - Despacho</title>'+
      '<style>@page{margin:12mm}html,body{margin:0;background:#fff}img{display:block;width:80mm;margin:0 auto}</style></head>'+
      '<body><img id="etq" alt="Etiqueta QR"></body></html>');
    doc.close();
    var img=doc.getElementById('etq');
    img.onload=function(){
      try{ w.focus(); w.print(); }
      catch(e){ showToast('El navegador no permitió imprimir. Use «Descargar etiqueta».','warning'); }
      setTimeout(function(){ if(ifr.parentNode) ifr.parentNode.removeChild(ifr); }, 60000);
    };
    img.src=png;
  }).catch(function(e){ hideLoading(); showToast('No se pudo preparar la etiqueta: '+e.message,'error'); });
}

// ---------- Scanear QR (operarios de Despachos) ----------
// Lee el QR con la cámara en vivo (si el navegador lo permite) o con una foto, identifica el
// despacho en el servidor y muestra su ID, descripción y observaciones. «Ver PDF» lo abre sin clave.
var _despScan = { ov:null, stream:null, timer:0, ocupado:false, ultimo:'', ultimoT:0, libPromesa:null, detector:null };

function _despCargarLectorQR(){
  if(window.jsQR) return Promise.resolve(true);
  if(_despScan.libPromesa) return _despScan.libPromesa;
  function cargar(src){
    return new Promise(function(res){
      var s=document.createElement('script'); s.src=src; s.async=true;
      s.onload=function(){ res(!!window.jsQR); }; s.onerror=function(){ res(false); };
      document.head.appendChild(s);
    });
  }
  _despScan.libPromesa=cargar('https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.min.js')
    .then(function(ok){ return ok || cargar('https://unpkg.com/jsqr@1.4.0/dist/jsQR.js'); })
    .then(function(ok){ if(!ok) _despScan.libPromesa=null; return ok; });
  return _despScan.libPromesa;
}

function _despDetectorNativo(){
  if(_despScan.detector!==null) return _despScan.detector;
  try{ _despScan.detector = ('BarcodeDetector' in window) ? new window.BarcodeDetector({formats:['qr_code']}) : false; }
  catch(e){ _despScan.detector=false; }
  return _despScan.detector;
}

// Decodifica un QR de un canvas (jsQR)
function _despLeerCanvas(c){
  if(!window.jsQR) return null;
  try{
    var g=c.getContext('2d'), img=g.getImageData(0,0,c.width,c.height);
    var r=window.jsQR(img.data, c.width, c.height, {inversionAttempts:'attemptBoth'});
    return r && r.data ? r.data : null;
  }catch(e){ return null; }
}

function despAbrirEscaner(){
  if(_despScan.ov) return;
  var ov=document.createElement('div');
  ov.className='modal-overlay desp-scan-ov';
  ov.style.zIndex='2050';
  ov.innerHTML='<div class="modal desp-scan-ventana" role="dialog" aria-modal="true" aria-labelledby="dsTitulo">'+
    '<div class="desp-scan-cab"><h3 id="dsTitulo"><i class="fa-solid fa-qrcode"></i> Scanear QR</h3>'+
      '<button type="button" class="desp-clave-cerrar" data-r="x" aria-label="Cerrar"><i class="fa-solid fa-xmark"></i></button></div>'+
    '<div class="desp-scan-cuerpo">'+
      '<div data-r="lector">'+
        '<div class="desp-scan-vista" data-r="vista">'+
          '<video data-r="video" playsinline muted autoplay></video>'+
          '<div class="desp-scan-marco" aria-hidden="true"><i></i><i></i><i></i><i></i><b></b></div>'+
          '<button type="button" class="desp-scan-sincam" data-r="sincam" hidden aria-label="Escanear con la cámara del celular">'+
            '<span class="dsc-ico"><i class="fa-solid fa-camera"></i></span>'+
            '<strong>Toque para escanear</strong><small>Se abrirá la cámara: enfoque el código QR y tome la foto</small></button>'+
          '<div class="desp-scan-foto" data-r="previa" hidden><div><span class="loader"></span> Leyendo el código…</div></div>'+
        '</div>'+
        '<div class="desp-scan-estado" data-r="estado" role="status" aria-live="polite">Preparando la cámara…</div>'+
        '<div class="desp-scan-botones">'+
          '<input type="file" accept="image/*" capture="environment" hidden data-r="foto">'+
          '<input type="file" accept="image/*" hidden data-r="gal">'+
          '<button type="button" class="btn btn-primary" data-r="bfoto"><i class="fa-solid fa-camera"></i> Escanear con la cámara</button>'+
          '<button type="button" class="btn btn-outline" data-r="bgal"><i class="fa-regular fa-image"></i> Elegir imagen</button>'+
        '</div>'+
        '<form class="desp-scan-manual" data-r="manual" autocomplete="off">'+
          '<input type="text" class="form-input" data-r="texto" placeholder="o escriba el ID del despacho / pegue el enlace" aria-label="ID del despacho o enlace del QR">'+
          '<button type="submit" class="btn btn-outline" aria-label="Buscar"><i class="fa-solid fa-magnifying-glass"></i></button>'+
        '</form>'+
      '</div>'+
      '<div data-r="resultado" hidden></div>'+
    '</div></div>';
  document.body.appendChild(ov);
  _despScan.ov=ov; _despScan.ocupado=false; _despScan.ultimo='';
  var q=function(r){ return ov.querySelector('[data-r="'+r+'"]'); };
  q('x').addEventListener('click', despCerrarEscaner);
  ov.addEventListener('click', function(e){ if(e.target===ov) despCerrarEscaner(); });
  document.addEventListener('keydown', _despScanTecla);
  q('bfoto').addEventListener('click', function(){ q('foto').click(); });
  q('sincam').addEventListener('click', function(){ q('foto').click(); });
  q('bgal').addEventListener('click', function(){ q('gal').click(); });
  q('foto').addEventListener('change', function(){ _despScanFoto(this); });
  q('gal').addEventListener('change', function(){ _despScanFoto(this); });
  q('manual').addEventListener('submit', function(ev){
    ev.preventDefault();
    var t=q('texto').value.trim();
    if(!t) return showToast('Escriba el ID del despacho o pegue el enlace del QR','warning');
    _despScanProcesar(t);
  });
  _despCargarLectorQR();
  _despScanIniciarCamara();
}

function _despScanTecla(e){ if(e.key==='Escape') despCerrarEscaner(); }
function _despScanQ(r){ return _despScan.ov ? _despScan.ov.querySelector('[data-r="'+r+'"]') : null; }
function _despScanEstado(texto, tipo){
  var el=_despScanQ('estado'); if(!el) return;
  el.className='desp-scan-estado'+(tipo?' '+tipo:'');
  el.textContent=texto;
}

function _despScanDetenerCamara(){
  clearTimeout(_despScan.timer); _despScan.timer=0;
  if(_despScan.stream){ try{ _despScan.stream.getTracks().forEach(function(t){ t.stop(); }); }catch(e){} }
  _despScan.stream=null;
  var v=_despScanQ('video'); if(v){ try{ v.srcObject=null; }catch(e){} }
}

function despCerrarEscaner(){
  _despScanDetenerCamara();
  document.removeEventListener('keydown', _despScanTecla);
  var ov=_despScan.ov; _despScan.ov=null;
  if(ov){ ov.classList.add('closing'); setTimeout(function(){ if(ov.parentNode) ov.parentNode.removeChild(ov); }, 190); }
}

// Google Apps Script no permite la cámara EN VIVO dentro de sus páginas (su marco no incluye el
// permiso "camera"). Se usa la cámara del celular: se toma la foto y el código se lee al instante.
function _despScanSinCamara(motivo){
  var sc=_despScanQ('sincam'), v=_despScanQ('video'), vista=_despScanQ('vista');
  if(sc) sc.hidden=false; if(v) v.style.display='none';
  if(vista) vista.classList.add('sin-camara');
  _despScanEstado(motivo || 'Toque «Escanear con la cámara», enfoque el código QR y tome la foto: el sistema lo lee al instante.');
}

function _despScanIniciarCamara(){
  var v=_despScanQ('video'); if(!v) return;
  if(!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return _despScanSinCamara();
  navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}, width:{ideal:1280}, height:{ideal:720}}, audio:false})
    .then(function(stream){
      if(!_despScan.ov){ stream.getTracks().forEach(function(t){ t.stop(); }); return; }
      _despScan.stream=stream;
      v.srcObject=stream;
      var p=v.play(); if(p && p.catch) p.catch(function(){});
      _despScanEstado('Apunte la cámara al código QR del despacho');
      _despScanBucle();
    })
    .catch(function(e){
      var n=e && e.name;
      _despScanSinCamara(n==='NotFoundError' || n==='OverconstrainedError'
        ? 'No se encontró una cámara en este equipo. Use «Elegir imagen» o escriba el ID del despacho.'
        : '');
    });
}

function _despScanBucle(){
  if(!_despScan.ov || !_despScan.stream) return;
  var v=_despScanQ('video');
  var siguiente=function(){ _despScan.timer=setTimeout(_despScanBucle, 160); };
  if(_despScan.ocupado || !v || v.readyState < 2 || !v.videoWidth){ return siguiente(); }
  var det=_despDetectorNativo();
  if(det){
    det.detect(v).then(function(cods){
      if(cods && cods.length && cods[0].rawValue) _despScanProcesar(cods[0].rawValue); else siguiente();
    }).catch(function(){ _despScan.detector=false; siguiente(); });
    return;
  }
  if(!window.jsQR){ return siguiente(); }
  var esc=Math.min(1, 720/Math.max(v.videoWidth, v.videoHeight));
  var c=_despScan.canvas || (_despScan.canvas=document.createElement('canvas'));
  c.width=Math.round(v.videoWidth*esc); c.height=Math.round(v.videoHeight*esc);
  c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
  var t=_despLeerCanvas(c);
  if(t) _despScanProcesar(t); else siguiente();
}

// Lee el QR de una foto (cámara del celular o galería), probando varios tamaños
function _despScanFoto(input){
  var f=input.files && input.files[0]; input.value='';
  if(!f) return;
  _despScanEstado('Leyendo el código de la foto…');
  var previa=_despScanQ('previa');
  _despCargarLectorQR().then(function(){
    var url=URL.createObjectURL(f), img=new Image();
    if(previa){ previa.style.backgroundImage='url("'+url+'")'; previa.hidden=false; }
    var finPrevia=function(){ if(previa){ previa.hidden=true; previa.style.backgroundImage=''; } };
    img.onload=function(){
      var intentar=function(){
        var det=_despDetectorNativo();
        var porJsQR=function(){
          // Imagen completa a varios tamaños y luego recortes del centro (QR pequeño en la foto)
          // Un intento por turno para que la pantalla siga respondiendo y se vea la foto mientras se lee.
          var W=img.naturalWidth, H=img.naturalHeight, i=0;
          var intentos=[[1,1000],[1,1600],[1,700],[0.6,1000],[0.4,900],[1,2200],[0.75,1400],[0.4,1800],[0.25,1200]];
          var paso=function(){
            if(!_despScan.ov){ URL.revokeObjectURL(url); return; }   // se cerró el escáner
            var frac=intentos[i][0], cw=W*frac, ch=H*frac, sx=(W-cw)/2, sy=(H-ch)/2;
            var esc=Math.min(1, intentos[i][1]/Math.max(cw, ch));
            var c=document.createElement('canvas');
            c.width=Math.max(1,Math.round(cw*esc)); c.height=Math.max(1,Math.round(ch*esc));
            c.getContext('2d').drawImage(img, sx, sy, cw, ch, 0, 0, c.width, c.height);
            var t=_despLeerCanvas(c); i++;
            if(!t && i<intentos.length){ setTimeout(paso, 0); return; }
            URL.revokeObjectURL(url); finPrevia();
            if(t) _despScanProcesar(t);
            else _despScanEstado('No se encontró un código QR en la foto. Acérquese para que el QR ocupe buena parte de la foto, enfoque y evite reflejos.', 'error');
          };
          setTimeout(paso, 30);
        };
        if(det){
          det.detect(img).then(function(cods){
            if(cods && cods.length && cods[0].rawValue){ URL.revokeObjectURL(url); finPrevia(); _despScanProcesar(cods[0].rawValue); }
            else porJsQR();
          }).catch(porJsQR);
        } else porJsQR();
      };
      intentar();
    };
    img.onerror=function(){ URL.revokeObjectURL(url); finPrevia(); _despScanEstado('No se pudo abrir la imagen.', 'error'); };
    img.src=url;
  });
}

function _despScanProcesar(texto){
  texto=String(texto||'').trim();
  if(!texto || _despScan.ocupado) return;
  if(texto===_despScan.ultimo && Date.now()-_despScan.ultimoT < 2500) return;
  _despScan.ultimo=texto; _despScan.ultimoT=Date.now();
  _despScan.ocupado=true;
  _despScanDetenerCamara();
  if(navigator.vibrate) try{ navigator.vibrate(60); }catch(e){}
  _despScanEstado('Código leído. Buscando el despacho…', 'ok');
  google.script.run.withSuccessHandler(function(r){
    _despScan.ocupado=false;
    if(!_despScan.ov) return;
    if(!r || !r.success){ _despScanError((r && r.message) || 'No se encontró el despacho.'); return; }
    _despScanMostrar(r);
  }).withFailureHandler(function(e){
    _despScan.ocupado=false;
    _despScanError('Error: '+e.message);
  }).despachoPorQR(texto, currentUser.usuario);
}

function _despScanError(msg){
  var lector=_despScanQ('lector'), res=_despScanQ('resultado'); if(!res) return;
  lector.hidden=true; res.hidden=false;
  res.innerHTML='<div class="desp-scan-res">'+
    '<div class="desp-scan-badge mal"><i class="fa-solid fa-circle-xmark"></i> QR no reconocido</div>'+
    '<p class="desp-scan-msg">'+escapeHtml(msg)+'</p>'+
    '<div class="desp-scan-botones"><button type="button" class="btn btn-primary" onclick="despEscanearOtro()"><i class="fa-solid fa-qrcode"></i> Escanear otro</button></div></div>';
}

function _despScanMostrar(r){
  var d=r.despacho||{}, p=r.pdf, fz=r.ficha;
  window._despScanPdf = p;
  var lector=_despScanQ('lector'), res=_despScanQ('resultado'); if(!res) return;
  lector.hidden=true; res.hidden=false;
  var log=(r.observacionesLog||[]).slice(-3).reverse().map(function(o){
    return '<li>'+escapeHtml(o.texto)+'<small>'+escapeHtml(o.nombreUsuario||'')+' · '+escapeHtml(o.fecha||'')+' '+escapeHtml(o.hora||'')+'</small></li>';
  }).join('');
  var chips=[];
  if(d.categoria) chips.push('<span><i class="fa-solid fa-tag"></i> '+escapeHtml(d.categoria)+'</span>');
  if(d.fecha) chips.push('<span><i class="fa-regular fa-calendar"></i> '+escapeHtml(d.fecha)+(d.hora?' '+escapeHtml(d.hora):'')+'</span>');
  if(d.nombreUsuario) chips.push('<span><i class="fa-regular fa-user"></i> '+escapeHtml(d.nombreUsuario)+'</span>');
  res.innerHTML='<div class="desp-scan-res">'+
    '<div class="desp-scan-badge"><i class="fa-solid fa-circle-check"></i> Despacho encontrado</div>'+
    '<dl class="desp-scan-datos">'+
      '<div><dt>ID del registro</dt><dd class="desp-scan-id">'+escapeHtml(d.id)+'</dd></div>'+
      '<div><dt>Descripción</dt><dd>'+escapeHtml(d.descripcion||'—')+'</dd></div>'+
      '<div><dt>Observaciones</dt><dd>'+(d.observaciones?escapeHtml(d.observaciones):'<span class="vacio">Sin observaciones</span>')+'</dd></div>'+
    '</dl>'+
    (chips.length?'<div class="desp-scan-chips">'+chips.join('')+'</div>':'')+
    (log?'<div class="desp-scan-log"><strong>Observaciones adicionales recientes</strong><ul>'+log+'</ul></div>':'')+
    (fz ? '<div class="desp-scan-ficha"><strong><i class="fa-solid fa-file-excel"></i> Registro masivo</strong>'+
           '<span>'+[fz.distrito, fz.modoEntrega, fz.zona].filter(Boolean).map(escapeHtml).join(' · ')+'</span>'+
           ((typeof fz.importe==='number')?'<b>'+escapeHtml(_despMoneda(fz.importe))+(fz.modoPago?' · '+escapeHtml(fz.modoPago):'')+'</b>':'')+'</div>' : '')+
    (p ? '<div class="desp-scan-pdf"><i class="fa-solid fa-file-pdf"></i><span>'+escapeHtml(p.nombre)+'</span>'+
           (p.protegido?'<em><i class="fa-solid fa-lock"></i> Con clave</em>':'')+'</div>'
       : '<div class="desp-scan-pdf vacio"><i class="fa-regular fa-file"></i><span>Este despacho no tiene PDF adjunto</span></div>')+
    '<div class="desp-scan-botones">'+
      (p && p.existe ? '<button type="button" class="btn btn-primary" onclick="despVerPdfEscaneado()"><i class="fa-solid fa-file-pdf"></i> Ver PDF</button>' : '')+
      '<button type="button" class="btn btn-outline" onclick="despCerrarEscaner();despVerDetalle(\''+escapeHtml(d.id)+'\')"><i class="fa-regular fa-rectangle-list"></i> Ver detalle</button>'+
      '<button type="button" class="btn btn-outline" onclick="despEscanearOtro()"><i class="fa-solid fa-qrcode"></i> Escanear otro</button>'+
    '</div>'+
    (p && !p.existe ? '<p class="desp-scan-msg">El PDF de este despacho ya no está disponible en Drive.</p>' : '')+
  '</div>';
}

function despEscanearOtro(){
  var lector=_despScanQ('lector'), res=_despScanQ('resultado'); if(!lector) return;
  res.hidden=true; res.innerHTML=''; lector.hidden=false;
  var t=_despScanQ('texto'); if(t) t.value='';
  _despScan.ultimoT=Date.now();   // el mismo QR que sigue frente a la cámara se ignora unos segundos
  var sc=_despScanQ('sincam');
  if(sc && !sc.hidden) _despScanSinCamara();
  else { _despScanEstado('Preparando la cámara…'); _despScanIniciarCamara(); }
}

// Visor del PDF para operarios: muestra el archivo (vista de Google Drive) sin pedir clave.
function despVerPdfEscaneado(){
  var p=window._despScanPdf; if(!p) return;
  var ov=document.createElement('div');
  ov.className='modal-overlay desp-visor-ov';
  ov.style.zIndex='2150';
  ov.innerHTML='<div class="modal desp-visor-ventana" role="dialog" aria-modal="true" aria-label="Visor del PDF">'+
    '<div class="desp-visor-cab"><i class="fa-solid fa-file-pdf"></i><strong>'+escapeHtml(p.nombre)+'</strong>'+
      '<a class="btn btn-sm btn-outline" href="'+escapeHtml(p.drive)+'" target="_blank" rel="noopener"><i class="fa-solid fa-up-right-from-square"></i> Abrir en Drive</a>'+
      '<button type="button" class="desp-clave-cerrar" data-r="x" aria-label="Cerrar visor"><i class="fa-solid fa-xmark"></i></button></div>'+
    '<div class="desp-visor-marco"><div class="loader loader-dark"></div><iframe src="'+escapeHtml(p.preview)+'" title="'+escapeHtml(p.nombre)+'" allow="autoplay"></iframe></div>'+
  '</div>';
  document.body.appendChild(ov);
  var cerrar=function(){ document.removeEventListener('keydown', tecla); ov.classList.add('closing'); setTimeout(function(){ if(ov.parentNode) ov.parentNode.removeChild(ov); }, 190); };
  var tecla=function(e){ if(e.key==='Escape'){ e.stopPropagation(); cerrar(); } };
  ov.querySelector('[data-r="x"]').addEventListener('click', cerrar);
  ov.addEventListener('click', function(e){ if(e.target===ov) cerrar(); });
  document.addEventListener('keydown', tecla, true);
  var ifr=ov.querySelector('iframe'); ifr.addEventListener('load', function(){ var l=ov.querySelector('.desp-visor-marco .loader'); if(l) l.remove(); });
}

// ===== VIGILANCIA (ingreso / salida / transferencia de bienes) =====
function renderVigilancia(page) {
  let subNav = '<div class="sub-nav">';
  subNav += '<button class="sub-nav-btn" onclick="showVigTab(\'registro\',this)">📝 Registrar Movimiento</button>';
  subNav += '<button class="sub-nav-btn" onclick="showVigTab(\'historial\',this)">📋 Historial</button>';
  if (currentUser.rol === 'Administrador') {
    subNav += '<button class="sub-nav-btn" onclick="showVigTab(\'sedes\',this)">🏢 Sedes</button>';
  }
  subNav += '</div><div id="vigContent"></div>';
  page.innerHTML = subNav;
  var firstBtn = page.querySelector('.sub-nav-btn');
  if (firstBtn) firstBtn.click();
}

function showVigTab(tab, el) {
  document.querySelectorAll('.sub-nav-btn').forEach(b=>b.classList.remove('active'));
  if (!el) {
    document.querySelectorAll('#pageContent .sub-nav-btn').forEach(function(b){
      var oc=b.getAttribute('onclick')||''; if(oc.indexOf("'"+tab+"'")!==-1) el=b;
    });
  }
  if (el) el.classList.add('active');
  var c = document.getElementById('vigContent');
  switch(tab){
    case 'registro': renderVigRegistro(c); break;
    case 'historial': renderVigHistorial(c); break;
    case 'sedes': renderVigSedes(c); break;
  }
}

// ---------- Registro ----------
function _vigItemVacio(){ return {cantidad:'', nombre:'', descripcion:'', fotos:[], fotoGuia:''}; }

function renderVigRegistro(container){
  container.innerHTML = '<div class="empty-state"><div class="loader loader-dark"></div></div>';
  google.script.run.withSuccessHandler(function(sedes){
    sedes = sedes || [];
    window._vigSedes = sedes;
    var sedeOpts = '<option value="">Seleccionar sede...</option>' + sedes.map(function(s){ return '<option value="'+escapeHtml(s.nombre)+'">'+escapeHtml(s.nombre)+'</option>'; }).join('');
    container.innerHTML =
      '<div class="card"><div class="card-header"><h3>📝 Registrar Movimiento de Bienes</h3></div><div class="card-body">' +
      '<div class="form-grid">' +
        '<div class="form-group"><label>Motivo <span class="required">*</span></label><select class="form-input" id="vigMotivo" onchange="onVigMotivoChange()"><option value="">Seleccionar...</option><option value="Ingreso">Ingreso</option><option value="Salida">Salida</option><option value="Transferencia">Transferencia</option></select></div>' +
        '<div class="form-group"><label>Responsable <span class="required">*</span></label><input type="text" class="form-input" id="vigResponsable" placeholder="Nombre del responsable"></div>' +
        '<div class="form-group" id="vigSedeGroup"><label>Sede <span class="required">*</span></label><select class="form-input" id="vigSede">'+sedeOpts+'</select></div>' +
        '<div class="form-group vig-transf" id="vigSedeOrigenGroup" style="display:none;"><label>Sede Origen <span class="required">*</span></label><select class="form-input" id="vigSedeOrigen">'+sedeOpts+'</select></div>' +
        '<div class="form-group vig-transf" id="vigSedeDestinoGroup" style="display:none;"><label>Sede Destino <span class="required">*</span></label><select class="form-input" id="vigSedeDestino">'+sedeOpts+'</select></div>' +
        '<div class="form-group"><label>Nombre Transportista</label><input type="text" class="form-input" id="vigTransportista" placeholder="Nombre del transportista"></div>' +
        '<div class="form-group"><label>Vehículo - Descripción</label><input type="text" class="form-input" id="vigVehDesc" placeholder="Ej: Camioneta blanca"></div>' +
        '<div class="form-group"><label>Vehículo - Placa</label><input type="text" class="form-input" id="vigVehPlaca" placeholder="Ej: ABC-123"></div>' +
        '<div class="form-group"><label>Documento de Referencia</label><input type="text" class="form-input" id="vigDocRef" placeholder="N° de Guía / Factura / Acta / Comprobante"></div>' +
        '<div class="form-group vig-salida" id="vigRetornaGroup" style="display:none;align-self:end;"><label style="display:flex;align-items:center;gap:8px;cursor:pointer;"><input type="checkbox" id="vigRetorna" style="width:18px;height:18px;"> <span><strong>Retorna</strong> — los bienes registrados retornarán</span></label></div>' +
        '<div class="form-group full-width"><label>Observaciones</label><textarea class="form-input" id="vigObs" rows="2" placeholder="Observaciones (opcional)"></textarea></div>' +
      '</div>' +
      '<h4 style="margin:16px 0 8px;">📦 Ítems</h4>' +
      '<div id="vigItemsCont"></div>' +
      '<button class="btn btn-outline btn-sm" onclick="vigAgregarItem()">➕ Agregar ítem</button>' +
      '<div style="margin-top:18px;"><button class="btn btn-primary" onclick="submitVigilancia()">✅ Registrar y generar Nota</button></div>' +
      '</div></div>';
    if (!sedes.length) showToast('No hay sedes registradas. Pida al administrador que agregue sedes.','warning');
    window._vigItems = [ _vigItemVacio() ];
    renderVigItems();
  }).withFailureHandler(function(e){ container.innerHTML='<div class="empty-state"><div class="empty-icon">⚠️</div><p>Error: '+e.message+'</p></div>'; })
    .obtenerSedes();
}

function onVigMotivoChange(){
  var m = document.getElementById('vigMotivo').value;
  var esTransf = (m === 'Transferencia');
  var esSalida = (m === 'Salida');
  var sedeG = document.getElementById('vigSedeGroup');
  if (sedeG) sedeG.style.display = esTransf ? 'none' : '';
  document.querySelectorAll('.vig-transf').forEach(function(el){ el.style.display = esTransf ? '' : 'none'; });
  document.querySelectorAll('.vig-salida').forEach(function(el){ el.style.display = esSalida ? '' : 'none'; });
  if (!esSalida) { var chk = document.getElementById('vigRetorna'); if (chk) chk.checked = false; }
}

function renderVigItems(){
  var cont = document.getElementById('vigItemsCont');
  if (!cont) return;
  var items = window._vigItems || [];
  cont.innerHTML = items.map(function(it, idx){
    var fotosPrev = (it.fotos||[]).map(function(f,fi){
      return '<div style="position:relative;display:inline-block;margin:3px;"><img src="'+f+'" style="height:60px;width:70px;object-fit:cover;border:1px solid #ccc;border-radius:4px;"><button onclick="vigQuitarFoto('+idx+','+fi+')" style="position:absolute;top:-6px;right:-6px;background:#d32f2f;color:#fff;border:none;border-radius:50%;width:18px;height:18px;cursor:pointer;font-size:11px;line-height:1;">×</button></div>';
    }).join('');
    var guiaPrev = it.fotoGuia ? '<div style="position:relative;display:inline-block;margin:3px;"><img src="'+it.fotoGuia+'" style="height:60px;width:70px;object-fit:cover;border:1px solid #ccc;border-radius:4px;"><button onclick="vigQuitarGuia('+idx+')" style="position:absolute;top:-6px;right:-6px;background:#d32f2f;color:#fff;border:none;border-radius:50%;width:18px;height:18px;cursor:pointer;font-size:11px;line-height:1;">×</button></div>' : '';
    return '<div class="card" style="border:1px solid #e0e0e0;margin-bottom:12px;"><div class="card-body" style="padding:12px;">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;"><strong>Ítem '+(idx+1)+'</strong>' +
      (items.length>1 ? '<button class="btn btn-sm btn-danger" onclick="vigQuitarItem('+idx+')">🗑️ Quitar</button>' : '') + '</div>' +
      '<div class="form-grid">' +
      '<div class="form-group"><label>Cantidad</label><input type="number" min="0" class="form-input" value="'+escapeHtml(it.cantidad)+'" oninput="vigSetItem('+idx+',\'cantidad\',this.value)"></div>' +
      '<div class="form-group"><label>Nombre <span class="required">*</span></label><input type="text" class="form-input" value="'+escapeHtml(it.nombre)+'" oninput="vigSetItem('+idx+',\'nombre\',this.value)" placeholder="Nombre del bien"></div>' +
      '<div class="form-group full-width"><label>Descripción General</label><textarea class="form-input" rows="2" oninput="vigSetItem('+idx+',\'descripcion\',this.value)" placeholder="Descripción general">'+escapeHtml(it.descripcion)+'</textarea></div>' +
      '</div>' +
      '<div style="margin-top:6px;"><label style="font-size:0.85em;color:var(--text-light);">Fotos (hasta 3)</label><br>' + fotosPrev +
      ((it.fotos||[]).length<3 ?
        ' <input type="file" accept="image/*" capture="environment" style="display:none;" id="vigFotoCam'+idx+'" onchange="vigAddFotos('+idx+',this)">' +
        '<input type="file" accept="image/*" multiple style="display:none;" id="vigFotoGal'+idx+'" onchange="vigAddFotos('+idx+',this)">' +
        '<button class="btn btn-sm btn-primary" onclick="document.getElementById(\'vigFotoCam'+idx+'\').click()">📷 Tomar foto</button> ' +
        '<button class="btn btn-sm btn-outline" onclick="document.getElementById(\'vigFotoGal'+idx+'\').click()">🖼️ Galería</button>'
        : ' <span style="font-size:0.8em;color:var(--text-light);">(máximo alcanzado)</span>') +
      '</div>' +
      '<div style="margin-top:8px;"><label style="font-size:0.85em;color:var(--text-light);">Foto Guía / Factura (opcional)</label><br>' + guiaPrev +
      (!it.fotoGuia ?
        ' <input type="file" accept="image/*" capture="environment" style="display:none;" id="vigGuiaCam'+idx+'" onchange="vigAddGuia('+idx+',this)">' +
        '<input type="file" accept="image/*" style="display:none;" id="vigGuiaGal'+idx+'" onchange="vigAddGuia('+idx+',this)">' +
        '<button class="btn btn-sm btn-primary" onclick="document.getElementById(\'vigGuiaCam'+idx+'\').click()">📷 Tomar foto</button> ' +
        '<button class="btn btn-sm btn-outline" onclick="document.getElementById(\'vigGuiaGal'+idx+'\').click()">🖼️ Galería</button>'
        : '') +
      '</div>' +
    '</div></div>';
  }).join('');
}

function vigSetItem(idx, campo, val){ if(window._vigItems && window._vigItems[idx]) window._vigItems[idx][campo]=val; }
function vigAgregarItem(){ window._vigItems.push(_vigItemVacio()); renderVigItems(); }
function vigQuitarItem(idx){ window._vigItems.splice(idx,1); if(!window._vigItems.length) window._vigItems.push(_vigItemVacio()); renderVigItems(); }

function vigAddFotos(idx, input){
  var files = Array.prototype.slice.call(input.files||[]);
  var it = window._vigItems[idx]; if(!it) return;
  var disponibles = 3 - (it.fotos||[]).length;
  if (files.length > disponibles) showToast('Máximo 3 fotos por ítem','warning');
  files.slice(0, Math.max(0,disponibles)).forEach(function(file){
    if(!/^image\//.test(file.type)) return;
    var reader = new FileReader();
    reader.onload = function(e){ it.fotos.push(e.target.result); renderVigItems(); };
    reader.readAsDataURL(file);
  });
}
function vigQuitarFoto(idx, fi){ window._vigItems[idx].fotos.splice(fi,1); renderVigItems(); }

function vigAddGuia(idx, input){
  var file = input.files && input.files[0]; if(!file) return;
  if(!/^image\//.test(file.type)) return showToast('La guía/factura debe ser una imagen','warning');
  var reader = new FileReader();
  reader.onload = function(e){ window._vigItems[idx].fotoGuia = e.target.result; renderVigItems(); };
  reader.readAsDataURL(file);
}
function vigQuitarGuia(idx){ window._vigItems[idx].fotoGuia=''; renderVigItems(); }

function submitVigilancia(){
  var motivo = document.getElementById('vigMotivo').value;
  if(!motivo) return showToast('Seleccione el motivo','warning');
  var responsable = document.getElementById('vigResponsable').value.trim();
  if(!responsable) return showToast('Ingrese el responsable','warning');
  var datos = {
    motivo: motivo,
    responsable: responsable,
    transportista: document.getElementById('vigTransportista').value.trim(),
    vehiculoDescripcion: document.getElementById('vigVehDesc').value.trim(),
    vehiculoPlaca: document.getElementById('vigVehPlaca').value.trim(),
    observaciones: document.getElementById('vigObs').value.trim(),
    documentoReferencia: document.getElementById('vigDocRef').value.trim(),
    sede:'', sedeOrigen:'', sedeDestino:'',
    retorna: (motivo==='Salida' && document.getElementById('vigRetorna') && document.getElementById('vigRetorna').checked)
  };
  if(motivo === 'Transferencia'){
    datos.sedeOrigen = document.getElementById('vigSedeOrigen').value;
    datos.sedeDestino = document.getElementById('vigSedeDestino').value;
    if(!datos.sedeOrigen || !datos.sedeDestino) return showToast('Seleccione Sede Origen y Sede Destino','warning');
    if(datos.sedeOrigen === datos.sedeDestino) return showToast('La Sede Origen y Destino no pueden ser iguales','warning');
  } else {
    datos.sede = document.getElementById('vigSede').value;
    if(!datos.sede) return showToast('Seleccione la sede','warning');
  }
  var items = (window._vigItems||[]).filter(function(it){ return String(it.nombre||'').trim(); });
  if(!items.length) return showToast('Agregue al menos un ítem con nombre','warning');
  datos.items = items;

  showLoading('Registrando y generando la nota...');
  google.script.run.withSuccessHandler(function(r){
    hideLoading();
    if(!r || !r.success) return showToast((r&&r.message)||'No se pudo registrar','error');
    mostrarResultadoVigilancia(r);
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message,'error'); })
    .registrarVigilancia(datos, currentUser.usuario);
}

function mostrarResultadoVigilancia(r){
  window._vigUltimoPdf = r.pdfBase64;
  window._vigUltimoUrl = r.pdfUrl || '';
  window._vigUltimoNombre = (r.correlativo||'Nota')+'.pdf';
  var correoMsg = r.correoEnviado
    ? ('Se envió el PDF al correo '+escapeHtml(r.correo||'')+'.')
    : (r.correo ? 'No se pudo enviar el correo automáticamente; puede reenviarlo desde el Historial.' : 'El usuario no tiene un correo registrado para el envío.');
  var html = '<div style="text-align:center;padding:4px;">' +
    '<div style="font-size:40px;">✅</div>' +
    '<h3 style="margin:8px 0;">'+escapeHtml(r.message||'Registrado')+'</h3>' +
    '<p style="color:var(--text-light);font-size:0.9em;">'+correoMsg+'</p>' +
    '<div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin-top:14px;">' +
      '<button class="btn btn-primary" onclick="vigVerPdf()">👁️ Visualizar PDF</button>' +
      '<button class="btn btn-outline" onclick="vigDescargarPdf()">⬇️ Exportar PDF</button>' +
      '<button class="btn btn-outline" onclick="closeModal();showVigTab(\'historial\')">📋 Ir al Historial</button>' +
    '</div></div>';
  showModal('Nota generada', html);
  window._vigItems = [ _vigItemVacio() ];
  var mot=document.getElementById('vigMotivo'); if(mot){
    document.getElementById('vigResponsable').value='';
    document.getElementById('vigTransportista').value='';
    document.getElementById('vigVehDesc').value='';
    document.getElementById('vigVehPlaca').value='';
    document.getElementById('vigObs').value='';
    var docR=document.getElementById('vigDocRef'); if(docR) docR.value='';
    var chkR=document.getElementById('vigRetorna'); if(chkR) chkR.checked=false;
    renderVigItems();
  }
}

// Convierte un PDF en base64 a Blob y lo abre en una pestaña nueva (más
// compatible que data: en Android). Si el navegador bloquea la ventana,
// fuerza la descarga.
function _verPdfBase64(b64, nombre){
  try{
    var bin=atob(b64);
    var bytes=new Uint8Array(bin.length);
    for(var i=0;i<bin.length;i++) bytes[i]=bin.charCodeAt(i);
    var blob=new Blob([bytes], {type:'application/pdf'});
    var url=URL.createObjectURL(blob);
    var w=window.open(url,'_blank');
    if(!w){ var a=document.createElement('a'); a.href=url; a.download=nombre||'Nota.pdf'; a.click(); }
    setTimeout(function(){ try{ URL.revokeObjectURL(url); }catch(e){} }, 60000);
  }catch(e){ showToast('No se pudo abrir el PDF','error'); }
}

function vigVerPdf(){
  // Preferir el enlace de Drive (se visualiza bien en móvil y escritorio)
  if(window._vigUltimoUrl){ window.open(window._vigUltimoUrl,'_blank'); return; }
  if(!window._vigUltimoPdf) return showToast('No hay PDF disponible','warning');
  _verPdfBase64(window._vigUltimoPdf, window._vigUltimoNombre);
}
function vigDescargarPdf(){
  if(!window._vigUltimoPdf) return showToast('No hay PDF disponible','warning');
  var link=document.createElement('a');
  link.href='data:application/pdf;base64,'+window._vigUltimoPdf;
  link.download=window._vigUltimoNombre||'Nota.pdf';
  link.click();
}

// ---------- Historial ----------
function renderVigHistorial(container){
  container.innerHTML =
    '<div class="card"><div class="card-header"><h3>📋 Historial de Vigilancia</h3></div><div class="card-body">' +
    '<div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px;">' +
      '<input type="text" class="form-input" id="vigFTexto" placeholder="Buscar por correlativo, responsable, placa..." style="min-width:240px;flex:1;" oninput="cargarVigHistorial()">' +
      '<select class="form-input" id="vigFMotivo" onchange="cargarVigHistorial()" style="min-width:160px;"><option value="">Todos los motivos</option><option value="Ingreso">Ingreso</option><option value="Salida">Salida</option><option value="Transferencia">Transferencia</option></select>' +
      '<label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-size:0.9em;white-space:nowrap;"><input type="checkbox" id="vigFRetorna" onchange="cargarVigHistorial()" style="width:16px;height:16px;"> 🔄 Bienes por Retornar</label>' +
    '</div>' +
    '<div id="vigHistCont"><div class="empty-state"><div class="loader loader-dark"></div></div></div>' +
    '</div></div>';
  cargarVigHistorial();
}

function cargarVigHistorial(){
  var cont=document.getElementById('vigHistCont'); if(!cont) return;
  var txt=document.getElementById('vigFTexto'); var mot=document.getElementById('vigFMotivo');
  var ret=document.getElementById('vigFRetorna');
  rpcLista(); google.script.run.withSuccessHandler(function(lista){
    lista=lista||[];
    if(!lista.length){ cont.innerHTML='<div class="empty-state"><div class="empty-icon">📋</div><p>No hay registros.</p></div>'; return; }
    window._vigHist = lista;
    var tarjetas = lista.map(function(r){
      var ubic = r.motivo==='Transferencia' ? (escapeHtml(r.sedeOrigen)+' → '+escapeHtml(r.sedeDestino)) : escapeHtml(r.sede||'-');
      var badge = r.motivo==='Ingreso'?'badge-success':(r.motivo==='Salida'?'badge-warning':'badge-info');
      var retBadge = '';
      if(r.pendienteRetorno){
        var cnt = (r.itemsTotalRetorno>0) ? (' ('+r.itemsRetornados+'/'+r.itemsTotalRetorno+')') : '';
        retBadge = ' <span class="badge badge-info" title="Bienes por retornar">🔄 Retorna'+cnt+'</span>';
      } else if(r.retornoCompleto){
        retBadge = ' <span class="badge badge-success" title="Todos los bienes retornaron">✅ Retornado</span>';
      }
      return '<div style="border:1px solid #e0e0e0;border-radius:10px;padding:12px 14px;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,0.06);">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">' +
          '<span style="font-weight:700;font-size:1.05em;color:var(--primary);">'+escapeHtml(r.correlativo)+'</span>' +
          '<span style="display:flex;gap:6px;flex-wrap:wrap;"><span class="badge '+badge+'">'+escapeHtml(r.motivo)+'</span>'+retBadge+'</span>' +
        '</div>' +
        '<div style="font-size:0.9em;line-height:1.7;color:var(--text);">' +
          '<div><strong>Responsable:</strong> '+escapeHtml(r.responsable||'-')+'</div>' +
          '<div><strong>Sede(s):</strong> '+ubic+'</div>' +
          '<div><strong>Ítems:</strong> '+escapeHtml(r.totalItems||'0')+' &nbsp;·&nbsp; <strong>Fecha:</strong> '+escapeHtml(r.fecha||'')+' '+escapeHtml(r.hora||'')+'</div>' +
        '</div>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px;">' +
          '<button class="btn btn-sm btn-outline" onclick="vigVerDetalle(\''+r.id+'\')">👁️ Detalle</button>' +
          '<button class="btn btn-sm btn-outline" onclick="vigHistVerPdf(\''+r.id+'\')">📄 PDF</button>' +
          '<button class="btn btn-sm btn-outline" onclick="vigHistReenviar(\''+r.id+'\')">✉️ Reenviar</button>' +
          (currentUser.rol==='Administrador' ? '<button class="btn btn-sm btn-danger" onclick="vigHistEliminar(\''+r.id+'\')">🗑️ Eliminar</button>' : '') +
        '</div>' +
      '</div>';
    }).join('');
    cont.innerHTML='<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:12px;">'+tarjetas+'</div>';
  }).withFailureHandler(function(e){ cont.innerHTML='<div class="empty-state"><div class="empty-icon">⚠️</div><p>Error: '+e.message+'</p></div>'; })
    .obtenerVigilancia({ texto: txt?txt.value:'', motivo: mot?mot.value:'', porRetornar: ret?ret.checked:false });
}

function vigHistVerPdf(id){
  var r=(window._vigHist||[]).find(function(x){ return String(x.id)===String(id); });
  // Preferir el enlace de Drive (abre de forma síncrona, sin bloqueo de popups)
  if(r && r.pdfUrl){ window.open(r.pdfUrl,'_blank'); return; }
  // Respaldo: obtener el PDF en base64 y abrirlo como Blob
  showLoading('Obteniendo PDF...');
  google.script.run.withSuccessHandler(function(res){
    hideLoading();
    if(!res||!res.success) return showToast((res&&res.message)||'No se pudo obtener el PDF','error');
    _verPdfBase64(res.pdfBase64, (res.correlativo||'Nota')+'.pdf');
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message,'error'); })
    .obtenerPdfVigilancia(id);
}

function vigHistReenviar(id){
  var r=(window._vigHist||[]).find(function(x){return String(x.id)===String(id);});
  var correoDef = r? (r.correoUsuario||'') : '';
  var formHtml='<p style="font-size:0.9em;">Se reenviará el PDF por correo. Puede cambiar el destinatario.</p>'+
    '<div class="form-group"><label>Correo destino</label><input type="email" class="form-input" id="vigReenvCorreo" value="'+escapeHtml(correoDef)+'" placeholder="correo@dominio.com"></div>'+
    '<div style="display:flex;gap:10px;margin-top:12px;"><button class="btn btn-primary" onclick="vigConfirmReenviar(\''+id+'\')">✉️ Reenviar</button><button class="btn btn-outline" onclick="closeModal()">Cancelar</button></div>';
  showModal('✉️ Reenviar PDF', formHtml);
}
function vigConfirmReenviar(id){
  var correo=document.getElementById('vigReenvCorreo').value.trim();
  showLoading('Reenviando...');
  google.script.run.withSuccessHandler(function(r){
    hideLoading(); showToast((r&&r.message)||'Listo', (r&&r.success)?'success':'error'); if(r&&r.success) closeModal();
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message,'error'); })
    .reenviarPdfVigilancia(id, correo);
}

async function vigHistEliminar(id){
  var ok = await confirmSystem('¿Eliminar este registro de vigilancia? Esta acción no se puede deshacer.', {peligro:true, titulo:'Eliminar registro', textoConfirmar:'Eliminar'});
  if(!ok) return;
  showLoading('Eliminando...');
  google.script.run.withSuccessHandler(function(r){
    hideLoading(); showToast((r&&r.message)||'Listo',(r&&r.success)?'success':'error'); if(r&&r.success) cargarVigHistorial();
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message,'error'); })
    .eliminarVigilancia(id, currentUser.rol);
}

function vigVerDetalle(id){
  showLoading('Cargando detalle...');
  google.script.run.withSuccessHandler(function(r){
    hideLoading();
    if(!r||!r.success) return showToast((r&&r.message)||'No encontrado','error');
    var ubic = r.motivo==='Transferencia' ? ('Origen: '+escapeHtml(r.sedeOrigen)+' → Destino: '+escapeHtml(r.sedeDestino)) : ('Sede: '+escapeHtml(r.sede||'-'));
    var esRetornable = (r.motivo==='Salida' && (r.retorna==='Sí'||r.retorna==='Si'));
    var retLinea = '';
    if(r.motivo==='Salida'){
      if(esRetornable){
        var estadoRet = r.retornoCompleto ? '<strong style="color:#2e7d32;">Retornado completo ✅</strong>' : ('<strong style="color:#1565c0;">Por retornar 🔄 ('+(r.itemsRetornados||0)+'/'+(r.itemsTotalRetorno||0)+')</strong>');
        retLinea = '<br>Retorna: Sí · '+estadoRet;
      } else {
        retLinea = '<br>Retorna: No';
      }
    }
    var itemsHtml = (r.items||[]).map(function(it){
      var fotos = (it.fotos||[]).map(function(f){ return '<a href="'+f.open+'" target="_blank" title="Abrir foto en Drive"><img src="'+f.view+'" referrerpolicy="no-referrer" onerror="this.onerror=null;this.src=\'https://drive.google.com/thumbnail?id='+f.id+'\'" style="height:58px;width:68px;object-fit:cover;border:1px solid #ccc;border-radius:4px;margin:2px;background:#f5f5f5;"></a>'; }).join('');
      var guia = it.fotoGuia ? '<a href="'+it.fotoGuia.open+'" target="_blank" title="Abrir en Drive"><img src="'+it.fotoGuia.view+'" referrerpolicy="no-referrer" onerror="this.onerror=null;this.src=\'https://drive.google.com/thumbnail?id='+it.fotoGuia.id+'\'" style="height:58px;width:68px;object-fit:cover;border:1px solid #ccc;border-radius:4px;background:#f5f5f5;"></a>' : '<span style="color:var(--text-light);">—</span>';
      var colRet = esRetornable ? ('<td style="text-align:center;"><label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;white-space:nowrap;"><input type="checkbox" '+(it.retornado?'checked':'')+' onchange="vigToggleRetornado(\''+it.id+'\',\''+r.id+'\',this)" style="width:17px;height:17px;"> '+(it.retornado?'<span style="color:#2e7d32;">Retornado</span>':'<span style="color:#888;">Pendiente</span>')+'</label></td>') : '';
      return '<tr><td style="text-align:center;">'+escapeHtml(it.orden)+'</td><td style="text-align:center;">'+escapeHtml(it.cantidad)+'</td><td>'+escapeHtml(it.nombre)+'</td><td>'+escapeHtml(it.descripcion)+'</td><td>'+(fotos||'—')+'</td><td>'+guia+'</td>'+colRet+'</tr>';
    }).join('');
    var thRet = esRetornable ? '<th>Retorno</th>' : '';
    var colspan = esRetornable ? 7 : 6;
    var html = '<div style="font-size:0.9em;line-height:1.7;">' +
      '<div style="background:var(--primary-softer);border-radius:8px;padding:10px 12px;margin-bottom:12px;border:1px solid var(--primary-soft-border);">' +
      '<strong>'+escapeHtml(r.correlativo)+'</strong> · '+escapeHtml(r.motivo)+'<br>'+ubic+
      '<br>Responsable: '+escapeHtml(r.responsable||'-')+
      '<br>Transportista: '+escapeHtml(r.transportista||'-')+
      '<br>Vehículo: '+escapeHtml(r.vehiculoDescripcion||'-')+' · Placa: '+escapeHtml(r.vehiculoPlaca||'-')+
      (r.documentoReferencia?('<br>Documento de Referencia: '+escapeHtml(r.documentoReferencia)):'')+
      retLinea +
      '<br>Fecha: '+escapeHtml(r.fecha||'')+' '+escapeHtml(r.hora||'')+' · Registró: '+escapeHtml(r.nombreUsuario||'')+
      (r.observaciones?('<br>Obs.: '+escapeHtml(r.observaciones)):'')+'</div>' +
      (esRetornable ? '<p style="font-size:0.85em;color:var(--text-light);margin:0 0 8px;">Marque cada ítem cuando retorne. Al retornar todos, el registro deja de figurar como 🔄 Retorna.</p>' : '') +
      '<div class="table-container"><table class="data-table"><thead><tr><th>#</th><th>Cant.</th><th>Nombre</th><th>Descripción</th><th>Fotos</th><th>Guía/Factura</th>'+thRet+'</tr></thead><tbody>'+(itemsHtml||'<tr><td colspan="'+colspan+'" style="text-align:center;color:#888;">Sin ítems</td></tr>')+'</tbody></table></div>' +
      '<div style="display:flex;gap:10px;margin-top:12px;flex-wrap:wrap;">' +
        '<button class="btn btn-primary" onclick="vigHistVerPdf(\''+r.id+'\')">📄 Ver PDF</button>' +
        '<button class="btn btn-outline" onclick="closeModal()">Cerrar</button>' +
      '</div></div>';
    showModal('👁️ Detalle de Vigilancia', html);
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message,'error'); })
    .obtenerVigilanciaDetalle(id);
}

// Marca/desmarca un ítem como retornado y refresca el detalle y el historial.
function vigToggleRetornado(itemId, vigId, el){
  var val = el.checked;
  el.disabled = true;
  google.script.run.withSuccessHandler(function(r){
    if(!r||!r.success){ el.checked=!val; el.disabled=false; return showToast((r&&r.message)||'No se pudo actualizar','error'); }
    if(r.retornoCompleto) showToast('Todos los bienes retornaron. El registro ya no figura como por retornar.','success');
    else showToast(r.message+' ('+r.retornados+'/'+r.total+')','success');
    vigVerDetalle(vigId);      // refresca el modal de detalle
    cargarVigHistorial();      // actualiza el badge en la lista
  }).withFailureHandler(function(e){ el.checked=!val; el.disabled=false; showToast('Error: '+e.message,'error'); })
    .marcarItemRetornado(itemId, val);
}

// ---------- Sedes (Admin) ----------
function renderVigSedes(container){
  container.innerHTML =
    '<div class="card"><div class="card-header"><h3>🏢 Sedes</h3></div><div class="card-body">' +
    '<p style="color:var(--text-light);font-size:0.9em;margin-top:0;">Las sedes definidas aquí se usan en los registros de Vigilancia (Sede de ingreso/salida y Sede Origen/Destino en transferencias).</p>' +
    '<div class="form-grid">' +
      '<div class="form-group"><label>Nombre de la Sede <span class="required">*</span></label><input type="text" class="form-input" id="sedeNombre" placeholder="Ej: Sede Central"></div>' +
      '<div class="form-group"><label>Dirección</label><input type="text" class="form-input" id="sedeDireccion" placeholder="Dirección (opcional)"></div>' +
    '</div>' +
    '<button class="btn btn-primary" onclick="submitSede()">➕ Registrar Sede</button>' +
    '<div id="sedesListaCont" style="margin-top:18px;"><div class="empty-state"><div class="loader loader-dark"></div></div></div>' +
    '</div></div>';
  cargarSedesAdmin();
}

function cargarSedesAdmin(){
  var cont=document.getElementById('sedesListaCont'); if(!cont) return;
  google.script.run.withSuccessHandler(function(sedes){
    sedes=sedes||[];
    if(!sedes.length){ cont.innerHTML='<div class="empty-state"><div class="empty-icon">🏢</div><p>No hay sedes registradas.</p></div>'; return; }
    window._sedesAdmin = sedes;
    var filas=sedes.map(function(s){
      var badge=s.estado==='Inactivo'?'<span class="badge badge-warning">Inactivo</span>':'<span class="badge badge-success">Activo</span>';
      return '<tr><td>'+escapeHtml(s.nombre)+'</td><td>'+escapeHtml(s.direccion||'—')+'</td><td>'+badge+'</td>'+
        '<td style="white-space:nowrap;"><button class="btn btn-sm btn-outline" onclick="editarSede(\''+s.id+'\')" data-tooltip="Editar">✏️</button> '+
        '<button class="btn btn-sm btn-danger" onclick="delSede(\''+s.id+'\')" data-tooltip="Eliminar">🗑️</button></td></tr>';
    }).join('');
    cont.innerHTML='<div class="table-container"><table class="data-table"><thead><tr><th>Sede</th><th>Dirección</th><th>Estado</th><th>Acciones</th></tr></thead><tbody>'+filas+'</tbody></table></div>';
  }).withFailureHandler(function(e){ cont.innerHTML='<div class="empty-state"><div class="empty-icon">⚠️</div><p>Error: '+e.message+'</p></div>'; })
    .obtenerSedesAdmin();
}

function submitSede(){
  var nombre=document.getElementById('sedeNombre').value.trim();
  if(!nombre) return showToast('El nombre de la sede es obligatorio','warning');
  showLoading('Guardando sede...');
  google.script.run.withSuccessHandler(function(r){
    hideLoading(); showToast((r&&r.message)||'Listo',(r&&r.success)?'success':'error');
    if(r&&r.success){ document.getElementById('sedeNombre').value=''; document.getElementById('sedeDireccion').value=''; cargarSedesAdmin(); }
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message,'error'); })
    .registrarSede({nombre:nombre, direccion:document.getElementById('sedeDireccion').value.trim()}, currentUser.usuario);
}

function editarSede(id){
  var s=(window._sedesAdmin||[]).find(function(x){return String(x.id)===String(id);});
  if(!s) return showToast('Sede no encontrada','error');
  var formHtml='<input type="hidden" id="sedeEdId" value="'+escapeHtml(s.id)+'">'+
    '<div class="form-group"><label>Nombre <span class="required">*</span></label><input type="text" class="form-input" id="sedeEdNombre" value="'+escapeHtml(s.nombre)+'"></div>'+
    '<div class="form-group"><label>Dirección</label><input type="text" class="form-input" id="sedeEdDireccion" value="'+escapeHtml(s.direccion||'')+'"></div>'+
    '<div class="form-group"><label>Estado</label><select class="form-input" id="sedeEdEstado"><option value="Activo"'+(s.estado!=='Inactivo'?' selected':'')+'>Activo</option><option value="Inactivo"'+(s.estado==='Inactivo'?' selected':'')+'>Inactivo</option></select></div>'+
    '<div style="display:flex;gap:10px;margin-top:12px;"><button class="btn btn-primary" onclick="submitEdicionSede()">💾 Guardar</button><button class="btn btn-outline" onclick="closeModal()">Cancelar</button></div>';
  showModal('✏️ Editar Sede', formHtml);
}
function submitEdicionSede(){
  var nombre=document.getElementById('sedeEdNombre').value.trim();
  if(!nombre) return showToast('El nombre es obligatorio','warning');
  showLoading('Guardando...');
  google.script.run.withSuccessHandler(function(r){
    hideLoading(); showToast((r&&r.message)||'Listo',(r&&r.success)?'success':'error'); if(r&&r.success){ closeModal(); cargarSedesAdmin(); }
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message,'error'); })
    .actualizarSede({id:document.getElementById('sedeEdId').value, nombre:nombre, direccion:document.getElementById('sedeEdDireccion').value.trim(), estado:document.getElementById('sedeEdEstado').value});
}
async function delSede(id){
  var s=(window._sedesAdmin||[]).find(function(x){return String(x.id)===String(id);});
  var nombre = s? s.nombre : '';
  var ok=await confirmSystem('¿Eliminar la sede "'+nombre+'"?', {peligro:true, titulo:'Eliminar sede', textoConfirmar:'Eliminar'});
  if(!ok) return;
  showLoading('Eliminando...');
  google.script.run.withSuccessHandler(function(r){
    hideLoading(); showToast((r&&r.message)||'Listo',(r&&r.success)?'success':'error'); if(r&&r.success) cargarSedesAdmin();
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message,'error'); })
    .eliminarSede(id, currentUser.rol);
}


// ===== INVENTARIO (Visualización / Registro / Consulta) =====
function renderInventario(page) {
  let subNav = '<div class="sub-nav">';
  // Inventario (Visualización): solo si tiene la acción Inventario Equipo
  if (hasAction('InventarioEquipo')) {
    subNav += '<button class="sub-nav-btn" onclick="showEquipoTab(\'visualizar\',this)">📋 Inventario de Equipos y Materiales</button>';
  }
  // Registro: solo si tiene la acción Registrar Equipo
  if (hasAction('RegistrarEquipo')) {
    subNav += '<button class="sub-nav-btn" onclick="showEquipoTab(\'registro\',this)">➕ Registrar Equipo/Material</button>';
  }
  // Consulta: siempre disponible en la sección Inventario
  subNav += '<button class="sub-nav-btn" onclick="showEquipoTab(\'consulta\',this)">🔍 Consulta de Equipos y Materiales</button>';
  // Categorías: solo el Administrador puede gestionarlas
  if (currentUser.rol === 'Administrador') {
    subNav += '<button class="sub-nav-btn" onclick="showEquipoTab(\'categorias\',this)">🏷️ Categorías</button>';
  }
  subNav += '</div><div id="equipoContent"></div>';
  page.innerHTML = subNav;
  var firstBtn = page.querySelector('.sub-nav-btn');
  if (firstBtn) firstBtn.click();
}

function showEquipoTab(tab, el) {
  document.querySelectorAll('.sub-nav-btn').forEach(b=>b.classList.remove('active'));
  // Si no se pasó el botón, ubicarlo por el nombre de la pestaña
  if (!el) {
    document.querySelectorAll('#pageContent .sub-nav-btn').forEach(function(b) {
      var oc = b.getAttribute('onclick') || '';
      if (oc.indexOf("'" + tab + "'") !== -1) el = b;
    });
  }
  if(el) el.classList.add('active');
  var container = document.getElementById('equipoContent');
  switch(tab) {
    case 'solicitud': renderSolicitudEquipo(container); break;
    case 'visualizar': renderVisualizacionEquipoMat(container); break;
    case 'registro': renderRegistroEquipoMat(container); break;
    case 'consulta': renderConsultaEquipoMat(container); break;
    case 'categorias': renderCategoriasEquipo(container); break;
  }
}

// ===== INVENTARIO: GESTIÓN DE CATEGORÍAS (Código Serie) =====
function renderCategoriasEquipo(container) {
  container.innerHTML =
    '<div class="card"><div class="card-header"><h3>🏷️ Categorías de Equipos/Materiales</h3></div><div class="card-body">' +
      '<p style="color:var(--text-light);font-size:0.9em;margin-top:0;">Define cada categoría con un <strong>Código Serie</strong> (prefijo). Al registrar un equipo en esa categoría, el sistema genera automáticamente un código correlativo (por ejemplo, serie <code>TAB-</code> → TAB-1, TAB-2, TAB-3...).</p>' +
      '<div class="form-grid">' +
        '<div class="form-group"><label>Nombre de la Categoría <span class="required">*</span></label><input type="text" class="form-input" id="catNombre" placeholder="Ej: Tablets, Laptops, Mobiliario"></div>' +
        '<div class="form-group"><label>Código Serie (prefijo)</label><input type="text" class="form-input" id="catSerie" placeholder="Ej: TAB-"><small style="color:var(--text-light);">Opcional. Si lo defines, el código de los equipos será correlativo.</small></div>' +
      '</div>' +
      '<button class="btn btn-primary" onclick="submitCategoriaEquipo()">➕ Registrar Categoría</button>' +
      '<div id="catListaEquipos" style="margin-top:18px;"><div class="empty-state"><div class="loader loader-dark"></div></div></div>' +
    '</div></div>';
  cargarCategoriasEquipo();
}

function cargarCategoriasEquipo() {
  var cont = document.getElementById('catListaEquipos');
  if (!cont) return;
  google.script.run.withSuccessHandler(function(cats) {
    cats = cats || [];
    if (!cats.length) {
      cont.innerHTML = '<div class="empty-state"><div class="empty-icon">🏷️</div><p>No hay categorías registradas.</p></div>';
      return;
    }
    var filas = cats.map(function(c) {
      var badge = c.estado === 'Inactivo'
        ? '<span class="badge badge-warning">Inactivo</span>'
        : '<span class="badge badge-success">Activo</span>';
      var serie = c.codigoSerie ? '<code>' + escapeHtml(c.codigoSerie) + '</code>' : '<span style="color:var(--text-light);">—</span>';
      return '<tr>' +
        '<td>' + escapeHtml(c.nombre) + '</td>' +
        '<td>' + serie + '</td>' +
        '<td style="text-align:center;">' + (c.enUso || 0) + '</td>' +
        '<td>' + badge + '</td>' +
        '<td style="white-space:nowrap;">' +
          '<button class="btn btn-sm btn-outline" onclick="editarCategoriaEquipo(\'' + c.id + '\')" data-tooltip="Editar">✏️</button> ' +
          '<button class="btn btn-sm btn-danger" onclick="delCategoriaEquipo(\'' + c.id + '\',\'' + escapeHtml(c.nombre).replace(/'/g,"\\'") + '\')" data-tooltip="Eliminar">🗑️</button>' +
        '</td>' +
      '</tr>';
    }).join('');
    cont.innerHTML = '<div class="table-container"><table class="data-table"><thead><tr>' +
      '<th>Categoría</th><th>Código Serie</th><th>Equipos</th><th>Estado</th><th>Acciones</th>' +
      '</tr></thead><tbody>' + filas + '</tbody></table></div>';
    window._categoriasEquipo = cats;
  }).withFailureHandler(function(e) {
    cont.innerHTML = '<div class="empty-state"><div class="empty-icon">⚠️</div><p>Error: ' + e.message + '</p></div>';
  }).obtenerCategoriasEquiposAdmin();
}

function submitCategoriaEquipo() {
  var nombre = document.getElementById('catNombre').value.trim();
  var serie = document.getElementById('catSerie').value.trim();
  if (!nombre) return showToast('El nombre de la categoría es obligatorio','warning');
  showLoading('Guardando categoría...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading();
    showToast(r.message, r.success ? 'success' : 'error');
    if (r.success) {
      document.getElementById('catNombre').value = '';
      document.getElementById('catSerie').value = '';
      cargarCategoriasEquipo();
    }
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message,'error'); })
    .registrarCategoriaEquipo({ nombre: nombre, codigoSerie: serie }, currentUser.usuario);
}

function editarCategoriaEquipo(id) {
  var cats = window._categoriasEquipo || [];
  var c = cats.find(function(x){ return String(x.id) === String(id); });
  if (!c) return showToast('Categoría no encontrada','error');
  var formHtml = '<input type="hidden" id="catEdId" value="'+escapeHtml(c.id)+'">' +
    '<div class="form-grid">' +
      '<div class="form-group"><label>Nombre de la Categoría <span class="required">*</span></label><input type="text" class="form-input" id="catEdNombre" value="'+escapeHtml(c.nombre)+'"></div>' +
      '<div class="form-group"><label>Código Serie (prefijo)</label><input type="text" class="form-input" id="catEdSerie" value="'+escapeHtml(c.codigoSerie||'')+'"><small style="color:var(--text-light);">Cambiarlo no renumera los equipos ya registrados.</small></div>' +
      '<div class="form-group"><label>Estado</label><select class="form-input" id="catEdEstado"><option value="Activo"'+(c.estado!=='Inactivo'?' selected':'')+'>Activo</option><option value="Inactivo"'+(c.estado==='Inactivo'?' selected':'')+'>Inactivo</option></select></div>' +
    '</div>' +
    '<div style="margin-top:15px;display:flex;gap:10px;">' +
      '<button class="btn btn-primary" onclick="submitEdicionCategoriaEquipo()">💾 Guardar Cambios</button>' +
      '<button class="btn btn-outline" onclick="closeModal()">Cancelar</button>' +
    '</div>';
  showModal('✏️ Editar Categoría', formHtml);
}

function submitEdicionCategoriaEquipo() {
  var nombre = document.getElementById('catEdNombre').value.trim();
  if (!nombre) return showToast('El nombre de la categoría es obligatorio','warning');
  var datos = {
    id: document.getElementById('catEdId').value,
    nombre: nombre,
    codigoSerie: document.getElementById('catEdSerie').value.trim(),
    estado: document.getElementById('catEdEstado').value
  };
  showLoading('Guardando cambios...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading();
    showToast(r.message, r.success ? 'success' : 'error');
    if (r.success) { closeModal(); cargarCategoriasEquipo(); }
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message,'error'); })
    .actualizarCategoriaEquipo(datos);
}

async function delCategoriaEquipo(id, nombre) {
  var ok = await confirmSystem('¿Eliminar la categoría "'+nombre+'"? Esta acción no se puede deshacer.', { peligro:true, titulo:'Eliminar categoría', textoConfirmar:'Eliminar' });
  if (!ok) return;
  showLoading('Eliminando...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading();
    showToast(r.message, r.success ? 'success' : 'error');
    if (r.success) cargarCategoriasEquipo();
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message,'error'); })
    .eliminarCategoriaEquipo(id, currentUser.rol);
}

// ===== SOLICITUD DE EQUIPO (formulario original) =====
function renderSolicitudEquipo(page) {
  google.script.run.withSuccessHandler(function(tipos) {
    let tipoOpts = '<option value="">Seleccionar tipo...</option>';
    tipos.forEach(t => { tipoOpts += '<option value="'+escapeHtml(t.nombre)+'">'+escapeHtml(t.nombre)+'</option>'; });
    
    page.innerHTML = '<div class="card"><div class="card-header"><h3>💻 Solicitud de Equipos y Materiales</h3></div><div class="card-body">' +
      '<div class="form-grid">' +
      '<div class="form-group"><label>Tipo de Equipo <span class="required">*</span></label><select class="form-input" id="eqTipo">' + tipoOpts + '</select></div>' +
      '<div class="form-group"><label>Características <span class="required">*</span></label><input type="text" class="form-input" id="eqCaract" placeholder="Características requeridas"></div>' +
      '<div class="form-group full-width"><label>Motivo de la Solicitud <span class="required">*</span></label><textarea class="form-input" id="eqMotivo" rows="3" placeholder="Motivo"></textarea></div>' +
      '<div class="form-group full-width"><label>Observación</label><textarea class="form-input" id="eqObs" rows="2" placeholder="Observaciones adicionales"></textarea></div>' +
      '</div><button class="btn btn-primary" onclick="submitEquipo()">📤 Enviar Solicitud</button></div></div>';
  }).obtenerTiposEquipos();
}

// ===== INVENTARIO: VISUALIZACIÓN =====
function renderVisualizacionEquipoMat(container) {
  var btnNuevo = hasAction('RegistrarEquipo')
    ? '<button class="btn btn-sm btn-primary" onclick="showEquipoTab(\'registro\')">➕ Nuevo</button>'
    : '';
  container.innerHTML = '<div class="card"><div class="card-header"><h3>📋 Inventario de Equipos y Materiales</h3>' +
    '<div style="display:flex;gap:8px;">' +
      '<button class="btn btn-sm btn-outline" onclick="descargarPDFEquiposMatVis()" data-tooltip="Descargar PDF">📄 PDF</button>' +
      btnNuevo +
    '</div></div>' +
    '<div class="card-body">' +
    '<div class="filter-bar" style="flex-wrap:wrap;gap:8px;">' +
    '<input type="text" class="form-input" id="emvTexto" placeholder="Buscar por nombre, serial, IMEI, número, responsable, detalles, observaciones..." style="min-width:280px;flex:1;" oninput="cargarListaEquiposMat()">' +
    '<select class="form-input" id="emvCategoria" onchange="cargarListaEquiposMat()" style="min-width:180px;"><option value="">Todas las categorías</option></select>' +
    '<select class="form-input" id="emvEstado" onchange="cargarListaEquiposMat()" style="min-width:140px;"><option value="">Todos los estados</option><option value="Activo">Activo</option><option value="Inactivo">Inactivo</option></select>' +
    '</div>' +
    '<div id="equipoMatList"><div class="empty-state"><div class="loader loader-dark"></div></div></div></div></div>';
  
  // Cargar categorías para el filtro
  google.script.run.withSuccessHandler(function(cats) {
    var sel = document.getElementById('emvCategoria');
    if (sel && cats) cats.forEach(function(c){ sel.innerHTML += '<option value="'+escapeHtml(c)+'">'+escapeHtml(c)+'</option>'; });
  }).obtenerCategoriasEquipos();
  
  cargarListaEquiposMat();
}

function cargarListaEquiposMat() {
  var txtEl = document.getElementById('emvTexto');
  var catEl = document.getElementById('emvCategoria');
  var estEl = document.getElementById('emvEstado');
  var filtros = {
    texto: txtEl ? txtEl.value : '',
    categoria: catEl ? catEl.value : '',
    estado: estEl ? estEl.value : ''
  };
  rpcLista(); google.script.run.withSuccessHandler(function(r) {
    var cont = document.getElementById('equipoMatList');
    if (!cont) return;
    var items = (r && r.resultados) || [];
    window._equiposMat = items;
    if (!items || items.length === 0) {
      cont.innerHTML = '<div class="empty-state"><div class="empty-icon">📦</div><p>No hay equipos o materiales para los filtros seleccionados.</p></div>';
      return;
    }
    var tarjetas = items.map(function(it) {
      var badge = (it.estado==='Activo'?'badge-success':'badge-danger');
      var detalle = function(lbl, val){ return val ? ('<div><span style="color:var(--text-light);">'+lbl+':</span> '+escapeHtml(val)+'</div>') : ''; };
      return '<div style="border:1px solid #e0e0e0;border-radius:10px;padding:12px 14px;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,0.06);">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;">' +
          '<span style="font-weight:700;color:var(--primary);">'+escapeHtml(it.codigo||'(sin código)')+'</span>' +
          '<span class="badge '+badge+'">'+escapeHtml(it.estado||'')+'</span>' +
        '</div>' +
        '<div style="font-weight:600;margin-bottom:6px;">'+escapeHtml(it.nombre||'')+'</div>' +
        '<div style="font-size:0.86em;line-height:1.6;">' +
          detalle('Categoría', it.categoria) +
          detalle('Marca', it.marca) +
          detalle('Modelo', it.modelo) +
          detalle('Cantidad', it.cantidad) +
          detalle('Serial', it.serial) +
          detalle('Responsable', it.nombreResponsable) +
        '</div>' +
        '<div style="margin-top:10px;">' +
          '<button class="btn btn-sm btn-primary" onclick="mostrarAccionesEquipo(\''+it.id+'\')">⚙️ Acciones</button>' +
        '</div>' +
      '</div>';
    }).join('');
    cont.innerHTML = '<p style="font-size:0.82em;color:var(--text-light);margin-bottom:10px;">'+items.length+' registro(s)</p>' +
      '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px;">'+tarjetas+'</div>';
  }).withFailureHandler(function(e) {
    document.getElementById('equipoMatList').innerHTML = '<div class="empty-state"><div class="empty-icon">⚠️</div><p>Error: '+e.message+'</p></div>';
  }).consultarEquiposMateriales(filtros);
}

function descargarPDFEquiposMatVis() {
  var txtEl = document.getElementById('emvTexto');
  var catEl = document.getElementById('emvCategoria');
  var estEl = document.getElementById('emvEstado');
  var filtros = {
    texto: txtEl ? txtEl.value : '',
    categoria: catEl ? catEl.value : '',
    estado: estEl ? estEl.value : ''
  };
  descargarPDFEquiposMat(filtros);
}

function descargarPDFEquiposMat(filtros) {
  showLoading('Generando PDF...');
  google.script.run.withSuccessHandler(function(base64) {
    hideLoading();
    if (!base64) return showToast('Error al generar el PDF','error');
    var link = document.createElement('a');
    link.href = 'data:application/pdf;base64,' + base64;
    link.download = 'Inventario_Equipos.pdf';
    link.click();
    showToast('PDF descargado','success');
  }).withFailureHandler(function(e) {
    hideLoading(); showToast('Error: '+e.message,'error');
  }).generarReportePDFEquiposMateriales(filtros);
}

// Muestra una ventana con todas las acciones disponibles para un equipo
// Etiqueta del documento a partir del Tipo de Documento registrado.
// Misma lógica que el Acta de Entrega: si no hay tipo, muestra "Nro. Documento".
function etiquetaDocumento(tipoDocumento) {
  return String(tipoDocumento || '').trim() || 'Nro. Documento';
}

// Línea "Tipo de Documento: Número" (vacía si no hay número registrado)
function lineaDocumento(tipoDocumento, documento) {
  if (!documento || !String(documento).trim()) return '';
  return '<br>' + escapeHtml(etiquetaDocumento(tipoDocumento)) + ': ' + escapeHtml(String(documento).trim());
}

function mostrarAccionesEquipo(id) {
  var it = (window._equiposMat||[]).find(function(x){ return x.id === id; });
  if (!it) return showToast('Registro no encontrado','error');
  
  var info = '<div style="background:var(--primary-softer);border-radius:8px;padding:12px 14px;margin-bottom:14px;border:1px solid var(--primary-soft-border);font-size:0.88em;">' +
    '<strong>' + escapeHtml(it.nombre||'') + '</strong>' +
    (it.codigo ? ' · Código: ' + escapeHtml(it.codigo) : '') +
    (it.nombreResponsable
      ? '<br>Responsable: ' + escapeHtml(it.nombreResponsable) +
        lineaDocumento(it.tipoDocumentoResponsable, it.documentoResponsable)
      : '<br><span style="color:var(--text-light);">Sin responsable asignado</span>') +
    '</div>';
  
  var botones = '<div style="display:flex;flex-direction:column;gap:8px;">';
  botones += '<button class="btn btn-outline" style="justify-content:flex-start;" onclick="closeModal();verEquipoMat(\''+it.id+'\')">👁️ Ver Detalle</button>';
  var esAdmin = (currentUser.rol === 'Administrador');
  if (hasAction('editar')) {
    botones += '<button class="btn btn-outline" style="justify-content:flex-start;" onclick="closeModal();editarEquipoMat(\''+it.id+'\')">✏️ Editar</button>';
  }
  if (esAdmin) {
    botones += '<button class="btn btn-warning" style="justify-content:flex-start;" onclick="closeModal();devolverEquipoMat(\''+it.id+'\')">↩️ Devolución</button>';
    botones += '<button class="btn btn-primary" style="justify-content:flex-start;" onclick="closeModal();reasignarEquipoMat(\''+it.id+'\')">🔄 Reasignar</button>';
  }
  if (esAdmin && it.idResponsable) {
    botones += '<button class="btn btn-outline" style="justify-content:flex-start;" onclick="closeModal();reimprimirAsignacionEquipo(\''+it.id+'\')">🖨️ Reimprimir Comprobante de Asignación</button>';
    botones += '<button class="btn btn-outline" style="justify-content:flex-start;" onclick="closeModal();generarActaEntrega(\''+it.id+'\')">📄 Acta de Entrega</button>';
  }
  if (hasAction('eliminar')) {
    botones += '<button class="btn btn-danger" style="justify-content:flex-start;" onclick="closeModal();delEquipoMat(\''+it.id+'\')">🗑️ Eliminar</button>';
  }
  botones += '</div>';
  
  showModal('⚙️ Acciones del Equipo', info + botones);
}

function verEquipoMat(id) {
  var it = (window._equiposMat||[]).find(function(x){ return x.id === id; });
  if (!it) return showToast('Registro no encontrado','error');
  var d = '<div class="detail-grid">' +
    campoDet('Código', it.codigo) + campoDet('Nombre', it.nombre) +
    campoDet('Categoría', it.categoria) + campoDet('Marca', it.marca) +
    campoDet('Modelo', it.modelo) + campoDet('Cantidad', it.cantidad) +
    campoDet('IMEI 1', it.imei1) + campoDet('IMEI 2', it.imei2) +
    campoDet('Número', it.numero) + campoDet('Serial', it.serial) +
    campoDet('Accesorios', it.accesorios) +
    campoDet('Características', it.caracteristicas) + campoDet('Detalles', it.detalles) +
    campoDet('Responsable', it.nombreResponsable) + campoDet('Observaciones', it.observaciones) +
    campoDet('Fecha de Registro', it.fechaRegistro) + campoDet('Estado', it.estado) +
    '</div>' +
    '<div style="margin-top:18px;"><h4 style="color:var(--primary);font-size:0.9em;border-bottom:2px solid var(--primary);padding-bottom:5px;">📜 Historial de Cambios</h4>' +
    '<div id="histEquipoCont"><div class="empty-state" style="padding:14px;"><div class="loader loader-dark"></div></div></div></div>';
  showModal('Detalle de Equipo/Material', d);
  
  // Cargar historial de cambios
  google.script.run.withSuccessHandler(function(hist) {
    var cont = document.getElementById('histEquipoCont');
    if (!cont) return;
    if (!hist || hist.length === 0) {
      cont.innerHTML = '<p style="font-size:0.82em;color:var(--text-light);padding:8px 0;">Sin cambios registrados.</p>';
      return;
    }
    var html = '<div class="table-container"><table class="data-table" style="font-size:0.82em;"><thead><tr>' +
      '<th>Tipo</th><th>Fecha</th><th>Hora</th><th>Responsable</th><th>Detalles</th><th>Observaciones</th><th>Registrado por</th><th>Adjuntos</th>' +
      '</tr></thead><tbody>';
    hist.forEach(function(h) {
      // Para reasignación, mostrar anterior → nuevo; para otros, el responsable
      var respCol;
      if (h.tipoCambio === 'Reasignación' && (h.responsableAnterior || h.responsableNuevo)) {
        respCol = escapeHtml(h.responsableAnterior||'(ninguno)') + ' → ' + escapeHtml(h.responsableNuevo||'-');
      } else {
        respCol = escapeHtml(h.responsable||'-');
      }
      var badgeClass = (h.tipoCambio === 'Reasignación') ? 'badge-success' : 'badge-warning';
      var nPdf = (h.archivosPdf||[]).length, nImg = (h.imagenes||[]).length;
      var resumen = '';
      if (nPdf || nImg) {
        resumen = '<span class="badge badge-info" style="margin-left:4px;">' +
          (nPdf ? '📄'+nPdf : '') + (nPdf && nImg ? ' ' : '') + (nImg ? '🖼️'+nImg : '') + '</span>';
      }
      var accion = '<button class="btn btn-sm btn-outline" title="Adjuntar / ver archivos" onclick="gestionarAdjuntosHistorial(\''+h.id+'\',\''+it.id+'\')">📎</button>' + resumen;
      html += '<tr>' +
        '<td><span class="badge '+badgeClass+'">'+escapeHtml(h.tipoCambio||'')+'</span></td>' +
        '<td>'+escapeHtml(h.fecha||'-')+'</td>' +
        '<td>'+escapeHtml(h.hora||'-')+'</td>' +
        '<td>'+respCol+'</td>' +
        '<td>'+escapeHtml(h.detalles||'-')+'</td>' +
        '<td>'+escapeHtml(h.observaciones||'-')+'</td>' +
        '<td>'+escapeHtml(h.usuarioRegistro||'-')+'</td>' +
        '<td style="white-space:nowrap;">'+accion+'</td>' +
        '</tr>';
    });
    html += '</tbody></table></div>';
    cont.innerHTML = html;
  }).withFailureHandler(function() {
    var cont = document.getElementById('histEquipoCont');
    if (cont) cont.innerHTML = '<p style="font-size:0.82em;color:var(--danger);">No se pudo cargar el historial.</p>';
  }).obtenerHistorialEquipo(it.id);
}

// =====================================================
// ADJUNTOS DEL HISTORIAL (hasta 2 PDF y 5 imágenes por registro)
// =====================================================
window._histAdj = { historialId:'', equipoId:'', maxPdf:2, maxImg:5, existePdf:[], existeImg:[], nuevosPdf:[], nuevasImg:[] };

function gestionarAdjuntosHistorial(historialId, equipoId) {
  window._histAdj = { historialId:historialId, equipoId:equipoId, maxPdf:2, maxImg:5, existePdf:[], existeImg:[], nuevosPdf:[], nuevasImg:[] };
  showModal('📎 Adjuntos del Registro', '<div class="empty-state" style="padding:20px;"><div class="loader loader-dark"></div><p>Cargando adjuntos...</p></div>');
  google.script.run.withSuccessHandler(function(res){
    if (!res || !res.success) { showToast((res&&res.message)||'No se pudo cargar','error'); return; }
    window._histAdj.existePdf = res.pdfs || [];
    window._histAdj.existeImg = res.imagenes || [];
    window._histAdj.maxPdf = res.maxPdf || 2;
    window._histAdj.maxImg = res.maxImg || 5;
    renderAdjuntosHistorial();
  }).withFailureHandler(function(e){
    showToast('Error: '+e.message,'error');
  }).obtenerAdjuntosHistorial(historialId);
}

function renderAdjuntosHistorial() {
  var st = window._histAdj;
  var totPdf = st.existePdf.length + st.nuevosPdf.length;
  var totImg = st.existeImg.length + st.nuevasImg.length;
  var puedePdf = totPdf < st.maxPdf;
  var puedeImg = totImg < st.maxImg;

  var html = '';

  // ---- PDFs ----
  html += '<div style="margin-bottom:18px;">';
  html += '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">' +
    '<h4 style="color:var(--primary);font-size:0.9em;">📄 Archivos PDF</h4>' +
    '<span style="font-size:0.78em;color:var(--text-light);">'+totPdf+' de '+st.maxPdf+'</span></div>';
  if (st.existePdf.length === 0 && st.nuevosPdf.length === 0) {
    html += '<p style="font-size:0.82em;color:var(--text-light);margin-bottom:8px;">Sin PDF adjuntos.</p>';
  } else {
    html += '<div style="display:flex;flex-direction:column;gap:6px;margin-bottom:8px;">';
    st.existePdf.forEach(function(p){
      html += '<div class="adj-file-row"><span class="adj-file-name">📄 '+escapeHtml(p.name||'Documento.pdf')+'</span>' +
        '<span style="display:flex;gap:6px;"><a class="btn btn-sm btn-outline" href="'+p.view+'" target="_blank" rel="noopener">Ver</a>' +
        '<button class="btn btn-sm btn-danger" onclick="histEliminarAdjunto(\'pdf\',\''+p.id+'\')">🗑️</button></span></div>';
    });
    st.nuevosPdf.forEach(function(p,i){
      html += '<div class="adj-file-row" style="border-style:dashed;"><span class="adj-file-name">📄 '+escapeHtml(p.name||('Nuevo '+(i+1)+'.pdf'))+' <em style="color:var(--accent);font-size:0.85em;">(pendiente)</em></span>' +
        '<button class="btn btn-sm btn-outline" onclick="histRemoveNuevoPdf('+i+')">✕</button></div>';
    });
    html += '</div>';
  }
  if (puedePdf) {
    html += '<input type="file" id="histPdfInput" accept="application/pdf" multiple style="display:none;" onchange="histAddPdfs(this)">' +
      '<button class="btn btn-sm btn-outline" onclick="document.getElementById(\'histPdfInput\').click()">+ Agregar PDF</button>';
  } else {
    html += '<p style="font-size:0.76em;color:var(--text-light);">Máximo de PDF alcanzado.</p>';
  }
  html += '</div>';

  // ---- Imágenes ----
  html += '<div style="margin-bottom:8px;border-top:1px solid var(--border);padding-top:14px;">';
  html += '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">' +
    '<h4 style="color:var(--primary);font-size:0.9em;">🖼️ Imágenes</h4>' +
    '<span style="font-size:0.78em;color:var(--text-light);">'+totImg+' de '+st.maxImg+'</span></div>';
  if (st.existeImg.length === 0 && st.nuevasImg.length === 0) {
    html += '<p style="font-size:0.82em;color:var(--text-light);margin-bottom:8px;">Sin imágenes adjuntas.</p>';
  } else {
    html += '<div class="sop-img-grid" style="margin-bottom:8px;">';
    st.existeImg.forEach(function(im){
      html += '<div class="sop-img-thumb"><a href="'+im.view+'" target="_blank" rel="noopener"><img src="'+im.thumb+'" alt="img" loading="lazy"></a>' +
        '<button type="button" class="sop-img-del" onclick="histEliminarAdjunto(\'imagen\',\''+im.id+'\')" title="Eliminar">✕</button></div>';
    });
    st.nuevasImg.forEach(function(src,i){
      html += '<div class="sop-img-thumb" style="border-style:dashed;"><img src="'+src+'" alt="img">' +
        '<button type="button" class="sop-img-del" onclick="histRemoveNuevaImg('+i+')" title="Quitar">✕</button></div>';
    });
    html += '</div>';
  }
  if (puedeImg) {
    html += '<input type="file" id="histImgInput" accept="image/*" multiple style="display:none;" onchange="histAddImgs(this)">' +
      '<button class="btn btn-sm btn-outline" onclick="document.getElementById(\'histImgInput\').click()">+ Agregar Imágenes</button>';
  } else {
    html += '<p style="font-size:0.76em;color:var(--text-light);">Máximo de imágenes alcanzado.</p>';
  }
  html += '</div>';

  // ---- Botones ----
  html += '<div style="display:flex;gap:8px;margin-top:18px;border-top:1px solid var(--border);padding-top:14px;">';
  if (st.nuevosPdf.length || st.nuevasImg.length) {
    html += '<button class="btn btn-primary" onclick="histGuardarAdjuntos()">💾 Guardar adjuntos ('+(st.nuevosPdf.length+st.nuevasImg.length)+')</button>';
  }
  html += '<button class="btn btn-outline" onclick="verEquipoMat(\''+st.equipoId+'\')">← Volver al detalle</button>';
  html += '</div>';

  var body = document.getElementById('modalBody');
  if (body) body.innerHTML = html;
}

function histFileToDataUrl(file, cb) {
  var reader = new FileReader();
  reader.onload = function(e){ cb(e.target.result); };
  reader.onerror = function(){ cb(null); };
  reader.readAsDataURL(file);
}

function histAddPdfs(input) {
  var files = Array.prototype.slice.call(input.files||[]);
  input.value = '';
  var st = window._histAdj;
  var disponibles = st.maxPdf - st.existePdf.length - st.nuevosPdf.length;
  if (disponibles <= 0) { showToast('Máximo '+st.maxPdf+' PDF','warning'); return; }
  var validos = files.filter(function(f){ return f.type === 'application/pdf' || /\.pdf$/i.test(f.name); });
  if (validos.length < files.length) showToast('Solo se aceptan archivos PDF','warning');
  var aProcesar = validos.slice(0, disponibles);
  if (validos.length > disponibles) showToast('Se agregarán '+disponibles+' PDF (máximo '+st.maxPdf+')','warning');
  var pend = aProcesar.length;
  if (!pend) return;
  aProcesar.forEach(function(file){
    histFileToDataUrl(file, function(dataUrl){
      if (dataUrl) st.nuevosPdf.push({ name: file.name, data: dataUrl });
      pend--;
      if (pend <= 0) renderAdjuntosHistorial();
    });
  });
}

function histAddImgs(input) {
  var files = Array.prototype.slice.call(input.files||[]);
  input.value = '';
  var st = window._histAdj;
  var disponibles = st.maxImg - st.existeImg.length - st.nuevasImg.length;
  if (disponibles <= 0) { showToast('Máximo '+st.maxImg+' imágenes','warning'); return; }
  var validos = files.filter(function(f){ return /^image\//.test(f.type); });
  if (validos.length < files.length) showToast('Solo se aceptan imágenes','warning');
  var aProcesar = validos.slice(0, disponibles);
  if (validos.length > disponibles) showToast('Se agregarán '+disponibles+' imagen(es) (máximo '+st.maxImg+')','warning');
  var pend = aProcesar.length;
  if (!pend) return;
  aProcesar.forEach(function(file){
    sopCompressImage(file, function(dataUrl){
      if (dataUrl) st.nuevasImg.push(dataUrl);
      pend--;
      if (pend <= 0) renderAdjuntosHistorial();
    });
  });
}

function histRemoveNuevoPdf(idx) { window._histAdj.nuevosPdf.splice(idx,1); renderAdjuntosHistorial(); }
function histRemoveNuevaImg(idx) { window._histAdj.nuevasImg.splice(idx,1); renderAdjuntosHistorial(); }

function histGuardarAdjuntos() {
  var st = window._histAdj;
  if (!st.nuevosPdf.length && !st.nuevasImg.length) return;
  showLoading('Guardando adjuntos...');
  google.script.run.withSuccessHandler(function(res){
    hideLoading();
    showToast((res&&res.message)||'Listo', (res&&res.success)?'success':'error');
    if (res && res.success) {
      st.existePdf = res.pdfs || [];
      st.existeImg = res.imagenes || [];
      st.nuevosPdf = [];
      st.nuevasImg = [];
      renderAdjuntosHistorial();
    }
  }).withFailureHandler(function(e){
    hideLoading(); showToast('Error: '+e.message,'error');
  }).agregarAdjuntosHistorial(st.historialId, st.nuevosPdf, st.nuevasImg);
}

async function histEliminarAdjunto(tipo, fileId) {
  if (!(await confirmSystem('¿Eliminar este adjunto?'))) return;
  var st = window._histAdj;
  showLoading('Eliminando...');
  google.script.run.withSuccessHandler(function(res){
    hideLoading();
    showToast((res&&res.message)||'Listo', (res&&res.success)?'success':'error');
    if (res && res.success) {
      st.existePdf = res.pdfs || [];
      st.existeImg = res.imagenes || [];
      renderAdjuntosHistorial();
    }
  }).withFailureHandler(function(e){
    hideLoading(); showToast('Error: '+e.message,'error');
  }).eliminarAdjuntoHistorial(st.historialId, tipo, fileId);
}

function campoDet(label, val) {
  if (val === undefined || val === null || String(val).trim() === '') return '';
  return '<div class="detail-label">'+label+'</div><div class="detail-value">'+escapeHtml(String(val))+'</div>';
}

// ===== INVENTARIO: REGISTRO / EDICIÓN =====
function renderRegistroEquipoMat(container, editData) {
  container.innerHTML = '<div class="empty-state"><div class="loader loader-dark"></div></div>';
  google.script.run.withSuccessHandler(function(responsables) {
    responsables = responsables || [];
    var d = editData || {};
    var respOpts = '<option value="">Seleccionar responsable...</option>';
    responsables.forEach(function(r) {
      var nombreComp = (r.nombre + ' ' + r.apellido).trim();
      respOpts += '<option value="'+r.id+'"'+(String(r.id)===String(d.idResponsable)?' selected':'')+'>'+escapeHtml(nombreComp)+' ('+escapeHtml(r.correo)+')</option>';
    });
    
    var titulo = d.id ? '✏️ Editar Equipo/Material' : '➕ Registrar Equipo/Material';
    container.innerHTML = '<div class="card"><div class="card-header"><h3>'+titulo+'</h3></div><div class="card-body">' +
      '<input type="hidden" id="emId" value="'+(d.id||'')+'">' +
      '<div class="form-grid">' +
      '<div class="form-group"><label>Código</label><input type="text" class="form-input" id="emCodigo" placeholder="Se asigna automáticamente" value="'+escapeHtml(d.codigo||'')+'" readonly style="background:var(--primary-softer);cursor:not-allowed;"><small id="emCodigoHint" style="color:var(--text-light);"></small></div>' +
      '<div class="form-group"><label>Nombre <span class="required">*</span></label><input type="text" class="form-input" id="emNombre" placeholder="Nombre del equipo/material" value="'+escapeHtml(d.nombre||'')+'"></div>' +
      '<div class="form-group"><label>Categoría <span class="required">*</span></label><select class="form-input" id="emCategoria" onchange="onCambioCategoriaRegistro()"><option value="">Seleccionar categoría...</option></select></div>' +
      '<div class="form-group"><label>Marca</label><input type="text" class="form-input" id="emMarca" placeholder="Marca del equipo" value="'+escapeHtml(d.marca||'')+'"></div>' +
      '<div class="form-group"><label>Modelo</label><input type="text" class="form-input" id="emModelo" placeholder="Modelo del equipo" value="'+escapeHtml(d.modelo||'')+'"></div>' +
      '<div class="form-group"><label>Cantidad</label><input type="number" class="form-input" id="emCantidad" placeholder="1" min="0" value="'+escapeHtml(d.cantidad||'')+'"></div>' +
      '<div class="form-group"><label>IMEI 1</label><input type="text" class="form-input" id="emImei1" placeholder="IMEI principal" value="'+escapeHtml(d.imei1||'')+'"></div>' +
      '<div class="form-group"><label>IMEI 2</label><input type="text" class="form-input" id="emImei2" placeholder="IMEI secundario" value="'+escapeHtml(d.imei2||'')+'"></div>' +
      '<div class="form-group"><label>Número</label><input type="text" class="form-input" id="emNumero" placeholder="Número (línea, inventario...)" value="'+escapeHtml(d.numero||'')+'"></div>' +
      '<div class="form-group"><label>Serial</label><input type="text" class="form-input" id="emSerial" placeholder="Número de serie" value="'+escapeHtml(d.serial||'')+'"></div>' +
      '<div class="form-group"><label>Responsable</label><select class="form-input" id="emResponsable">'+respOpts+'</select></div>' +
      '<div class="form-group full-width"><label>Accesorios</label><textarea class="form-input" id="emAccesorios" rows="2" placeholder="Ej: Cargador, mochila, mouse (se muestran en el Acta de Entrega)">'+escapeHtml(d.accesorios||'')+'</textarea></div>' +
      '<div class="form-group full-width"><label>Características</label><textarea class="form-input" id="emCaract" rows="2" placeholder="Características técnicas">'+escapeHtml(d.caracteristicas||'')+'</textarea></div>' +
      '<div class="form-group full-width"><label>Detalles</label><textarea class="form-input" id="emDetalles" rows="2" placeholder="Detalles adicionales">'+escapeHtml(d.detalles||'')+'</textarea></div>' +
      '<div class="form-group full-width"><label>Observaciones</label><textarea class="form-input" id="emObs" rows="2" placeholder="Observaciones">'+escapeHtml(d.observaciones||'')+'</textarea></div>' +
      (d.id ? '<div class="form-group"><label>Estado</label><select class="form-input" id="emEstado"><option value="Activo"'+(d.estado==='Activo'?' selected':'')+'>Activo</option><option value="Inactivo"'+(d.estado==='Inactivo'?' selected':'')+'>Inactivo</option></select></div>' : '') +
      '</div>' +
      '<button class="btn btn-primary" onclick="submitEquipoMat()">'+(d.id?'💾 Guardar Cambios':'➕ Registrar')+'</button>' +
      (d.id ? ' <button class="btn btn-outline" onclick="showEquipoTab(\'visualizar\')">Cancelar</button>' : '') +
      '</div></div>';
    
    // Poblar el select de categorías (configuradas con Código Serie)
    google.script.run.withSuccessHandler(function(cats) {
      var sel = document.getElementById('emCategoria');
      if (!sel) return;
      cats = cats || [];
      var cur = String(d.categoria || '');
      var encontrada = false;
      cats.forEach(function(c) {
        var o = document.createElement('option');
        o.value = c.nombre;
        o.textContent = c.nombre + (c.codigoSerie ? ' (' + c.codigoSerie + ')' : '');
        if (cur && c.nombre === cur) { o.selected = true; encontrada = true; }
        sel.appendChild(o);
      });
      // Conservar una categoría previa que ya no esté en la configuración
      if (cur && !encontrada) {
        var o = document.createElement('option');
        o.value = cur; o.textContent = cur; o.selected = true;
        sel.appendChild(o);
      }
      // Guardar el código/categoría originales (para no renumerar en edición)
      var codEl = document.getElementById('emCodigo');
      if (codEl) { codEl.dataset.origCat = cur; codEl.dataset.origCod = String(d.codigo || ''); }
      // Sincronizar el código automático según la categoría seleccionada
      onCambioCategoriaRegistro();
    }).obtenerCategoriasEquiposConfig();
  }).withFailureHandler(function(e) {
    container.innerHTML = '<div class="empty-state"><div class="empty-icon">⚠️</div><p>Error: '+e.message+'</p></div>';
  }).obtenerCorreosCorporativosActivos();
}

// El Código SIEMPRE se deriva de la categoría (campo de solo lectura).
// Reglas:
//  - Sin categoría => código vacío.
//  - Categoría con Código Serie => correlativo automático (en edición, si la
//    categoría no cambió, se conserva el código actual para no renumerar).
//  - Categoría sin Código Serie => el equipo queda sin código.
function _syncCodigoCategoria(selId, codId, hintId, idId) {
  var catEl = document.getElementById(selId);
  var codEl = document.getElementById(codId);
  var hintEl = document.getElementById(hintId);
  var idEl = document.getElementById(idId);
  if (!catEl || !codEl) return;
  var esEdicion = !!(idEl && idEl.value);
  var origCat = codEl.dataset.origCat || '';
  var origCod = codEl.dataset.origCod || '';
  var nombre = catEl.value;
  if (!nombre) {
    codEl.value = '';
    if (hintEl) hintEl.textContent = 'Seleccione una categoría (obligatorio).';
    return;
  }
  google.script.run.withSuccessHandler(function(r) {
    if (r && r.codigoSerie) {
      if (esEdicion && nombre === origCat && origCod) {
        codEl.value = origCod;
        if (hintEl) hintEl.textContent = 'Código actual (serie ' + r.codigoSerie + ').';
      } else {
        codEl.value = r.siguienteCodigo;
        if (hintEl) hintEl.textContent = 'Código automático (serie ' + r.codigoSerie + '). Se confirma al guardar.';
      }
    } else {
      if (esEdicion && nombre === origCat) { codEl.value = origCod || ''; }
      else { codEl.value = ''; }
      if (hintEl) hintEl.textContent = 'Esta categoría no tiene Código Serie; el equipo quedará sin código.';
    }
  }).withFailureHandler(function(){}).obtenerSiguienteCodigoCategoria(nombre);
}

function onCambioCategoriaRegistro() {
  _syncCodigoCategoria('emCategoria', 'emCodigo', 'emCodigoHint', 'emId');
}
function onCambioCategoriaEdicion() {
  _syncCodigoCategoria('emeCategoria', 'emeCodigo', 'emeCodigoHint', 'emeId');
}

function submitEquipoMat() {
  var nombre = document.getElementById('emNombre').value.trim();
  if (!nombre) return showToast('El nombre es obligatorio','warning');
  var categoria = document.getElementById('emCategoria').value.trim();
  if (!categoria) return showToast('La categoría es obligatoria','warning');

  var datos = {
    id: document.getElementById('emId').value,
    codigo: document.getElementById('emCodigo').value.trim(),
    nombre: nombre,
    categoria: categoria,
    marca: document.getElementById('emMarca').value.trim(),
    modelo: document.getElementById('emModelo').value.trim(),
    cantidad: document.getElementById('emCantidad').value.trim(),
    imei1: document.getElementById('emImei1').value.trim(),
    imei2: document.getElementById('emImei2').value.trim(),
    numero: document.getElementById('emNumero').value.trim(),
    serial: document.getElementById('emSerial').value.trim(),
    accesorios: document.getElementById('emAccesorios').value.trim(),
    caracteristicas: document.getElementById('emCaract').value.trim(),
    detalles: document.getElementById('emDetalles').value.trim(),
    idResponsable: document.getElementById('emResponsable').value,
    observaciones: document.getElementById('emObs').value.trim()
  };
  var estadoEl = document.getElementById('emEstado');
  if (estadoEl) datos.estado = estadoEl.value;
  
  showLoading('Guardando...');
  if (datos.id) {
    google.script.run.withSuccessHandler(function(r) {
      hideLoading(); showToast(r.message, r.success?'success':'error');
      if (r.success) { if (hasAction('InventarioEquipo')) showEquipoTab('visualizar'); else showEquipoTab('registro'); }
    }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message,'error'); })
      .actualizarEquipoMaterial(datos);
  } else {
    google.script.run.withSuccessHandler(function(r) {
      hideLoading(); showToast(r.message, r.success?'success':'error');
      if (r.success) { if (hasAction('InventarioEquipo')) showEquipoTab('visualizar'); else showEquipoTab('registro'); }
    }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message,'error'); })
      .registrarEquipoMaterial(datos, currentUser.usuario);
  }
}

function editarEquipoMat(id) {
  var it = (window._equiposMat||[]).find(function(x){ return x.id === id; });
  if (!it) return showToast('Registro no encontrado','error');
  
  showLoading('Cargando datos...');
  google.script.run.withSuccessHandler(function(responsables) {
    hideLoading();
    responsables = responsables || [];
    var d = it;
    var respOpts = '<option value="">Seleccionar responsable...</option>';
    responsables.forEach(function(r) {
      var nombreComp = (r.nombre + ' ' + r.apellido).trim();
      respOpts += '<option value="'+r.id+'"'+(String(r.id)===String(d.idResponsable)?' selected':'')+'>'+escapeHtml(nombreComp)+' ('+escapeHtml(r.correo)+')</option>';
    });
    
    var formHtml = '<input type="hidden" id="emeId" value="'+escapeHtml(d.id||'')+'">' +
      '<div class="form-grid">' +
      '<div class="form-group"><label>Código</label><input type="text" class="form-input" id="emeCodigo" placeholder="Se asigna automáticamente" value="'+escapeHtml(d.codigo||'')+'" readonly style="background:var(--primary-softer);cursor:not-allowed;"><small id="emeCodigoHint" style="color:var(--text-light);"></small></div>' +
      '<div class="form-group"><label>Nombre <span class="required">*</span></label><input type="text" class="form-input" id="emeNombre" placeholder="Nombre del equipo/material" value="'+escapeHtml(d.nombre||'')+'"></div>' +
      '<div class="form-group"><label>Categoría <span class="required">*</span></label><select class="form-input" id="emeCategoria" onchange="onCambioCategoriaEdicion()"><option value="">Seleccionar categoría...</option></select></div>' +
      '<div class="form-group"><label>Marca</label><input type="text" class="form-input" id="emeMarca" placeholder="Marca del equipo" value="'+escapeHtml(d.marca||'')+'"></div>' +
      '<div class="form-group"><label>Modelo</label><input type="text" class="form-input" id="emeModelo" placeholder="Modelo del equipo" value="'+escapeHtml(d.modelo||'')+'"></div>' +
      '<div class="form-group"><label>Cantidad</label><input type="number" class="form-input" id="emeCantidad" placeholder="1" min="0" value="'+escapeHtml(d.cantidad||'')+'"></div>' +
      '<div class="form-group"><label>IMEI 1</label><input type="text" class="form-input" id="emeImei1" placeholder="IMEI principal" value="'+escapeHtml(d.imei1||'')+'"></div>' +
      '<div class="form-group"><label>IMEI 2</label><input type="text" class="form-input" id="emeImei2" placeholder="IMEI secundario" value="'+escapeHtml(d.imei2||'')+'"></div>' +
      '<div class="form-group"><label>Número</label><input type="text" class="form-input" id="emeNumero" placeholder="Número (línea, inventario...)" value="'+escapeHtml(d.numero||'')+'"></div>' +
      '<div class="form-group"><label>Serial</label><input type="text" class="form-input" id="emeSerial" placeholder="Número de serie" value="'+escapeHtml(d.serial||'')+'"></div>' +
      '<div class="form-group"><label>Responsable</label><select class="form-input" id="emeResponsable">'+respOpts+'</select></div>' +
      '<div class="form-group"><label>Estado</label><select class="form-input" id="emeEstado"><option value="Activo"'+(d.estado==='Activo'?' selected':'')+'>Activo</option><option value="Inactivo"'+(d.estado==='Inactivo'?' selected':'')+'>Inactivo</option></select></div>' +
      '<div class="form-group full-width"><label>Accesorios</label><textarea class="form-input" id="emeAccesorios" rows="2" placeholder="Ej: Cargador, mochila, mouse (se muestran en el Acta de Entrega)">'+escapeHtml(d.accesorios||'')+'</textarea></div>' +
      '<div class="form-group full-width"><label>Características</label><textarea class="form-input" id="emeCaract" rows="2" placeholder="Características técnicas">'+escapeHtml(d.caracteristicas||'')+'</textarea></div>' +
      '<div class="form-group full-width"><label>Detalles</label><textarea class="form-input" id="emeDetalles" rows="2" placeholder="Detalles adicionales">'+escapeHtml(d.detalles||'')+'</textarea></div>' +
      '<div class="form-group full-width"><label>Observaciones</label><textarea class="form-input" id="emeObs" rows="2" placeholder="Observaciones">'+escapeHtml(d.observaciones||'')+'</textarea></div>' +
      '</div>' +
      '<div style="margin-top:15px;display:flex;gap:10px;">' +
      '<button class="btn btn-primary" onclick="submitEquipoMatModal()">💾 Guardar Cambios</button>' +
      '<button class="btn btn-outline" onclick="closeModal()">Cancelar</button>' +
      '</div>';
    
    showModal('✏️ Editar Equipo/Material', formHtml);
    
    // Poblar el select de categorías (no se regenera el código en edición)
    google.script.run.withSuccessHandler(function(cats) {
      var sel = document.getElementById('emeCategoria');
      if (!sel) return;
      cats = cats || [];
      var cur = String(d.categoria || '');
      var encontrada = false;
      cats.forEach(function(c) {
        var o = document.createElement('option');
        o.value = c.nombre;
        o.textContent = c.nombre + (c.codigoSerie ? ' (' + c.codigoSerie + ')' : '');
        if (cur && c.nombre === cur) { o.selected = true; encontrada = true; }
        sel.appendChild(o);
      });
      if (cur && !encontrada) {
        var o = document.createElement('option');
        o.value = cur; o.textContent = cur; o.selected = true;
        sel.appendChild(o);
      }
      // Guardar el código/categoría originales y sincronizar el código automático
      var codEl = document.getElementById('emeCodigo');
      if (codEl) { codEl.dataset.origCat = cur; codEl.dataset.origCod = String(d.codigo || ''); }
      onCambioCategoriaEdicion();
    }).obtenerCategoriasEquiposConfig();
  }).withFailureHandler(function(e) {
    hideLoading(); showToast('Error al cargar datos: '+e.message,'error');
  }).obtenerCorreosCorporativosActivos();
}

function submitEquipoMatModal() {
  var nombre = document.getElementById('emeNombre').value.trim();
  if (!nombre) return showToast('El nombre es obligatorio','warning');
  var categoriaEme = document.getElementById('emeCategoria').value.trim();
  if (!categoriaEme) return showToast('La categoría es obligatoria','warning');
  
  var datos = {
    id: document.getElementById('emeId').value,
    codigo: document.getElementById('emeCodigo').value.trim(),
    nombre: nombre,
    categoria: document.getElementById('emeCategoria').value.trim(),
    marca: document.getElementById('emeMarca').value.trim(),
    modelo: document.getElementById('emeModelo').value.trim(),
    cantidad: document.getElementById('emeCantidad').value.trim(),
    imei1: document.getElementById('emeImei1').value.trim(),
    imei2: document.getElementById('emeImei2').value.trim(),
    numero: document.getElementById('emeNumero').value.trim(),
    serial: document.getElementById('emeSerial').value.trim(),
    accesorios: document.getElementById('emeAccesorios').value.trim(),
    caracteristicas: document.getElementById('emeCaract').value.trim(),
    detalles: document.getElementById('emeDetalles').value.trim(),
    idResponsable: document.getElementById('emeResponsable').value,
    observaciones: document.getElementById('emeObs').value.trim(),
    estado: document.getElementById('emeEstado').value
  };
  
  showLoading('Guardando cambios...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading();
    showToast(r.message, r.success?'success':'error');
    if (r.success) { closeModal(); cargarListaEquiposMat(); }
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message,'error'); })
    .actualizarEquipoMaterial(datos);
}

// ===== DEVOLUCIÓN DE EQUIPOS =====
function devolverEquipoMat(id) {
  var it = (window._equiposMat||[]).find(function(x){ return x.id === id; });
  if (!it) return showToast('Registro no encontrado','error');
  
  var formHtml = '<input type="hidden" id="devId" value="'+escapeHtml(it.id||'')+'">' +
    '<div style="background:#fff8e1;border-radius:8px;padding:14px 16px;margin-bottom:16px;border:1px solid #ffe082;">' +
    '<p style="margin:0 0 10px;font-size:0.9em;">El responsable <strong>'+escapeHtml(it.nombreResponsable||'(sin responsable asignado)')+'</strong> realiza la devolución del siguiente equipo:</p>' +
    '<div class="detail-grid">' +
    campoDet('Código', it.codigo) + campoDet('Nombre', it.nombre) +
    campoDet('Categoría', it.categoria) + campoDet('Serial', it.serial) +
    campoDet('Responsable', it.nombreResponsable) +
    '</div></div>' +
    '<div class="form-group"><label>Condiciones del Equipo (Detalles)</label>' +
    '<textarea class="form-input" id="devDetalles" rows="4" placeholder="Condiciones registradas del equipo...">'+escapeHtml(it.detalles||'')+'</textarea></div>' +
    '<div class="form-group"><label>Observaciones</label>' +
    '<textarea class="form-input" id="devObs" rows="4" placeholder="Observaciones de la devolución...">'+escapeHtml(it.observaciones||'')+'</textarea></div>' +
    '<div style="margin-top:15px;display:flex;gap:10px;">' +
    '<button class="btn btn-primary" onclick="submitDevolucionEquipo()">↩️ Registrar Devolución y Descargar Comprobante</button>' +
    '<button class="btn btn-outline" onclick="closeModal()">Cancelar</button>' +
    '</div>';
  
  showModal('↩️ Devolución de Equipo', formHtml);
}

function submitDevolucionEquipo() {
  var datos = {
    id: document.getElementById('devId').value,
    detalles: document.getElementById('devDetalles').value.trim(),
    observaciones: document.getElementById('devObs').value.trim()
  };
  showLoading('Registrando devolución...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading();
    showToast(r.message, r.success?'success':'error');
    if (r.success) {
      closeModal();
      // Descargar el comprobante PDF
      if (r.pdfBase64) {
        var link = document.createElement('a');
        link.href = 'data:application/pdf;base64,' + r.pdfBase64;
        link.download = 'Comprobante_Devolucion.pdf';
        link.click();
      }
      cargarListaEquiposMat();
    }
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message,'error'); })
    .registrarDevolucionEquipo(datos, currentUser.usuario);
}

// ===== REASIGNACIÓN DE EQUIPOS =====
function reasignarEquipoMat(id) {
  var it = (window._equiposMat||[]).find(function(x){ return x.id === id; });
  if (!it) return showToast('Registro no encontrado','error');
  
  showLoading('Cargando responsables...');
  google.script.run.withSuccessHandler(function(responsables) {
    hideLoading();
    responsables = responsables || [];
    var respOpts = '<option value="">Seleccionar nuevo responsable...</option>';
    responsables.forEach(function(r) {
      if (String(r.id) === String(it.idResponsable)) return; // excluir el actual
      var nombreComp = (r.nombre + ' ' + r.apellido).trim();
      respOpts += '<option value="'+r.id+'">'+escapeHtml(nombreComp)+' ('+escapeHtml(r.correo)+')</option>';
    });
    
    var formHtml = '<input type="hidden" id="reaId" value="'+escapeHtml(it.id||'')+'">' +
      '<div style="background:#e3f2fd;border-radius:8px;padding:14px 16px;margin-bottom:16px;border:1px solid #bbdefb;">' +
      '<div class="detail-grid">' +
      campoDet('Código', it.codigo) + campoDet('Nombre', it.nombre) +
      campoDet('Categoría', it.categoria) + campoDet('Serial', it.serial) +
      campoDet('Responsable Actual', it.nombreResponsable || '(sin responsable)') +
      '</div></div>' +
      '<div class="form-group"><label>Nuevo Responsable <span class="required">*</span></label>' +
      '<select class="form-input" id="reaResponsable">'+respOpts+'</select></div>' +
      '<div class="form-group"><label>Condiciones del Equipo (Detalles)</label>' +
      '<textarea class="form-input" id="reaDetalles" rows="4" placeholder="Condiciones registradas del equipo...">'+escapeHtml(it.detalles||'')+'</textarea></div>' +
      '<div class="form-group"><label>Observaciones</label>' +
      '<textarea class="form-input" id="reaObs" rows="4" placeholder="Observaciones de la reasignación...">'+escapeHtml(it.observaciones||'')+'</textarea></div>' +
      '<div style="background:#fff8e1;border-radius:8px;padding:12px 14px;margin-bottom:6px;border:1px solid #ffe082;">' +
      '<p style="font-size:0.82em;color:#8d6e00;margin:0 0 10px;">📄 Datos para el <strong>Acta de Entrega</strong> (se genera junto al comprobante):</p>' +
      '<div class="form-grid">' +
      '<div class="form-group"><label>Lugar de entrega <span class="required">*</span></label>' +
      '<input type="text" class="form-input" id="reaLugar" placeholder="Ej: Lima, oficina principal"></div>' +
      '<div class="form-group"><label>Fecha de entrega <span class="required">*</span></label>' +
      '<input type="text" class="form-input" id="reaFechaEntrega" value="'+escapeHtml(new Date().toLocaleDateString('es-PE',{day:'2-digit',month:'2-digit',year:'numeric'}))+'" placeholder="Ej: 15/07/2026"></div>' +
      '</div></div>' +
      '<div style="margin-top:15px;display:flex;gap:10px;">' +
      '<button class="btn btn-primary" onclick="submitReasignacionEquipo()">🔄 Registrar Reasignación</button>' +
      '<button class="btn btn-outline" onclick="closeModal()">Cancelar</button>' +
      '</div>';
    
    showModal('🔄 Reasignación de Equipo', formHtml);
  }).withFailureHandler(function(e) {
    hideLoading(); showToast('Error al cargar responsables: '+e.message,'error');
  }).obtenerCorreosCorporativosActivos();
}

function submitReasignacionEquipo() {
  var idNuevo = document.getElementById('reaResponsable').value;
  if (!idNuevo) return showToast('Seleccione el nuevo responsable','warning');

  var lugarEntrega = document.getElementById('reaLugar').value.trim();
  var fechaEntrega = document.getElementById('reaFechaEntrega').value.trim();
  if (!lugarEntrega || !fechaEntrega) return showToast('Ingrese el lugar y la fecha de entrega para el acta','warning');

  var datos = {
    id: document.getElementById('reaId').value,
    idResponsableNuevo: idNuevo,
    detalles: document.getElementById('reaDetalles').value.trim(),
    observaciones: document.getElementById('reaObs').value.trim(),
    lugarEntrega: lugarEntrega,
    fechaEntrega: fechaEntrega
  };
  showLoading('Registrando reasignación...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading();
    showToast(r.message, r.success?'success':'error');
    if (r.success) {
      closeModal();
      // Descargar comprobante de devolución del anterior (si existe)
      if (r.pdfDevolucion) {
        var l1 = document.createElement('a');
        l1.href = 'data:application/pdf;base64,' + r.pdfDevolucion;
        l1.download = 'Comprobante_Devolucion.pdf';
        l1.click();
      }
      // Descargar comprobante de asignación al nuevo responsable (siempre)
      if (r.pdfAsignacion) {
        setTimeout(function() {
          var l2 = document.createElement('a');
          l2.href = 'data:application/pdf;base64,' + r.pdfAsignacion;
          l2.download = 'Comprobante_Asignacion.pdf';
          l2.click();
        }, 400);
      }
      // Descargar Acta de Entrega (generada junto al comprobante)
      if (r.pdfActa) {
        setTimeout(function() {
          var l3 = document.createElement('a');
          l3.href = 'data:application/pdf;base64,' + r.pdfActa;
          l3.download = 'Acta_Entrega.pdf';
          l3.click();
        }, 800);
      }
      cargarListaEquiposMat();
    }
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message,'error'); })
    .registrarReasignacionEquipo(datos, currentUser.usuario);
}

// Reimprime el comprobante de asignación de un equipo
function reimprimirAsignacionEquipo(id) {
  showLoading('Generando comprobante...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading();
    if (!r || !r.success) return showToast((r && r.message) || 'No se pudo generar el comprobante','error');
    var link = document.createElement('a');
    link.href = 'data:application/pdf;base64,' + r.pdfBase64;
    link.download = 'Comprobante_Asignacion.pdf';
    link.click();
    showToast('Comprobante descargado','success');
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message,'error'); })
    .reimprimirComprobanteAsignacion(id);
}

// Genera el Acta de Entrega solicitando Lugar y Fecha de entrega manualmente
function generarActaEntrega(id) {
  var it = (window._equiposMat||[]).find(function(x){ return x.id === id; });
  if (!it) return showToast('Registro no encontrado','error');
  if (!it.idResponsable) return showToast('El equipo no tiene un colaborador asignado.','warning');

  var hoy = new Date().toLocaleDateString('es-PE', {day:'2-digit', month:'2-digit', year:'numeric'});
  var formHtml = '<input type="hidden" id="actaEquipoId" value="'+escapeHtml(it.id||'')+'">' +
    '<div style="background:#e8f5e9;border-radius:8px;padding:12px 14px;margin-bottom:16px;border:1px solid #c8e6c9;font-size:0.88em;">' +
    '<strong>'+escapeHtml(it.nombre||'')+'</strong>'+(it.codigo?' · Cód: '+escapeHtml(it.codigo):'')+
    '<br>Colaborador: '+escapeHtml(it.nombreResponsable||'(sin asignar)')+
    lineaDocumento(it.tipoDocumentoResponsable, it.documentoResponsable)+'</div>' +
    '<p style="font-size:0.84em;color:var(--text-light);margin-bottom:12px;">Ingrese el <strong>Lugar</strong> y la <strong>Fecha de entrega</strong> que se imprimirán en el acta.</p>' +
    '<div class="form-group"><label>Lugar de entrega <span class="required">*</span></label>' +
    '<input type="text" class="form-input" id="actaLugar" placeholder="Ej: Lima, oficina principal"></div>' +
    '<div class="form-group"><label>Fecha de entrega <span class="required">*</span></label>' +
    '<input type="text" class="form-input" id="actaFecha" value="'+escapeHtml(hoy)+'" placeholder="Ej: 15/07/2026"></div>' +
    '<div style="margin-top:15px;display:flex;gap:10px;">' +
    '<button class="btn btn-primary" onclick="submitActaEntrega()">📄 Generar Acta</button>' +
    '<button class="btn btn-outline" onclick="closeModal()">Cancelar</button></div>';

  showModal('📄 Acta de Entrega', formHtml);
}

function submitActaEntrega() {
  var id = document.getElementById('actaEquipoId').value;
  var lugar = document.getElementById('actaLugar').value.trim();
  var fecha = document.getElementById('actaFecha').value.trim();
  if (!lugar || !fecha) return showToast('Ingrese el lugar y la fecha de entrega','warning');

  showLoading('Generando acta...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading();
    if (!r || !r.success) return showToast((r && r.message) || 'No se pudo generar el acta','error');
    closeModal();
    var link = document.createElement('a');
    link.href = 'data:application/pdf;base64,' + r.pdfBase64;
    link.download = 'Acta_Entrega.pdf';
    link.click();
    showToast('Acta de entrega descargada','success');
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message,'error'); })
    .generarActaEntregaEquipo(id, {lugar: lugar, fecha: fecha}, currentUser.usuario);
}

async function delEquipoMat(id) {
  if (!(await confirmSystem('¿Eliminar este equipo/material? Esta acción no se puede deshacer.'))) return;
  showLoading('Eliminando...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading(); showToast(r.message, r.success?'success':'error');
    if (r.success) cargarListaEquiposMat();
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message,'error'); })
    .eliminarEquipoMaterial(id, currentUser.rol);
}

// ===== INVENTARIO: CONSULTA =====
function renderConsultaEquipoMat(container) {
  container.innerHTML = '<div class="card"><div class="card-header"><h3>🔍 Consulta de Equipos y Materiales</h3>' +
    '<button class="btn btn-sm btn-outline" onclick="descargarPDFEquiposMatConsulta()" data-tooltip="Descargar PDF">📄 PDF</button></div>' +
    '<div class="card-body">' +
    '<div class="filter-bar" style="flex-wrap:wrap;gap:8px;">' +
    '<input type="text" class="form-input" id="emqTexto" placeholder="Buscar por código, nombre, serial, IMEI, responsable..." style="min-width:260px;flex:1;" oninput="ejecutarConsultaEquipoMat()">' +
    '<select class="form-input" id="emqCategoria" onchange="ejecutarConsultaEquipoMat()" style="min-width:150px;"><option value="">Todas las categorías</option></select>' +
    '<select class="form-input" id="emqEstado" onchange="ejecutarConsultaEquipoMat()" style="min-width:130px;"><option value="">Todos</option><option value="Activo">Activo</option><option value="Inactivo">Inactivo</option></select>' +
    '</div><div id="emqResultados"><div class="empty-state"><div class="loader loader-dark"></div></div></div></div></div>';
  
  // Cargar categorías para el filtro
  google.script.run.withSuccessHandler(function(cats) {
    var sel = document.getElementById('emqCategoria');
    if (sel && cats) cats.forEach(function(c){ sel.innerHTML += '<option value="'+escapeHtml(c)+'">'+escapeHtml(c)+'</option>'; });
  }).obtenerCategoriasEquipos();
  
  ejecutarConsultaEquipoMat();
}

function descargarPDFEquiposMatConsulta() {
  var filtros = {
    texto: document.getElementById('emqTexto') ? document.getElementById('emqTexto').value : '',
    categoria: document.getElementById('emqCategoria') ? document.getElementById('emqCategoria').value : '',
    estado: document.getElementById('emqEstado') ? document.getElementById('emqEstado').value : ''
  };
  descargarPDFEquiposMat(filtros);
}

function ejecutarConsultaEquipoMat() {
  var filtros = {
    texto: document.getElementById('emqTexto').value,
    categoria: document.getElementById('emqCategoria').value,
    estado: document.getElementById('emqEstado').value
  };
  google.script.run.withSuccessHandler(function(r) {
    var cont = document.getElementById('emqResultados');
    if (!cont) return;
    var items = (r && r.resultados) || [];
    window._equiposMat = items;
    if (items.length === 0) {
      cont.innerHTML = '<div class="empty-state"><div class="empty-icon">🔍</div><p>No se encontraron resultados.</p></div>';
      return;
    }
    var html = '<p style="font-size:0.82em;color:var(--text-light);margin-bottom:10px;">'+items.length+' resultado(s)</p>' +
      '<div class="table-container"><table class="data-table"><thead><tr>' +
      '<th>Código</th><th>Nombre</th><th>Categoría</th><th>Marca</th><th>Modelo</th><th>Cant.</th><th>Serial</th><th>IMEI 1</th><th>Responsable</th><th>Estado</th><th></th>' +
      '</tr></thead><tbody>';
    items.forEach(function(it) {
      html += '<tr>' +
        '<td>'+escapeHtml(it.codigo||'-')+'</td>' +
        '<td><strong>'+escapeHtml(it.nombre||'')+'</strong></td>' +
        '<td>'+escapeHtml(it.categoria||'-')+'</td>' +
        '<td>'+escapeHtml(it.marca||'-')+'</td>' +
        '<td>'+escapeHtml(it.modelo||'-')+'</td>' +
        '<td>'+escapeHtml(it.cantidad||'-')+'</td>' +
        '<td>'+escapeHtml(it.serial||'-')+'</td>' +
        '<td>'+escapeHtml(it.imei1||'-')+'</td>' +
        '<td>'+escapeHtml(it.nombreResponsable||'-')+'</td>' +
        '<td><span class="badge '+(it.estado==='Activo'?'badge-success':'badge-danger')+'">'+escapeHtml(it.estado||'')+'</span></td>' +
        '<td><button class="btn btn-sm" onclick="verEquipoMat(\''+it.id+'\')" data-tooltip="Ver">👁️</button></td>' +
        '</tr>';
    });
    html += '</tbody></table></div>';
    cont.innerHTML = html;
  }).withFailureHandler(function(e) {
    document.getElementById('emqResultados').innerHTML = '<div class="empty-state"><div class="empty-icon">⚠️</div><p>Error: '+e.message+'</p></div>';
  }).consultarEquiposMateriales(filtros);
}

function submitEquipo() {
  const tipo = document.getElementById('eqTipo').value;
  const caract = document.getElementById('eqCaract').value.trim();
  const motivo = document.getElementById('eqMotivo').value.trim();
  if (!tipo || !caract || !motivo) return showToast('Complete los campos obligatorios','warning');
  showLoading('Registrando solicitud...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading(); showToast(r.message, r.success?'success':'error');
    if (r.success) { updateBadges(); renderEquipos(document.getElementById('pageContent')); }
  }).withFailureHandler(function(e) {
    hideLoading(); showToast('Error: '+e.message,'error');
  }).registrarSolicitudEquipo({
    tipoEquipo: tipo, caracteristicas: caract, motivo: motivo,
    observacion: document.getElementById('eqObs').value.trim()
  }, currentUser.usuario);
}

// ===== SOPORTE =====
// Estado local de imágenes adjuntas por sub-sección (máximo 5 c/u)
window._sopImgs = { equipos: [], plataforma: [] };
window._sopTiposEquipos = [];
window._sopPlataformas = [];

function renderSoporte(page) {
  window._sopImgs = { equipos: [], plataforma: [] };
  page.innerHTML = '<div class="tabs" id="sopTabs">' +
      '<div class="tab active" id="sopTab-equipos" onclick="sopShowTab(\'equipos\')">🖥️ Soporte de Equipos</div>' +
      '<div class="tab" id="sopTab-plataforma" onclick="sopShowTab(\'plataforma\')">🌐 Soporte en Plataformas</div>' +
    '</div>' +
    '<div id="sopTabContent"><div class="empty-state"><div class="loader loader-dark"></div><p>Cargando...</p></div></div>';

  // Cargar tipos de equipos y plataformas de soporte en paralelo
  var tiposP = new Promise(function(res){ google.script.run.withSuccessHandler(res).withFailureHandler(function(){res([]);}).obtenerTiposEquipos(); });
  var platP = new Promise(function(res){ google.script.run.withSuccessHandler(res).withFailureHandler(function(){res([]);}).obtenerPlataformasSoporte(); });
  Promise.all([tiposP, platP]).then(function(r){
    window._sopTiposEquipos = r[0] || [];
    window._sopPlataformas = r[1] || [];
    sopShowTab('equipos');
  });
}

function sopShowTab(tab) {
  var contentEl = document.getElementById('sopTabContent');
  if (!contentEl) return;
  var tEq = document.getElementById('sopTab-equipos');
  var tPl = document.getElementById('sopTab-plataforma');
  if (tEq) tEq.classList.toggle('active', tab === 'equipos');
  if (tPl) tPl.classList.toggle('active', tab === 'plataforma');
  if (tab === 'plataforma') {
    contentEl.innerHTML = buildSoportePlataformasForm();
  } else {
    contentEl.innerHTML = buildSoporteEquiposForm();
  }
  sopRenderThumbs(tab);
}

function buildSoporteEquiposForm() {
  var tipoOpts = '<option value="">Seleccionar tipo...</option>';
  (window._sopTiposEquipos || []).forEach(function(t){ tipoOpts += '<option value="'+escapeHtml(t.nombre)+'">'+escapeHtml(t.nombre)+'</option>'; });
  return '<div class="card"><div class="card-header"><h3>🖥️ Solicitud de Soporte Técnico de Equipos</h3></div><div class="card-body">' +
    '<div class="form-grid">' +
    '<div class="form-group"><label>Tipo de Equipo <span class="required">*</span></label><select class="form-input" id="sopTipo">' + tipoOpts + '</select></div>' +
    '<div class="form-group"><label>Código del Equipo <span class="required">*</span></label><input type="text" class="form-input" id="sopCodigo" placeholder="Código"></div>' +
    '<div class="form-group"><label>Ubicación del Equipo <span class="required">*</span></label><input type="text" class="form-input" id="sopUbicacion" placeholder="Ubicación"></div>' +
    '<div class="form-group"><label>Responsable de uso <span class="required">*</span></label><input type="text" class="form-input" id="sopResponsable" placeholder="Responsable"></div>' +
    '<div class="form-group"><label>Tipo de Acceso Remoto</label><input type="text" class="form-input" id="sopAccesoTipo" placeholder="TeamViewer, AnyDesk, etc."></div>' +
    '<div class="form-group"><label>Número de Acceso Remoto</label><input type="text" class="form-input" id="sopAccesoNum" placeholder="ID/Número"></div>' +
    '<div class="form-group full-width"><label>Descripción de la Falla <span class="required">*</span></label><textarea class="form-input" id="sopDescripcion" rows="3" placeholder="Describa la falla..."></textarea></div>' +
    '<div class="form-group"><label>Fecha en que presentó la falla <span class="required">*</span></label><input type="date" class="form-input" id="sopFechaFalla"></div>' +
    '<div class="form-group full-width"><label>Observaciones</label><textarea class="form-input" id="sopObs" rows="2" placeholder="Observaciones"></textarea></div>' +
    '</div>' +
    sopBuildUploader('equipos') +
    '<button class="btn btn-primary" onclick="submitSoporte()" style="margin-top:6px;">📤 Enviar Solicitud</button></div></div>';
}

function buildSoportePlataformasForm() {
  var plats = window._sopPlataformas || [];
  if (!plats.length) {
    return '<div class="card"><div class="card-header"><h3>🌐 Solicitud de Soporte Técnico en Plataformas</h3></div><div class="card-body">' +
      '<div class="empty-state" style="padding:24px;"><p style="font-size:0.9em;color:var(--text-light);">No hay plataformas disponibles para soporte.</p>' +
      '<p style="font-size:0.82em;color:var(--text-light);margin-top:6px;">Un administrador puede agregarlas en <strong>Configuraciones → Plataformas de Soporte Técnico</strong>.</p></div></div></div>';
  }
  var platOpts = '<option value="">Seleccionar plataforma...</option>';
  plats.forEach(function(p){ platOpts += '<option value="'+escapeHtml(p.nombre)+'">'+escapeHtml(p.nombre)+'</option>'; });
  return '<div class="card"><div class="card-header"><h3>🌐 Solicitud de Soporte Técnico en Plataformas</h3></div><div class="card-body">' +
    '<div class="form-grid">' +
    '<div class="form-group"><label>Plataforma <span class="required">*</span></label><select class="form-input" id="sopPlatNombre">' + platOpts + '</select></div>' +
    '<div class="form-group"><label>Usuario / Cuenta en la Plataforma</label><input type="text" class="form-input" id="sopPlatUsuario" placeholder="Usuario, correo o cuenta (opcional)"></div>' +
    '<div class="form-group full-width"><label>Descripción del Problema <span class="required">*</span></label><textarea class="form-input" id="sopPlatDescripcion" rows="3" placeholder="Describa el problema en la plataforma..."></textarea></div>' +
    '<div class="form-group"><label>Fecha en que presentó el problema <span class="required">*</span></label><input type="date" class="form-input" id="sopPlatFecha"></div>' +
    '<div class="form-group full-width"><label>Observaciones</label><textarea class="form-input" id="sopPlatObs" rows="2" placeholder="Observaciones"></textarea></div>' +
    '</div>' +
    sopBuildUploader('plataforma') +
    '<button class="btn btn-primary" onclick="submitSoportePlataforma()" style="margin-top:6px;">📤 Enviar Solicitud</button></div></div>';
}

// ---------- Adjuntar imágenes (máximo 5) ----------
function sopBuildUploader(prefix) {
  return '<div class="form-group full-width" style="margin-top:4px;">' +
    '<label>Imágenes (máximo 5)</label>' +
    '<div class="file-upload" onclick="document.getElementById(\'sopFile-'+prefix+'\').click()">' +
      '<input type="file" id="sopFile-'+prefix+'" accept="image/*" multiple onchange="sopHandleFiles(this,\''+prefix+'\')">' +
      '<p>📷 Click para adjuntar imágenes</p>' +
      '<p style="font-size:0.75em;color:var(--text-light);margin-top:4px;">Formatos: JPG, PNG · hasta 5 imágenes</p>' +
    '</div>' +
    '<div class="sop-img-grid" id="sopImgGrid-'+prefix+'"></div>' +
    '</div>';
}

function sopHandleFiles(input, prefix) {
  var files = Array.prototype.slice.call(input.files || []);
  input.value = '';
  if (!files.length) return;
  var arr = window._sopImgs[prefix];
  var disponibles = 5 - arr.length;
  if (disponibles <= 0) { showToast('Solo se permiten hasta 5 imágenes', 'warning'); return; }
  var aProcesar = files.slice(0, disponibles);
  if (files.length > disponibles) showToast('Se agregaron '+disponibles+' imagen(es). Máximo 5.', 'warning');
  var pendientes = aProcesar.length;
  aProcesar.forEach(function(file){
    if (!/^image\//.test(file.type)) { pendientes--; return; }
    sopCompressImage(file, function(dataUrl){
      if (dataUrl && window._sopImgs[prefix].length < 5) window._sopImgs[prefix].push(dataUrl);
      pendientes--;
      if (pendientes <= 0) sopRenderThumbs(prefix);
    });
  });
}

// Redimensiona la imagen para reducir el tamaño del envío
function sopCompressImage(file, cb) {
  var reader = new FileReader();
  reader.onload = function(e) {
    var img = new Image();
    img.onload = function() {
      var maxDim = 1400;
      var w = img.width, h = img.height;
      if (w > maxDim || h > maxDim) {
        if (w >= h) { h = Math.round(h * maxDim / w); w = maxDim; }
        else { w = Math.round(w * maxDim / h); h = maxDim; }
      }
      try {
        var canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        var ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        cb(canvas.toDataURL('image/jpeg', 0.82));
      } catch(err) {
        cb(e.target.result); // fallback: imagen original
      }
    };
    img.onerror = function(){ cb(e.target.result); };
    img.src = e.target.result;
  };
  reader.onerror = function(){ cb(null); };
  reader.readAsDataURL(file);
}

function sopRenderThumbs(prefix) {
  var grid = document.getElementById('sopImgGrid-'+prefix);
  if (!grid) return;
  var arr = window._sopImgs[prefix] || [];
  if (!arr.length) { grid.innerHTML = ''; return; }
  var html = '';
  arr.forEach(function(src, i){
    html += '<div class="sop-img-thumb"><img src="'+src+'" alt="img">' +
      '<button type="button" class="sop-img-del" onclick="sopRemoveImg(\''+prefix+'\','+i+')" title="Quitar">✕</button></div>';
  });
  grid.innerHTML = html;
}

function sopRemoveImg(prefix, idx) {
  var arr = window._sopImgs[prefix] || [];
  arr.splice(idx, 1);
  sopRenderThumbs(prefix);
}

function submitSoporte() {
  const tipo = document.getElementById('sopTipo').value;
  const codigo = document.getElementById('sopCodigo').value.trim();
  const ubicacion = document.getElementById('sopUbicacion').value.trim();
  const responsable = document.getElementById('sopResponsable').value.trim();
  const descripcion = document.getElementById('sopDescripcion').value.trim();
  const fechaFalla = document.getElementById('sopFechaFalla').value;
  if (!tipo||!codigo||!ubicacion||!responsable||!descripcion||!fechaFalla) return showToast('Complete los campos obligatorios','warning');
  
  showLoading('Registrando solicitud...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading(); showToast(r.message, r.success?'success':'error');
    if (r.success) { updateBadges(); renderSoporte(document.getElementById('pageContent')); }
  }).withFailureHandler(function(e) {
    hideLoading(); showToast('Error: '+e.message,'error');
  }).registrarSolicitudSoporte({
    tipoSoporte: 'Equipos',
    tipoEquipo: tipo, codigoEquipo: codigo, ubicacion: ubicacion,
    responsable: responsable,
    tipoAccesoRemoto: document.getElementById('sopAccesoTipo').value.trim(),
    numeroAccesoRemoto: document.getElementById('sopAccesoNum').value.trim(),
    descripcionFalla: descripcion, fechaFalla: fechaFalla,
    observaciones: document.getElementById('sopObs').value.trim(),
    imagenes: (window._sopImgs.equipos || []).slice(0, 5)
  }, currentUser.usuario);
}

function submitSoportePlataforma() {
  const plataforma = document.getElementById('sopPlatNombre').value;
  const descripcion = document.getElementById('sopPlatDescripcion').value.trim();
  const fecha = document.getElementById('sopPlatFecha').value;
  if (!plataforma || !descripcion || !fecha) return showToast('Complete los campos obligatorios','warning');

  var usuarioPlat = document.getElementById('sopPlatUsuario').value.trim();
  var obs = document.getElementById('sopPlatObs').value.trim();
  // Se antepone el usuario de la plataforma (si lo hay) a las observaciones
  var obsFinal = obs;
  if (usuarioPlat) obsFinal = ('Usuario/Cuenta: ' + usuarioPlat) + (obs ? ' | ' + obs : '');

  showLoading('Registrando solicitud...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading(); showToast(r.message, r.success?'success':'error');
    if (r.success) { updateBadges(); renderSoporte(document.getElementById('pageContent')); }
  }).withFailureHandler(function(e) {
    hideLoading(); showToast('Error: '+e.message,'error');
  }).registrarSolicitudSoporte({
    tipoSoporte: 'Plataforma',
    plataforma: plataforma,
    descripcionFalla: descripcion, fechaFalla: fecha,
    observaciones: obsFinal,
    imagenes: (window._sopImgs.plataforma || []).slice(0, 5)
  }, currentUser.usuario);
}

// Genera el bloque HTML de miniaturas de imágenes adjuntas (para vistas de detalle)
function sopImagenesHtml(imagenes) {
  if (!imagenes || !imagenes.length) return '';
  var html = '<div class="detail-label" style="grid-column:1;">Imágenes Adjuntas</div>' +
    '<div class="detail-value" style="grid-column:2;"><div class="sop-img-grid">';
  imagenes.forEach(function(im){
    var thumb = im.thumb || im;
    var view = im.view || im.thumb || im;
    html += '<a class="sop-img-thumb" href="'+view+'" target="_blank" rel="noopener"><img src="'+thumb+'" alt="img" loading="lazy"></a>';
  });
  html += '</div></div>';
  return html;
}


// ===== SOLICITUD DE VACACIONES =====
function renderVacaciones(page) {
  showLoading('Cargando colaboradores...');
  google.script.run.withSuccessHandler(function(colaboradores) {
    hideLoading();
    colaboradores = colaboradores || [];
    
    var html = '<div class="card"><div class="card-header"><h3>🏖️ Solicitud de Vacaciones</h3></div><div class="card-body">' +
      '<div class="form-grid">' +
      
      // Buscador de colaborador
      '<div class="form-group full-width">' +
      '<label>Colaborador <span class="required">*</span></label>' +
      '<input type="text" class="form-input" id="vacBuscar" placeholder="Escriba el nombre para buscar..." oninput="filtrarColaboradores()" autocomplete="off">' +
      '<div id="vacSugerencias" style="display:none;max-height:200px;overflow-y:auto;border:1px solid #ddd;border-radius:6px;margin-top:4px;background:#fff;"></div>' +
      '<input type="hidden" id="vacCorpId">' +
      '</div>' +
      
      // Info del colaborador seleccionado
      '<div class="full-width" id="vacInfoColab" style="display:none;">' +
      '<div style="background:#e8f5e9;border-radius:8px;padding:14px;border:1px solid #c8e6c9;">' +
      '<div class="detail-grid" id="vacDetalleColab"></div>' +
      '</div></div>' +
      
      // Tipo de vacaciones
      '<div class="form-group"><label>Tipo de Vacaciones <span class="required">*</span></label>' +
      '<select class="form-input" id="vacTipo" onchange="onTipoVacChange()">' +
      '<option value="">Seleccionar...</option>' +
      '<option value="Total">Total (todos los días pendientes)</option>' +
      '<option value="Parcial">Parcial</option>' +
      '</select></div>' +
      
      // Año vacacional (dinámico)
      '<div class="form-group"><label>Periodo Vacacional <span class="required">*</span></label>' +
      '<select class="form-input" id="vacAnio" onchange="onAnioVacacionalChange()" disabled>' +
      '<option value="">Seleccione un colaborador primero</option>' +
      '</select></div>' +
      
      // Info del periodo seleccionado
      '<div class="form-group" id="vacInfoPeriodo" style="display:none;">' +
      '<div id="vacDetallePeriodo" style="background:#e3f2fd;border-radius:6px;padding:10px 14px;border:1px solid #bbdefb;font-size:0.85em;"></div>' +
      '</div>' +
      
      // Días
      '<div class="form-group"><label>Días Solicitados <span class="required">*</span></label>' +
      '<input type="number" class="form-input" id="vacDias" min="1" max="30" placeholder="Seleccione un periodo" disabled onchange="calcularFechaFin()"></div>' +
      
      // Fecha de inicio
      '<div class="form-group"><label>Fecha de Inicio <span class="required">*</span></label>' +
      '<input type="date" class="form-input" id="vacFechaInicio" onchange="calcularFechaFin()"></div>' +
      
      // Fecha de fin (calculada)
      '<div class="form-group"><label>Fecha de Fin</label>' +
      '<input type="date" class="form-input" id="vacFechaFin" readonly style="background:#f5f5f5;"></div>' +
      
      // Observación
      '<div class="form-group full-width"><label>Observación</label>' +
      '<textarea class="form-input" id="vacObs" rows="2" placeholder="Observaciones adicionales..."></textarea></div>' +
      
      '</div><button class="btn btn-primary" onclick="submitSolicitudVacaciones()">📤 Enviar Solicitud de Vacaciones</button></div></div>';
    
    page.innerHTML = html;
    
    // Guardar colaboradores en variable global para búsqueda
    window._vacColaboradores = colaboradores;
    
  }).withFailureHandler(function(e) {
    hideLoading();
    page.innerHTML = '<div class="empty-state"><div class="empty-icon">⚠️</div><p>Error al cargar colaboradores: ' + e.message + '</p></div>';
  }).obtenerColaboradoresVacaciones();
}

function filtrarColaboradores() {
  var input = document.getElementById('vacBuscar');
  var sugBox = document.getElementById('vacSugerencias');
  var query = (input.value || '').trim().toLowerCase();
  var colaboradores = window._vacColaboradores || [];
  
  if (query.length < 2) {
    sugBox.style.display = 'none';
    return;
  }
  
  var matches = colaboradores.filter(function(c) {
    return c.nombreCompleto.toLowerCase().indexOf(query) !== -1 ||
           c.correo.toLowerCase().indexOf(query) !== -1 ||
           c.documento.toLowerCase().indexOf(query) !== -1;
  });
  
  if (matches.length === 0) {
    sugBox.innerHTML = '<div style="padding:10px;color:#999;font-size:0.85em;">No se encontraron resultados</div>';
    sugBox.style.display = 'block';
    return;
  }
  
  var html = '';
  matches.forEach(function(c) {
    var totalPend = 0;
    (c.periodos || []).forEach(function(p) { totalPend += p.diasPendientes; });
    html += '<div style="padding:10px 14px;cursor:pointer;border-bottom:1px solid #f0f0f0;transition:background 0.15s;" ' +
      'onmouseover="this.style.background=\'#f5f5f5\'" onmouseout="this.style.background=\'#fff\'" ' +
      'onclick="seleccionarColaborador(\'' + c.id + '\')">' +
      '<div style="font-weight:500;">' + escapeHtml(c.nombreCompleto) + '</div>' +
      '<div style="font-size:0.8em;color:#666;">' + escapeHtml(c.correo) + ' · ' + escapeHtml(c.puesto) + ' · Días disp: <strong>' + totalPend + '</strong> · Periodos: ' + (c.periodos||[]).length + '</div>' +
      '</div>';
  });
  
  sugBox.innerHTML = html;
  sugBox.style.display = 'block';
}

function seleccionarColaborador(ccId) {
  var colaboradores = window._vacColaboradores || [];
  var c = colaboradores.find(function(x) { return x.id === ccId; });
  if (!c) return;
  
  document.getElementById('vacBuscar').value = c.nombreCompleto;
  document.getElementById('vacCorpId').value = c.id;
  document.getElementById('vacSugerencias').style.display = 'none';
  
  // Mostrar info del colaborador
  var infoDiv = document.getElementById('vacInfoColab');
  var detDiv = document.getElementById('vacDetalleColab');
  var periodos = c.periodos || [];
  
  // Resumen general de días
  var totalPendiente = 0;
  var totalUsados = 0;
  periodos.forEach(function(p) { totalPendiente += p.diasPendientes; totalUsados += p.diasUsados; });
  
  detDiv.innerHTML = '<div class="detail-label">Nombre</div><div class="detail-value">' + escapeHtml(c.nombreCompleto) + '</div>' +
    '<div class="detail-label">Correo Corporativo</div><div class="detail-value">' + escapeHtml(c.correo) + '</div>' +
    '<div class="detail-label">Puesto</div><div class="detail-value">' + escapeHtml(c.puesto) + '</div>' +
    '<div class="detail-label">Documento</div><div class="detail-value">' + escapeHtml(c.documento) + '</div>' +
    '<div class="detail-label">Fecha de Ingreso</div><div class="detail-value">' + escapeHtml(c.fechaRegistro || '') + '</div>' +
    '<div class="detail-label">Periodos Disponibles</div><div class="detail-value">' + periodos.length + '</div>' +
    '<div class="detail-label">Total Días Pendientes</div><div class="detail-value"><strong style="color:#2e7d32;">' + totalPendiente + '</strong></div>' +
    '<div class="detail-label">Total Días Usados</div><div class="detail-value">' + totalUsados + '</div>';
  infoDiv.style.display = 'block';
  
  // Poblar selector de periodo vacacional
  var selectAnio = document.getElementById('vacAnio');
  var optsHtml = '<option value="">Seleccione un periodo...</option>';
  periodos.forEach(function(p) {
    if (p.diasPendientes <= 0) return; // No mostrar periodos sin días disponibles
    var labelExtra = p.enCurso ? ' ⏳ Adelanto' : ' ✓ Cumplido';
    optsHtml += '<option value="' + p.clave + '" data-dias-pendientes="' + p.diasPendientes + '" data-dias-usados="' + p.diasUsados + '" data-dias-total="' + p.diasTotal + '" data-fecha-inicio="' + p.fechaInicio + '" data-fecha-fin="' + p.fechaFin + '" data-en-curso="' + (p.enCurso ? '1' : '0') + '">' +
      p.clave + labelExtra + ' — ' + p.diasPendientes + ' días disp.' +
      '</option>';
  });
  selectAnio.innerHTML = optsHtml;
  selectAnio.disabled = false;
  
  // Resetear campos dependientes
  document.getElementById('vacTipo').value = '';
  document.getElementById('vacDias').value = '';
  document.getElementById('vacDias').disabled = true;
  document.getElementById('vacDias').max = 30;
  document.getElementById('vacInfoPeriodo').style.display = 'none';
  document.getElementById('vacFechaInicio').value = '';
  document.getElementById('vacFechaFin').value = '';
  
  // Almacenar datos para el envío
  window._vacSeleccionado = c;
  window._vacPeriodoSeleccionado = null;
}

function onAnioVacacionalChange() {
  var select = document.getElementById('vacAnio');
  var opt = select.options[select.selectedIndex];
  var diasInput = document.getElementById('vacDias');
  var infoP = document.getElementById('vacInfoPeriodo');
  var detP = document.getElementById('vacDetallePeriodo');
  
  if (!opt || !opt.value) {
    infoP.style.display = 'none';
    diasInput.disabled = true;
    diasInput.value = '';
    diasInput.max = 30;
    window._vacPeriodoSeleccionado = null;
    return;
  }
  
  var diasPendientes = parseInt(opt.getAttribute('data-dias-pendientes')) || 0;
  var diasUsados = parseInt(opt.getAttribute('data-dias-usados')) || 0;
  var diasTotal = parseInt(opt.getAttribute('data-dias-total')) || 30;
  var fechaInicioP = opt.getAttribute('data-fecha-inicio') || '';
  var fechaFinP = opt.getAttribute('data-fecha-fin') || '';
  var enCurso = opt.getAttribute('data-en-curso') === '1';
  
  window._vacPeriodoSeleccionado = {
    clave: opt.value,
    diasPendientes: diasPendientes,
    diasUsados: diasUsados,
    diasTotal: diasTotal,
    enCurso: enCurso
  };
  
  // Mostrar info del periodo
  var estadoTag = enCurso ? '<span style="color:#e65100;font-weight:600;">⏳ En curso (Adelanto Vacacional)</span>' : '<span style="color:#2e7d32;font-weight:600;">✓ Cumplido</span>';
  detP.innerHTML = '<strong>Periodo ' + opt.value + '</strong> — ' + estadoTag + '<br>' +
    'Vigencia: ' + fechaInicioP + ' al ' + fechaFinP + '<br>' +
    'Días: <strong style="color:#2e7d32;">' + diasPendientes + ' disponibles</strong> / ' + diasTotal + ' totales (' + diasUsados + ' usados)';
  infoP.style.display = 'block';
  
  // Habilitar y configurar días
  diasInput.disabled = false;
  diasInput.max = diasPendientes;
  diasInput.placeholder = 'Máx. ' + diasPendientes + ' días';
  
  // Si tipo ya está seleccionado como Total, actualizar
  var tipo = document.getElementById('vacTipo').value;
  if (tipo === 'Total') {
    diasInput.value = diasPendientes;
    diasInput.readOnly = true;
    diasInput.style.background = '#f5f5f5';
  } else {
    diasInput.value = '';
    diasInput.readOnly = false;
    diasInput.style.background = '';
  }
  calcularFechaFin();
}

function onTipoVacChange() {
  var tipo = document.getElementById('vacTipo').value;
  var diasInput = document.getElementById('vacDias');
  var periodo = window._vacPeriodoSeleccionado;
  
  if (!periodo) {
    diasInput.value = '';
    return;
  }
  
  if (tipo === 'Total') {
    diasInput.value = periodo.diasPendientes;
    diasInput.readOnly = true;
    diasInput.style.background = '#f5f5f5';
  } else {
    diasInput.value = '';
    diasInput.readOnly = false;
    diasInput.style.background = '';
  }
  calcularFechaFin();
}

function calcularFechaFin() {
  var fechaInicioStr = document.getElementById('vacFechaInicio').value;
  var dias = parseInt(document.getElementById('vacDias').value) || 0;
  var fechaFinInput = document.getElementById('vacFechaFin');
  
  if (!fechaInicioStr || dias <= 0) {
    fechaFinInput.value = '';
    return;
  }
  
  var fechaInicio = new Date(fechaInicioStr + 'T00:00:00');
  var fechaFin = new Date(fechaInicio);
  fechaFin.setDate(fechaFin.getDate() + dias - 1); // -1 porque el día de inicio cuenta
  
  var mm = String(fechaFin.getMonth()+1).padStart(2,'0');
  var dd = String(fechaFin.getDate()).padStart(2,'0');
  fechaFinInput.value = fechaFin.getFullYear() + '-' + mm + '-' + dd;
}

function submitSolicitudVacaciones() {
  var corpId = document.getElementById('vacCorpId').value;
  var tipo = document.getElementById('vacTipo').value;
  var dias = parseInt(document.getElementById('vacDias').value) || 0;
  var fechaInicio = document.getElementById('vacFechaInicio').value;
  var fechaFin = document.getElementById('vacFechaFin').value;
  var anio = document.getElementById('vacAnio').value;
  var obs = document.getElementById('vacObs').value.trim();
  
  if (!corpId) return showToast('Seleccione un colaborador','warning');
  if (!anio) return showToast('Seleccione un periodo vacacional','warning');
  if (!tipo) return showToast('Seleccione el tipo de vacaciones','warning');
  if (!dias || dias <= 0) return showToast('Indique la cantidad de días','warning');
  if (!fechaInicio) return showToast('Seleccione la fecha de inicio','warning');
  
  var periodo = window._vacPeriodoSeleccionado;
  if (periodo && dias > periodo.diasPendientes) {
    return showToast('Solo hay ' + periodo.diasPendientes + ' días disponibles en el periodo ' + anio, 'warning');
  }
  
  var c = window._vacSeleccionado;
  var tipoLabel = tipo;
  if (periodo && periodo.enCurso) tipoLabel += ' (Adelanto Vacacional)';
  
  showLoading('Registrando solicitud de vacaciones...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading(); showToast(r.message, r.success?'success':'error');
    if (r.success) { updateBadges(); renderVacaciones(document.getElementById('pageContent')); }
  }).withFailureHandler(function(e) {
    hideLoading(); showToast('Error: '+e.message,'error');
  }).registrarSolicitudVacaciones({
    correoCorpId: corpId,
    nombreColaborador: c ? c.nombreCompleto : '',
    correoColaborador: c ? c.correo : '',
    tipoVacaciones: tipoLabel,
    diasSolicitados: dias,
    fechaInicio: formatFechaDDMMYYYY(fechaInicio),
    fechaFin: formatFechaDDMMYYYY(fechaFin),
    anioVacacional: anio,
    observacion: obs
  }, currentUser.usuario);
}

// ===== BUZÓN DE SOLICITUDES =====
function renderBuzon(page) {
  var tipoOpts = '<option value="">Todos los tipos</option>';
  var tiposDisponibles = [
    {value:'Credenciales', label:'Credenciales'},
    {value:'Equipos', label:'Equipos'},
    {value:'Soporte', label:'Soporte'},
    {value:'Vacaciones', label:'Vacaciones'}
  ];
  tiposDisponibles.forEach(function(t) {
    if (currentUser.rol === 'Administrador' || canViewSolicitudTipo(t.value)) {
      tipoOpts += '<option value="'+t.value+'">'+t.label+'</option>';
    }
  });
  
  var hoy = getTodayISO();
  
  page.innerHTML = '<div class="filter-bar" style="flex-wrap:wrap;gap:8px;">' +
    '<select class="form-input" id="buzonFilter" onchange="loadBuzon()" style="min-width:140px;"><option value="">Todas las solicitudes</option>' +
    '<option value="Pendiente">Pendientes</option><option value="Aprobada">Aprobadas</option><option value="Rechazada">Rechazadas</option></select>' +
    '<select class="form-input" id="buzonTipo" onchange="loadBuzon()" style="min-width:120px;">' + tipoOpts + '</select>' +
    '<div style="display:flex;align-items:center;gap:6px;">' +
    '<label style="font-size:0.78em;color:var(--text-light);white-space:nowrap;">Desde:</label>' +
    '<input type="date" class="form-input" id="buzonFechaDesde" value="' + hoy + '" onchange="loadBuzon()" style="min-width:130px;">' +
    '</div>' +
    '<div style="display:flex;align-items:center;gap:6px;">' +
    '<label style="font-size:0.78em;color:var(--text-light);white-space:nowrap;">Hasta:</label>' +
    '<input type="date" class="form-input" id="buzonFechaHasta" value="' + hoy + '" onchange="loadBuzon()" style="min-width:130px;">' +
    '</div>' +
    '<button class="btn btn-sm" onclick="clearBuzonFechas()" title="Mostrar todas las fechas" style="white-space:nowrap;">✕ Fechas</button>' +
    '</div>' +
    '<div id="buzonList"><div class="empty-state"><div class="loader loader-dark"></div></div></div>';
  loadBuzon();
}

function loadBuzon() {
  rpcLista(); google.script.run.withSuccessHandler(function(solicitudes) {
    const container = document.getElementById('buzonList');
    const filtro = document.getElementById('buzonFilter').value;
    const tipo = document.getElementById('buzonTipo').value;
    const fechaDesdeVal = document.getElementById('buzonFechaDesde').value;
    const fechaHastaVal = document.getElementById('buzonFechaHasta').value;
    
    let filtered = solicitudes;
    // Filtrar por tipo de solicitud asignado al usuario
    if (currentUser.rol !== 'Administrador') {
      filtered = filtered.filter(function(s) { return canViewSolicitudTipo(s.modulo); });
    }
    if (filtro) filtered = filtered.filter(s => s.estado === filtro);
    if (tipo) filtered = filtered.filter(s => s.modulo === tipo);
    
    // Filtrar por rango de fechas
    if (fechaDesdeVal || fechaHastaVal) {
      var desde = fechaDesdeVal ? new Date(fechaDesdeVal + 'T00:00:00') : null;
      var hasta = fechaHastaVal ? new Date(fechaHastaVal + 'T23:59:59') : null;
      filtered = filtered.filter(function(s) {
        var fechaSol = parseFechaDDMMYYYY(s.fecha);
        if (!fechaSol) return false;
        if (desde && fechaSol < desde) return false;
        if (hasta && fechaSol > hasta) return false;
        return true;
      });
    }
    
    if (filtered.length === 0) {
      var emptyMsg = 'No hay solicitudes';
      if (fechaDesdeVal || fechaHastaVal) emptyMsg += ' en el rango de fechas seleccionado';
      container.innerHTML = '<div class="empty-state"><div class="empty-icon">📥</div><p>' + emptyMsg + '</p>' +
        (fechaDesdeVal || fechaHastaVal ? '<button class="btn btn-sm" onclick="clearBuzonFechas()" style="margin-top:8px;">Ver todas las fechas</button>' : '') + '</div>';
      return;
    }
    
    let html = '';
    const icons = {Credenciales:'🔐',Equipos:'💻',Soporte:'🔧',Vacaciones:'🏖️'};
    const estadoBadge = {Pendiente:'badge-warning',Aprobada:'badge-success',Rechazada:'badge-danger'};
    
    filtered.forEach(s => {
      let tipoLabel = s.tipo;
      if (s.tipo === 'AltaCorreo') tipoLabel = 'Alta de Correo';
      else if (s.tipo === 'AccesoPlataforma') tipoLabel = 'Acceso a Plataforma';
      else if (s.tipo === 'BajaPlataforma') tipoLabel = 'Baja de Plataforma';
      else if (s.tipo === 'BajaCorreo') tipoLabel = 'Baja de Correo';
      
      var correoRel = '';
      if (s.detalles) correoRel = s.detalles.correoSeleccionado || s.detalles.correoSolicitado || s.detalles.correoColaborador || '';
      html += '<div class="sol-card">' +
        '<div class="sol-icon">' + (icons[s.modulo]||'📋') + '</div>' +
        '<div class="sol-info"><h4>' + escapeHtml(tipoLabel) + ' <span class="badge ' + (estadoBadge[s.estado]||'badge-info') + '">' + s.estado + '</span></h4>' +
        '<p>' + (correoRel ? ('📧 ' + escapeHtml(correoRel) + ' | ') : '') + 'Por: ' + escapeHtml(s.nombreUsuario||s.usuario) + ' | ' + s.fecha + '</p></div>' +
        '<div class="sol-actions">';
      
      if (hasBuzonAction('verPDF') && canViewSolicitudTipo(s.modulo)) {
        html += '<button class="btn btn-sm btn-outline" onclick="downloadSolPDF(\''+s.id+'\',\''+s.origen+'\')" data-tooltip="Descargar PDF">📄</button>';
      }
      if (hasBuzonAction('verSolicitud') && canViewSolicitudTipo(s.modulo)) {
        html += '<button class="btn btn-sm btn-outline" onclick="viewSolicitud(\''+s.id+'\',\''+s.origen+'\')" data-tooltip="Ver detalle">👁️</button>';
      }
      if (hasBuzonAction('aprobar') && s.estado === 'Pendiente') {
        html += '<button class="btn btn-sm btn-success" onclick="showAprobarModal(\''+s.id+'\',\''+s.origen+'\',\''+s.modulo+'\',\''+escapeHtml(s.tipo)+'\')" data-tooltip="Aprobar">✓</button>';
      }
      if (hasBuzonAction('rechazar') && s.estado === 'Pendiente') {
        html += '<button class="btn btn-sm btn-danger" onclick="showRechazarModal(\''+s.id+'\',\''+s.origen+'\',\''+s.modulo+'\',\''+escapeHtml(s.tipo)+'\')" data-tooltip="Rechazar">✕</button>';
      }
      if (currentUser.rol === 'Administrador') {
        html += '<button class="btn btn-sm btn-danger" onclick="deleteSolicitud(\''+s.id+'\',\''+s.origen+'\')" data-tooltip="Eliminar">🗑️</button>';
      }
      html += '</div></div>';
    });
    container.innerHTML = html;
  }).obtenerTodasSolicitudes();
}

function downloadSolPDF(id, origen) {
  showLoading('Generando PDF...');
  google.script.run.withSuccessHandler(function(base64) {
    hideLoading();
    if (!base64) return showToast('Error al generar PDF','error');
    const link = document.createElement('a');
    link.href = 'data:application/pdf;base64,' + base64;
    link.download = 'Solicitud_' + id + '.pdf';
    link.click();
    showToast('PDF descargado','success');
  }).withFailureHandler(function(e) {
    hideLoading(); showToast('Error: '+e.message,'error');
  }).generarPDFSolicitud(id, origen);
}

function clearBuzonFechas() {
  document.getElementById('buzonFechaDesde').value = '';
  document.getElementById('buzonFechaHasta').value = '';
  loadBuzon();
}

function viewSolicitud(id, origen) {
  showLoading('Cargando detalles...');
  google.script.run.withSuccessHandler(function(solicitudes) {
    hideLoading();
    const sol = solicitudes.find(s => s.id === id && s.origen === origen);
    if (!sol) return showToast('Solicitud no encontrada','error');
    
    // Traducir el tipo a etiqueta legible
    var tipoLabel = sol.tipo;
    var tipoMap = {
      'AltaCorreo': 'Alta de Solicitud',
      'BajaCorreo': 'Baja de Solicitud',
      'AccesoPlataforma': 'Acceso a Plataforma',
      'BajaPlataforma': 'Baja de Plataforma'
    };
    if (tipoMap[sol.tipo]) tipoLabel = tipoMap[sol.tipo];
    
    let detailHtml = '<div class="detail-grid">';
    detailHtml += '<div class="detail-label">ID</div><div class="detail-value">' + sol.id + '</div>';
    detailHtml += '<div class="detail-label">Tipo</div><div class="detail-value">' + escapeHtml(tipoLabel) + '</div>';
    detailHtml += '<div class="detail-label">Módulo</div><div class="detail-value">' + escapeHtml(sol.modulo) + '</div>';
    detailHtml += '<div class="detail-label">Fecha</div><div class="detail-value">' + sol.fecha + '</div>';
    detailHtml += '<div class="detail-label">Solicitante</div><div class="detail-value">' + escapeHtml(sol.nombreUsuario||sol.usuario) + '</div>';
    detailHtml += '<div class="detail-label">Estado</div><div class="detail-value"><span class="badge ' + (sol.estado==='Aprobada'?'badge-success':(sol.estado==='Rechazada'?'badge-danger':'badge-warning')) + '">' + sol.estado + '</span></div>';
    
    if (sol.detalles) {
      var det = sol.detalles;
      // Orden controlado y etiquetas legibles
      var ordenCampos = [
        ['tipoSoporte','Tipo de Soporte'], ['plataforma','Plataforma'],
        ['nombre','Nombre'], ['apellido','Apellido'],
        ['tipoDocumento','Tipo de Documento'], ['documento','Documento de Identidad'], ['puesto','Puesto'],
        ['correoSolicitado','Correo Solicitado'], ['correoSeleccionado','Correo Seleccionado'],
        ['correoAprobado','Correo Aprobado'],
        ['telefono','Teléfono'], ['tipoContrato','Tipo de Contrato'],
        ['area','Área'], ['sede','Sede'], ['asistencia','Asistencia'],
        ['tipoEquipo','Tipo de Equipo'], ['caracteristicas','Características'],
        ['codigoEquipo','Código Equipo'], ['ubicacion','Ubicación'],
        ['responsable','Responsable'], ['tipoAccesoRemoto','Tipo Acceso Remoto'],
        ['numeroAccesoRemoto','Número Acceso Remoto'], ['descripcionFalla','Descripción de la Falla'],
        ['fechaFalla','Fecha de Falla'], ['motivo','Motivo'], ['motivoSolicitud','Motivo de la Solicitud'],
        ['observacion','Observación'], ['observaciones','Observaciones'],
        ['nombreColaborador','Colaborador'], ['correoColaborador','Correo del Colaborador'],
        ['tipoVacaciones','Tipo de Vacaciones'], ['diasSolicitados','Días Solicitados'],
        ['fechaInicio','Fecha de Inicio'], ['fechaFin','Fecha de Fin'],
        ['anioVacacional','Periodo Vacacional'],
        ['fechaEntrega','Fecha de Entrega'], ['fechaProgramacion','Fecha de Programación'],
        ['fechaAprobacion','Fecha de Aprobación'], ['aprobadoPor','Aprobado Por'],
        ['notaAdmin','Nota del Administrador'], ['notaAtencion','Nota de Atención'],
        ['fechaRechazo','Fecha de Rechazo'], ['rechazadoPor','Rechazado Por'],
        ['motivoRechazo','Motivo del Rechazo']
      ];
      var mostrados = { imagenes: true }; // 'imagenes' se renderiza aparte
      ordenCampos.forEach(function(campo) {
        var k = campo[0], label = campo[1];
        if (det[k] !== undefined && det[k] !== null && String(det[k]).trim() !== '') {
          var valor = String(det[k]);
          if (k === 'tipoSoporte') valor = (valor === 'Plataforma') ? 'En Plataformas' : 'De Equipos';
          detailHtml += '<div class="detail-label">' + label + '</div><div class="detail-value">' + escapeHtml(valor) + '</div>';
          mostrados[k] = true;
        }
      });
      // Imágenes adjuntas (si las hay)
      if (det.imagenes && det.imagenes.length) detailHtml += sopImagenesHtml(det.imagenes);
      // Campos restantes no contemplados en el orden
      for (let key in det) {
        if (!mostrados[key] && det[key] !== undefined && det[key] !== null && typeof det[key] !== 'object' && String(det[key]).trim() !== '') {
          detailHtml += '<div class="detail-label">' + key.replace(/([A-Z])/g,' $1').trim() + '</div><div class="detail-value">' + escapeHtml(String(det[key])) + '</div>';
        }
      }
    }
    detailHtml += '</div>';
    
    showModal('Detalle de Solicitud #' + id, detailHtml);
  }).obtenerTodasSolicitudes();
}

// Construye el bloque de "Datos adicionales solicitados" a partir del JSON
// {plataforma: {campo: valor}} guardado en la solicitud, indicando la plataforma.
function _buzonDatosAdicionalesHtml(datosJSON) {
  var data = null;
  try { if (datosJSON) data = (typeof datosJSON === 'object') ? datosJSON : JSON.parse(datosJSON); } catch(e) { data = null; }
  if (!data) return '';
  var bloques = '';
  Object.keys(data).forEach(function(plat){
    var campos = data[plat] || {};
    var filas = '';
    Object.keys(campos).forEach(function(campo){
      var val = String(campos[campo] == null ? '' : campos[campo]);
      filas += '<div class="detail-label">' + escapeHtml(campo) + '</div><div class="detail-value">' + (val ? escapeHtml(val) : '<span style="color:var(--text-light);">—</span>') + '</div>';
    });
    if (filas) {
      bloques += '<div style="margin-bottom:10px;">' +
        '<div style="font-weight:600;font-size:0.82em;color:var(--primary);margin-bottom:6px;">🌐 ' + escapeHtml(plat) + '</div>' +
        '<div class="detail-grid">' + filas + '</div></div>';
    }
  });
  if (!bloques) return '';
  return '<div style="background:#fff8e1;border:1px solid #ffecb3;border-radius:8px;padding:14px 16px;margin-bottom:18px;">' +
    '<h4 style="color:#8a6d00;font-size:0.9em;margin-bottom:10px;">📝 Datos adicionales solicitados</h4>' +
    bloques + '</div>';
}

function showAprobarModal(id, origen, modulo, tipo) {
  showLoading('Cargando datos de solicitud...');
  google.script.run.withSuccessHandler(function(solicitudes) {
    hideLoading();
    var sol = solicitudes.find(function(s) { return s.id === id && s.origen === origen; });
    if (!sol) { showToast('Solicitud no encontrada','error'); return; }
    
    var det = sol.detalles || {};
    var formHtml = '';
    
    if (modulo === 'Credenciales') {
      // Datos de la solicitud según el tipo
      formHtml += '<div style="background:var(--primary-softer);border-radius:8px;padding:16px;margin-bottom:18px;border:1px solid var(--primary-soft-border);">';
      formHtml += '<h4 style="color:var(--primary);font-size:0.9em;margin-bottom:12px;">📋 Datos de la Solicitud</h4>';
      formHtml += '<div class="detail-grid">';
      
      if (tipo === 'AltaCorreo' || tipo === 'BajaCorreo') {
        // Alta/Baja de Correo: Nombre, Apellido, Documento, Puesto, Correo Solicitado
        formHtml += '<div class="detail-label">Nombre</div><div class="detail-value">' + escapeHtml(det.nombre || '') + '</div>';
        formHtml += '<div class="detail-label">Apellido</div><div class="detail-value">' + escapeHtml(det.apellido || '') + '</div>';
        if (det.tipoDocumento) formHtml += '<div class="detail-label">Tipo de Documento</div><div class="detail-value">' + escapeHtml(det.tipoDocumento) + '</div>';
        formHtml += '<div class="detail-label">Documento de Identidad</div><div class="detail-value">' + escapeHtml(det.documento || '') + '</div>';
        formHtml += '<div class="detail-label">Puesto en la Empresa</div><div class="detail-value">' + escapeHtml(det.puesto || '') + '</div>';
        if (det.correoSolicitado || det.correoSeleccionado) {
          formHtml += '<div class="detail-label">Correo Solicitado</div><div class="detail-value">' + escapeHtml(det.correoSolicitado || det.correoSeleccionado || '') + '</div>';
        }
      } else if (tipo === 'AccesoPlataforma' || tipo === 'BajaPlataforma') {
        // Acceso/Baja Plataforma: Nombre y Apellido del titular + DNI + Correo y Plataforma
        if (det.nombre) formHtml += '<div class="detail-label">Nombre</div><div class="detail-value">' + escapeHtml(det.nombre || '') + '</div>';
        if (det.apellido) formHtml += '<div class="detail-label">Apellido</div><div class="detail-value">' + escapeHtml(det.apellido || '') + '</div>';
        if (det.documento) formHtml += '<div class="detail-label">DNI / Documento</div><div class="detail-value">' + escapeHtml(det.documento || '') + '</div>';
        formHtml += '<div class="detail-label">Correo Corporativo</div><div class="detail-value">' + escapeHtml(det.correoSeleccionado || '') + '</div>';
        formHtml += '<div class="detail-label">Plataforma</div><div class="detail-value">' + escapeHtml(det.plataforma || '') + '</div>';
      }
      
      formHtml += '<div class="detail-label">Fecha de Registro</div><div class="detail-value">' + formatFechaDDMMYYYY(sol.fecha || '') + '</div>';
      formHtml += '<div class="detail-label">Registrado por</div><div class="detail-value">' + escapeHtml(sol.nombreUsuario || sol.usuario || '') + '</div>';
      if (det.motivoSolicitud) {
        formHtml += '<div class="detail-label">Motivo de la Solicitud</div><div class="detail-value">' + escapeHtml(det.motivoSolicitud) + '</div>';
      }
      formHtml += '</div></div>';

      // Datos adicionales solicitados por plataforma (si la solicitud los contiene)
      if (tipo === 'AccesoPlataforma' || tipo === 'BajaPlataforma') {
        formHtml += _buzonDatosAdicionalesHtml(det.datosPlataformas);
      }

      // Campos de aprobación
      if (tipo === 'AltaCorreo') {
        formHtml += '<div class="form-group"><label>Correo a Aprobar</label><input type="text" class="form-input" id="aprCorreo" placeholder="Correo aprobado (modificar si es necesario)" value="' + escapeHtml(det.correoSolicitado || '') + '"></div>';
      }
      formHtml += '<div class="form-group"><label>Nota del Administrador</label><textarea class="form-input" id="aprNota" rows="3" placeholder="Nota (opcional)"></textarea></div>';
      
    } else if (modulo === 'Equipos') {
      // Mostrar datos de la solicitud de equipo
      formHtml += '<div style="background:var(--primary-softer);border-radius:8px;padding:16px;margin-bottom:18px;border:1px solid var(--primary-soft-border);">';
      formHtml += '<h4 style="color:var(--primary);font-size:0.9em;margin-bottom:12px;">📋 Datos de la Solicitud</h4>';
      formHtml += '<div class="detail-grid">';
      formHtml += '<div class="detail-label">Solicitante</div><div class="detail-value">' + escapeHtml(sol.nombreUsuario || sol.usuario || '') + '</div>';
      formHtml += '<div class="detail-label">Tipo de Equipo</div><div class="detail-value">' + escapeHtml(det.tipoEquipo || '') + '</div>';
      formHtml += '<div class="detail-label">Características</div><div class="detail-value">' + escapeHtml(det.caracteristicas || '') + '</div>';
      formHtml += '<div class="detail-label">Motivo</div><div class="detail-value">' + escapeHtml(det.motivo || '') + '</div>';
      if (det.observacion) formHtml += '<div class="detail-label">Observación</div><div class="detail-value">' + escapeHtml(det.observacion) + '</div>';
      formHtml += '<div class="detail-label">Fecha de Registro</div><div class="detail-value">' + formatFechaDDMMYYYY(sol.fecha || '') + '</div>';
      formHtml += '</div></div>';
      
      formHtml += '<div class="form-group"><label>Fecha de Entrega</label><input type="date" class="form-input" id="aprFechaEntrega"></div>' +
        '<div class="form-group"><label>Nota del Administrador</label><textarea class="form-input" id="aprNotaEq" rows="3" placeholder="Nota (opcional)"></textarea></div>';
        
    } else if (modulo === 'Soporte') {
      // Mostrar datos de la solicitud de soporte
      var esPlataforma = (det.tipoSoporte === 'Plataforma');
      formHtml += '<div style="background:var(--primary-softer);border-radius:8px;padding:16px;margin-bottom:18px;border:1px solid var(--primary-soft-border);">';
      formHtml += '<h4 style="color:var(--primary);font-size:0.9em;margin-bottom:12px;">📋 Datos de la Solicitud</h4>';
      formHtml += '<div class="detail-grid">';
      formHtml += '<div class="detail-label">Solicitante</div><div class="detail-value">' + escapeHtml(sol.nombreUsuario || sol.usuario || '') + '</div>';
      formHtml += '<div class="detail-label">Tipo de Soporte</div><div class="detail-value">' + (esPlataforma ? 'En Plataformas' : 'De Equipos') + '</div>';
      if (esPlataforma) {
        formHtml += '<div class="detail-label">Plataforma</div><div class="detail-value">' + escapeHtml(det.plataforma || '') + '</div>';
      } else {
        formHtml += '<div class="detail-label">Tipo de Equipo</div><div class="detail-value">' + escapeHtml(det.tipoEquipo || '') + '</div>';
        formHtml += '<div class="detail-label">Código Equipo</div><div class="detail-value">' + escapeHtml(det.codigoEquipo || '') + '</div>';
        formHtml += '<div class="detail-label">Ubicación</div><div class="detail-value">' + escapeHtml(det.ubicacion || '') + '</div>';
        formHtml += '<div class="detail-label">Responsable</div><div class="detail-value">' + escapeHtml(det.responsable || '') + '</div>';
      }
      formHtml += '<div class="detail-label">' + (esPlataforma ? 'Descripción del Problema' : 'Descripción Falla') + '</div><div class="detail-value">' + escapeHtml(det.descripcionFalla || '') + '</div>';
      if (det.fechaFalla) formHtml += '<div class="detail-label">Fecha del Problema</div><div class="detail-value">' + formatFechaDDMMYYYY(det.fechaFalla) + '</div>';
      if (det.observaciones) formHtml += '<div class="detail-label">Observaciones</div><div class="detail-value">' + escapeHtml(det.observaciones) + '</div>';
      formHtml += '<div class="detail-label">Fecha de Registro</div><div class="detail-value">' + formatFechaDDMMYYYY(sol.fecha || '') + '</div>';
      formHtml += sopImagenesHtml(det.imagenes);
      formHtml += '</div></div>';
      
      formHtml += '<div class="form-group"><label>Fecha de Programación</label><input type="date" class="form-input" id="aprFechaProg"></div>' +
        '<div class="form-group"><label>Nota de Atención</label><textarea class="form-input" id="aprNotaSop" rows="3" placeholder="Nota de atención (opcional)"></textarea></div>';
    } else if (modulo === 'Vacaciones') {
      formHtml += '<div style="background:var(--primary-softer);border-radius:8px;padding:16px;margin-bottom:18px;border:1px solid var(--primary-soft-border);">';
      formHtml += '<h4 style="color:var(--primary);font-size:0.9em;margin-bottom:12px;">🏖️ Datos de la Solicitud</h4>';
      formHtml += '<div class="detail-grid">';
      formHtml += '<div class="detail-label">Colaborador</div><div class="detail-value">' + escapeHtml(det.nombreColaborador || '') + '</div>';
      formHtml += '<div class="detail-label">Correo Corporativo</div><div class="detail-value">' + escapeHtml(det.correoColaborador || '') + '</div>';
      formHtml += '<div class="detail-label">Tipo de Vacaciones</div><div class="detail-value">' + escapeHtml(det.tipoVacaciones || '') + '</div>';
      formHtml += '<div class="detail-label">Días Solicitados</div><div class="detail-value"><strong>' + escapeHtml(String(det.diasSolicitados || '')) + '</strong></div>';
      formHtml += '<div class="detail-label">Fecha de Inicio</div><div class="detail-value">' + escapeHtml(det.fechaInicio || '') + '</div>';
      if (det.fechaFin) formHtml += '<div class="detail-label">Fecha de Fin</div><div class="detail-value">' + escapeHtml(det.fechaFin) + '</div>';
      formHtml += '<div class="detail-label">Año Vacacional</div><div class="detail-value">' + escapeHtml(det.anioVacacional || '') + '</div>';
      if (det.observacion) formHtml += '<div class="detail-label">Observación</div><div class="detail-value">' + escapeHtml(det.observacion) + '</div>';
      formHtml += '<div class="detail-label">Fecha de Registro</div><div class="detail-value">' + formatFechaDDMMYYYY(sol.fecha || '') + '</div>';
      formHtml += '<div class="detail-label">Registrado por</div><div class="detail-value">' + escapeHtml(sol.nombreUsuario || sol.usuario || '') + '</div>';
      formHtml += '</div></div>';
      
      formHtml += '<div class="form-group"><label>Nota del Administrador</label><textarea class="form-input" id="aprNotaVac" rows="3" placeholder="Nota (opcional)"></textarea></div>';
    }
    
    var esBajaCorreo = (modulo === 'Credenciales' && tipo === 'BajaCorreo');
    var correoBaja = det.correoSeleccionado || det.correoSolicitado || '';
    
    if (esBajaCorreo) {
      formHtml += '<div id="bajaCorreoEquipos" style="margin-bottom:14px;"><div class="empty-state" style="padding:12px;"><div class="loader loader-dark"></div><p style="font-size:0.82em;">Verificando equipos asignados...</p></div></div>';
      formHtml += '<div id="aprBtnContainer" style="margin-top:15px;"></div>';
    } else {
      formHtml += '<div style="margin-top:15px;"><button class="btn btn-success" onclick="doAprobar(\''+id+'\',\''+origen+'\',\''+modulo+'\')">✓ Aprobar Solicitud</button></div>';
    }
    
    showModal('Aprobar Solicitud #' + id, formHtml);
    
    // Para Baja de Correo: verificar equipos asignados y bloquear aprobación si los hay
    if (esBajaCorreo) {
      google.script.run.withSuccessHandler(function(equipos) {
        var contEq = document.getElementById('bajaCorreoEquipos');
        var contBtn = document.getElementById('aprBtnContainer');
        if (!contEq || !contBtn) return;
        equipos = equipos || [];
        if (equipos.length > 0) {
          var listaHtml = '<div style="background:#ffebee;border:1px solid #ffcdd2;border-radius:8px;padding:14px 16px;">' +
            '<strong style="color:#c62828;">⚠️ No se puede aprobar la baja</strong>' +
            '<p style="font-size:0.85em;margin:6px 0;">El correo tiene los siguientes equipos/materiales asignados. Debe realizarse la devolución antes de aprobar la baja:</p>' +
            '<ul style="margin:6px 0 0;padding-left:20px;font-size:0.85em;">';
          equipos.forEach(function(e) {
            listaHtml += '<li><strong>' + escapeHtml(e.nombre||'') + '</strong>' +
              (e.codigo ? ' · Código: ' + escapeHtml(e.codigo) : '') +
              (e.serial ? ' · Serial: ' + escapeHtml(e.serial) : '') + '</li>';
          });
          listaHtml += '</ul></div>';
          contEq.innerHTML = listaHtml;
          contBtn.innerHTML = '<button class="btn btn-success" disabled style="opacity:0.5;cursor:not-allowed;">✓ Aprobar Solicitud</button>' +
            '<p style="font-size:0.78em;color:var(--text-light);margin-top:6px;">Realice la devolución de los equipos en Equipos y Materiales para habilitar la aprobación.</p>';
        } else {
          contEq.innerHTML = '<div style="background:#e8f5e9;border:1px solid #c8e6c9;border-radius:8px;padding:10px 14px;font-size:0.85em;color:#2e7d32;">✓ El correo no tiene equipos asignados pendientes.</div>';
          contBtn.innerHTML = '<button class="btn btn-success" onclick="doAprobar(\''+id+'\',\''+origen+'\',\''+modulo+'\')">✓ Aprobar Solicitud</button>';
        }
      }).withFailureHandler(function() {
        var contEq = document.getElementById('bajaCorreoEquipos');
        var contBtn = document.getElementById('aprBtnContainer');
        if (contEq) contEq.innerHTML = '';
        if (contBtn) contBtn.innerHTML = '<button class="btn btn-success" onclick="doAprobar(\''+id+'\',\''+origen+'\',\''+modulo+'\')">✓ Aprobar Solicitud</button>';
      }).obtenerEquiposAsignadosPorCorreo(correoBaja);
    }
  }).withFailureHandler(function(e) {
    hideLoading(); showToast('Error al cargar datos: ' + e.message, 'error');
  }).obtenerTodasSolicitudes();
}

function doAprobar(id, origen, modulo) {
  let datos = {};
  if (modulo === 'Credenciales') {
    var aprCorreoEl = document.getElementById('aprCorreo');
    datos.correoAprobado = aprCorreoEl ? aprCorreoEl.value.trim() : '';
    var aprNotaEl = document.getElementById('aprNota');
    datos.notaAdmin = aprNotaEl ? aprNotaEl.value.trim() : '';
  } else if (modulo === 'Equipos') {
    datos.fechaEntrega = document.getElementById('aprFechaEntrega').value;
    datos.notaAdmin = document.getElementById('aprNotaEq').value.trim();
  } else if (modulo === 'Soporte') {
    datos.fechaProgramacion = document.getElementById('aprFechaProg').value;
    datos.notaAtencion = document.getElementById('aprNotaSop').value.trim();
  } else if (modulo === 'Vacaciones') {
    datos.notaAdmin = document.getElementById('aprNotaVac').value.trim();
  }
  
  showLoading('Aprobando solicitud...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading(); closeModal();
    showToast(r.message, r.success?'success':'error');
    if (r.success) { updateBadges(); loadBuzon(); }
  }).withFailureHandler(function(e) {
    hideLoading(); showToast('Error: '+e.message,'error');
  }).aprobarSolicitud(id, origen, datos, currentUser.usuario);
}

function showRechazarModal(id, origen, modulo, tipo) {
  showLoading('Cargando datos de solicitud...');
  google.script.run.withSuccessHandler(function(solicitudes) {
    hideLoading();
    var sol = solicitudes.find(function(s) { return s.id === id && s.origen === origen; });
    if (!sol) { showToast('Solicitud no encontrada','error'); return; }
    
    var det = sol.detalles || {};
    var formHtml = '';
    
    // Mostrar datos de la solicitud
    formHtml += '<div style="background:#fff3f3;border-radius:8px;padding:16px;margin-bottom:18px;border:1px solid #ffcdd2;">';
    formHtml += '<h4 style="color:#c62828;font-size:0.9em;margin-bottom:12px;">📋 Datos de la Solicitud</h4>';
    formHtml += '<div class="detail-grid">';
    formHtml += '<div class="detail-label">ID</div><div class="detail-value">' + sol.id + '</div>';
    formHtml += '<div class="detail-label">Tipo</div><div class="detail-value">' + escapeHtml(tipo) + '</div>';
    formHtml += '<div class="detail-label">Solicitante</div><div class="detail-value">' + escapeHtml(sol.nombreUsuario || sol.usuario || '') + '</div>';
    formHtml += '<div class="detail-label">Fecha de Registro</div><div class="detail-value">' + formatFechaDDMMYYYY(sol.fecha || '') + '</div>';
    
    if (modulo === 'Credenciales') {
      if (tipo === 'AltaCorreo' || tipo === 'BajaCorreo') {
        if (det.nombre) formHtml += '<div class="detail-label">Nombre</div><div class="detail-value">' + escapeHtml(det.nombre || '') + '</div>';
        if (det.apellido) formHtml += '<div class="detail-label">Apellido</div><div class="detail-value">' + escapeHtml(det.apellido || '') + '</div>';
        if (det.tipoDocumento) formHtml += '<div class="detail-label">Tipo de Documento</div><div class="detail-value">' + escapeHtml(det.tipoDocumento) + '</div>';
        if (det.documento) formHtml += '<div class="detail-label">Documento de Identidad</div><div class="detail-value">' + escapeHtml(det.documento || '') + '</div>';
        if (det.puesto) formHtml += '<div class="detail-label">Puesto en la Empresa</div><div class="detail-value">' + escapeHtml(det.puesto || '') + '</div>';
        if (det.correoSolicitado || det.correoSeleccionado) formHtml += '<div class="detail-label">Correo</div><div class="detail-value">' + escapeHtml(det.correoSolicitado || det.correoSeleccionado || '') + '</div>';
      } else if (tipo === 'AccesoPlataforma' || tipo === 'BajaPlataforma') {
        if (det.nombre) {
          formHtml += '<div class="detail-label">Nombre</div><div class="detail-value">' + escapeHtml(det.nombre || '') + '</div>';
          if (det.apellido) formHtml += '<div class="detail-label">Apellido</div><div class="detail-value">' + escapeHtml(det.apellido || '') + '</div>';
          if (det.tipoDocumento) formHtml += '<div class="detail-label">Tipo de Documento</div><div class="detail-value">' + escapeHtml(det.tipoDocumento) + '</div>';
          if (det.documento) formHtml += '<div class="detail-label">Documento de Identidad</div><div class="detail-value">' + escapeHtml(det.documento || '') + '</div>';
          if (det.puesto) formHtml += '<div class="detail-label">Puesto en la Empresa</div><div class="detail-value">' + escapeHtml(det.puesto || '') + '</div>';
        }
        if (det.correoSeleccionado) formHtml += '<div class="detail-label">Correo Corporativo</div><div class="detail-value">' + escapeHtml(det.correoSeleccionado || '') + '</div>';
        if (det.plataforma) formHtml += '<div class="detail-label">Plataforma</div><div class="detail-value">' + escapeHtml(det.plataforma || '') + '</div>';
      } else {
        if (det.nombre) formHtml += '<div class="detail-label">Nombre</div><div class="detail-value">' + escapeHtml(det.nombre || '') + ' ' + escapeHtml(det.apellido || '') + '</div>';
        if (det.correoSolicitado || det.correoSeleccionado) formHtml += '<div class="detail-label">Correo</div><div class="detail-value">' + escapeHtml(det.correoSolicitado || det.correoSeleccionado || '') + '</div>';
        if (det.plataforma) formHtml += '<div class="detail-label">Plataforma</div><div class="detail-value">' + escapeHtml(det.plataforma || '') + '</div>';
      }
      if (det.motivoSolicitud) formHtml += '<div class="detail-label">Motivo de la Solicitud</div><div class="detail-value">' + escapeHtml(det.motivoSolicitud || '') + '</div>';
    } else if (modulo === 'Equipos') {
      formHtml += '<div class="detail-label">Tipo de Equipo</div><div class="detail-value">' + escapeHtml(det.tipoEquipo || '') + '</div>';
      formHtml += '<div class="detail-label">Características</div><div class="detail-value">' + escapeHtml(det.caracteristicas || '') + '</div>';
      if (det.motivo) formHtml += '<div class="detail-label">Motivo</div><div class="detail-value">' + escapeHtml(det.motivo || '') + '</div>';
    } else if (modulo === 'Soporte') {
      if (det.tipoSoporte === 'Plataforma') {
        formHtml += '<div class="detail-label">Tipo de Soporte</div><div class="detail-value">En Plataformas</div>';
        formHtml += '<div class="detail-label">Plataforma</div><div class="detail-value">' + escapeHtml(det.plataforma || '') + '</div>';
        formHtml += '<div class="detail-label">Descripción del Problema</div><div class="detail-value">' + escapeHtml(det.descripcionFalla || '') + '</div>';
      } else {
        formHtml += '<div class="detail-label">Tipo de Soporte</div><div class="detail-value">De Equipos</div>';
        formHtml += '<div class="detail-label">Tipo de Equipo</div><div class="detail-value">' + escapeHtml(det.tipoEquipo || '') + '</div>';
        formHtml += '<div class="detail-label">Código Equipo</div><div class="detail-value">' + escapeHtml(det.codigoEquipo || '') + '</div>';
        formHtml += '<div class="detail-label">Descripción Falla</div><div class="detail-value">' + escapeHtml(det.descripcionFalla || '') + '</div>';
      }
    } else if (modulo === 'Vacaciones') {
      formHtml += '<div class="detail-label">Colaborador</div><div class="detail-value">' + escapeHtml(det.nombreColaborador || '') + '</div>';
      formHtml += '<div class="detail-label">Correo Corporativo</div><div class="detail-value">' + escapeHtml(det.correoColaborador || '') + '</div>';
      formHtml += '<div class="detail-label">Tipo de Vacaciones</div><div class="detail-value">' + escapeHtml(det.tipoVacaciones || '') + '</div>';
      formHtml += '<div class="detail-label">Días Solicitados</div><div class="detail-value"><strong>' + escapeHtml(String(det.diasSolicitados || '')) + '</strong></div>';
      formHtml += '<div class="detail-label">Fecha de Inicio</div><div class="detail-value">' + escapeHtml(det.fechaInicio || '') + '</div>';
      if (det.fechaFin) formHtml += '<div class="detail-label">Fecha de Fin</div><div class="detail-value">' + escapeHtml(det.fechaFin) + '</div>';
      formHtml += '<div class="detail-label">Año Vacacional</div><div class="detail-value">' + escapeHtml(det.anioVacacional || '') + '</div>';
    }
    
    formHtml += '</div></div>';
    
    // Campo de motivo de rechazo (obligatorio)
    formHtml += '<div class="form-group"><label>Motivo del Rechazo <span class="required">*</span></label>' +
      '<textarea class="form-input" id="rechMotivo" rows="4" placeholder="Indique el motivo del rechazo (obligatorio)..." style="border-color:#ffcdd2;"></textarea></div>';
    
    formHtml += '<div style="margin-top:15px;"><button class="btn btn-danger" onclick="doRechazar(\''+id+'\',\''+origen+'\',\''+modulo+'\')" style="width:100%;">✕ Rechazar Solicitud</button></div>';
    showModal('Rechazar Solicitud #' + id, formHtml);
  }).withFailureHandler(function(e) {
    hideLoading(); showToast('Error al cargar datos: ' + e.message, 'error');
  }).obtenerTodasSolicitudes();
}

async function doRechazar(id, origen, modulo) {
  var motivo = document.getElementById('rechMotivo').value.trim();
  if (!motivo) return showToast('Debe indicar el motivo del rechazo','warning');
  
  if (!(await confirmSystem('¿Está seguro de rechazar esta solicitud?'))) return;
  
  var datos = { motivoRechazo: motivo };
  
  showLoading('Rechazando solicitud...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading(); closeModal();
    showToast(r.message, r.success?'success':'error');
    if (r.success) { updateBadges(); loadBuzon(); }
  }).withFailureHandler(function(e) {
    hideLoading(); showToast('Error: '+e.message,'error');
  }).rechazarSolicitud(id, origen, datos, currentUser.usuario);
}

async function deleteSolicitud(id, origen) {
  if (!(await confirmSystem('¿Está seguro de eliminar esta solicitud?'))) return;
  showLoading('Eliminando...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading(); showToast(r.message, r.success?'success':'error');
    if (r.success) { updateBadges(); loadBuzon(); }
  }).withFailureHandler(function(e) {
    hideLoading(); showToast('Error: '+e.message,'error');
  }).eliminarSolicitud(id, origen, currentUser.rol);
}

// ===== USUARIOS =====
function renderUsuarios(page) {
  page.innerHTML = '<div class="card"><div class="card-header"><h3>👥 Gestión de Usuarios</h3>' +
    '<div class="header-actions">' +
    (hasAction('registrar') ? '<button class="btn btn-sm btn-primary" onclick="showUserModal()">+ Nuevo Usuario</button>' : '') +
    '<button class="btn btn-sm btn-outline" onclick="showReporteModal()">📄 Reporte PDF</button></div></div>' +
    '<div class="card-body"><div class="table-container" id="usersTable"><div class="empty-state"><div class="loader loader-dark"></div></div></div></div></div>';
  loadUsers();
}

function loadUsers() {
  rpcLista(); google.script.run.withSuccessHandler(function(users) {
    const container = document.getElementById('usersTable');
    if (!users || users.length === 0) {
      container.innerHTML = '<div class="empty-state"><p>No hay usuarios</p></div>';
      return;
    }
    let html = '<table class="data-table"><thead><tr><th>Nombre</th><th>Usuario</th><th>Correo</th><th>Cargo</th><th>Rol</th><th>Estado</th><th>Acciones</th></tr></thead><tbody>';
    users.forEach(u => {
      html += '<tr><td>' + escapeHtml(u.nombre) + '</td><td>' + escapeHtml(u.usuario) + '</td>' +
        '<td>' + escapeHtml(u.correo) + '</td><td>' + escapeHtml(u.cargo||u.puesto) + '</td>' +
        '<td><span class="badge badge-primary">' + u.rol + '</span></td>' +
        '<td><span class="badge ' + (u.estado==='Activo'?'badge-success':'badge-danger') + '">' + u.estado + '</span></td>' +
        '<td>';
      if (hasAction('editar')) html += '<button class="btn btn-sm btn-outline" onclick="editUser(\''+u.id+'\')">✏️</button> ';
      if (currentUser.rol === 'Administrador' && u.usuario !== 'Admin') html += '<button class="btn btn-sm btn-danger" onclick="deleteUser(\''+u.id+'\')">🗑️</button>';
      html += '</td></tr>';
    });
    html += '</tbody></table>';
    container.innerHTML = html;
  }).obtenerTodosUsuarios();
}

function showUserModal(userData) {
  const isEdit = !!userData;
  const funciones = ['Notificaciones','Mensajes','ChatAI','SolicitudCredenciales','SolicitudEquipos','RegistrarEquipos','SolicitudSoporte','SolicitudVacaciones','BuzonSolicitudes','Consultas','Programacion','Vigilancia','Despachos','Usuarios','Configuraciones'];
  const acciones = ['registrar','editar','eliminar','RegistrarEquipo','InventarioEquipo'];
  const subCred = ['AltaCorreo','AccesoPlataformas','BajaPlataformas','BajaCorreo'];
  const accionesBuzon = ['verPDF','verSolicitud','aprobar','rechazar'];
  // Etiquetas legibles para funciones y acciones
  const labelMap = {
    'SolicitudCredenciales':'Solicitud de Credenciales','SolicitudEquipos':'Solicitud de Equipos',
    'RegistrarEquipos':'Registrar Equipos','SolicitudSoporte':'Solicitud de Soporte',
    'SolicitudVacaciones':'Solicitud de Vacaciones','BuzonSolicitudes':'Buzón de Solicitudes',
    'Programacion':'Programación','Vigilancia':'Vigilancia','Despachos':'Despachos','ChatAI':'Chat con IA',
    'registrar':'Registrar','editar':'Editar','eliminar':'Eliminar','RegistrarEquipo':'Registrar Equipo',
    'InventarioEquipo':'Inventario Equipo',
    'verPDF':'Ver PDF','verSolicitud':'Ver Solicitud','aprobar':'Aprobar','rechazar':'Rechazar'
  };
  function etiqueta(v){ return labelMap[v] || v; }
  
  const d = userData || {};
  const funcAcceso = d.funcionesAcceso ? d.funcionesAcceso.split(',') : [];
  const accPerms = d.accionesPermitidas ? d.accionesPermitidas.split(',') : [];
  const subCredPerms = d.subFuncionesCredenciales ? d.subFuncionesCredenciales.split(',') : [];
  const buzPerms = d.accionesBuzon ? d.accionesBuzon.split(',') : [];
  const tiposSolVerPerms = d.tiposSolicitudVer ? d.tiposSolicitudVer.split(',') : [];
  window._userSeccPlatSel = d.seccionesPlataformasVer ? d.seccionesPlataformasVer.split(',').map(function(s){return s.trim();}).filter(Boolean) : [];
  
  // Nombre, documento, correo, teléfono y puesto provienen del correo corporativo del usuario
  // (se editan con «Editar Correo Corporativo»): aquí solo se muestran.
  let html = '<section class="uc-panel" id="uCorreoCorp" aria-live="polite"></section>' +
    '<div class="form-grid">' +
    '<div class="form-group"><label>Usuario <span class="required">*</span></label><input type="text" class="form-input" id="uUsuario" value="'+escapeHtml(d.usuario||'')+'"></div>' +
    (isEdit && !d.contrasena
      ? '<div class="form-group"><label>Contraseña <span style="font-weight:500;color:var(--text-light)">(déjela vacía para mantener la actual)</span></label><input type="text" class="form-input" id="uContrasena" value="" placeholder="Sin cambios" autocomplete="new-password"></div>'
      : '<div class="form-group"><label>Contraseña <span class="required">*</span></label><input type="text" class="form-input" id="uContrasena" value="'+escapeHtml(d.contrasena||'')+'"></div>') +
    '<div class="form-group"><label>Rol</label><select class="form-input" id="uRol"><option value="Usuario" '+(d.rol==='Usuario'?'selected':'')+'>Usuario</option><option value="Administrador" '+(d.rol==='Administrador'?'selected':'')+'>Administrador</option></select></div>' +
    '<div class="form-group"><label>Estado</label><select class="form-input" id="uEstado"><option value="Activo" '+(d.estado!=='Inactivo'?'selected':'')+'>Activo</option><option value="Inactivo" '+(d.estado==='Inactivo'?'selected':'')+'>Inactivo</option></select></div>' +
    '</div>';
  
  html += '<div class="form-group" style="margin-top:15px;"><label>Funciones de Acceso</label><div class="checkbox-group">';
  funciones.forEach(f => {
    html += '<label class="checkbox-item"><input type="checkbox" value="'+f+'" class="funcCheck" '+(funcAcceso.includes(f)?'checked':'')+' onchange="toggleCredSubFunc()"><span>'+etiqueta(f)+'</span></label>';
  });
  html += '</div></div>';
  
  html += '<div class="form-group" id="subCredGroup" style="'+(funcAcceso.includes('SolicitudCredenciales')?'':'display:none')+'"><label>Sub-funciones de Credenciales</label><div class="checkbox-group">';
  subCred.forEach(s => {
    html += '<label class="checkbox-item"><input type="checkbox" value="'+s+'" class="subCredCheck" '+(subCredPerms.includes(s)?'checked':'')+' onchange="toggleSeccionesPlat()"><span>'+s+'</span></label>';
  });
  html += '</div></div>';

  // Secciones de Plataformas que puede ver (visible si AccesoPlataformas o BajaPlataformas está activo)
  var mostrarSecc = funcAcceso.includes('SolicitudCredenciales') && (subCredPerms.includes('AccesoPlataformas') || subCredPerms.includes('BajaPlataformas'));
  html += '<div class="form-group" id="seccionesPlatGroup" style="'+(mostrarSecc?'':'display:none')+'">' +
    '<label>Secciones de Plataformas que puede ver</label>' +
    '<p style="font-size:0.75em;color:var(--text-light);margin:0 0 6px;">Marque las secciones que el usuario podrá visualizar en Acceso y Baja de Plataformas. Si no marca ninguna, verá todas.</p>' +
    '<div class="checkbox-group" id="seccionesPlatChecks"><span style="color:var(--text-light);font-size:0.85em;">Cargando secciones...</span></div>' +
    '</div>';
  
  html += '<div class="form-group"><label>Acciones Permitidas</label><div class="checkbox-group">';
  acciones.forEach(a => {
    html += '<label class="checkbox-item"><input type="checkbox" value="'+a+'" class="accCheck" '+(accPerms.includes(a)?'checked':'')+'><span>'+etiqueta(a)+'</span></label>';
  });
  html += '</div></div>';
  
  html += '<div class="form-group"><label>Acciones del Buzón</label><div class="checkbox-group">';
  accionesBuzon.forEach(a => {
    var extra = (a === 'verSolicitud') ? ' onchange="toggleVerSolTypes()"' : '';
    html += '<label class="checkbox-item"><input type="checkbox" value="'+a+'" class="buzCheck" '+(buzPerms.includes(a)?'checked':'')+extra+'><span>'+etiqueta(a)+'</span></label>';
  });
  html += '</div></div>';
  
  var tiposSol = ['Credenciales','Equipos','Soporte','Vacaciones'];
  var verSolChecked = buzPerms.includes('verSolicitud');
  html += '<div class="form-group" id="subVerSolGroup" style="'+(verSolChecked?'':'display:none')+'"><label>Tipos de Solicitud que puede ver</label><div class="checkbox-group">';
  tiposSol.forEach(function(t) {
    html += '<label class="checkbox-item"><input type="checkbox" value="'+t+'" class="tipoSolVerCheck" '+(tiposSolVerPerms.includes(t)?'checked':'')+'><span>'+t+'</span></label>';
  });
  html += '</div></div>';
  
  html += '<input type="hidden" id="uId" value="'+(d.id||'')+'">';
  html += '<div style="margin-top:15px;"><button class="btn btn-primary" onclick="saveUser('+(isEdit?'true':'false')+')">' + (isEdit?'💾 Guardar Cambios':'+ Registrar Usuario') + '</button></div>';
  
  showModal((isEdit?'Editar':'Nuevo') + ' Usuario', html);
  cargarSeccionesPlatUsuario();
  _ucIniciar(isEdit ? d : null);
}

// ---------- Correo corporativo del usuario ----------
// Del correo corporativo vinculado salen Nombre, Documento, Correo, Teléfono, Área y Puesto del usuario.
// Nuevo Usuario: se elige de la lista. Editar Usuario: se usa el vínculo guardado o, si no lo hay,
// el correo corporativo que coincide con su correo o documento (queda vinculado al guardar).
var _uc = {n: 0, registro: null, usuario: null, lista: null, filtro: '', coincidencia: ''};

function _ucIniciar(usuario) {
  _uc.registro = null; _uc.usuario = usuario || null; _uc.lista = null; _uc.filtro = ''; _uc.coincidencia = '';
  if (usuario) _ucBuscar(); else _ucPicker();
}

function _ucPintar(html) { var p = document.getElementById('uCorreoCorp'); if (p) p.innerHTML = html; }
function _ucCab(sub) {
  return '<div class="uc-cab"><span class="uc-ico"><i class="fa-solid fa-at"></i></span><div class="uc-tit"><b>Correo corporativo</b><small>' + sub + '</small></div>';
}
function _ucIniciales(n) { return String(n || '?').trim().split(/\s+/).slice(0, 2).map(function(p){ return p.charAt(0); }).join('').toUpperCase() || '?'; }

// Busca el correo corporativo del usuario que se está editando
function _ucBuscar() {
  var u = _uc.usuario || {};
  if (_uc.registro) u = {correo: _uc.registro.correo, documento: _uc.registro.documento, correoCorporativoId: _uc.registro.id};
  var n = ++_uc.n;
  _ucPintar(_ucCab('Nombre y correo del usuario') + '</div><p class="uc-nota"><span class="loader loader-dark" style="width:14px;height:14px;border-width:2px"></span> Buscando el correo corporativo…</p>');
  google.script.run.withSuccessHandler(function(r){
    if (n !== _uc.n || !document.getElementById('uCorreoCorp')) return;
    if (!r || !r.success) return _ucError((r && r.message) || 'No se pudo consultar.', '_ucBuscar()');
    _uc.registro = r.encontrado ? r.registro : null;
    _uc.coincidencia = r.encontrado ? r.coincidencia : '';
    _ucMostrar();
  }).withFailureHandler(function(e){
    if (n === _uc.n) _ucError('Error: ' + (e && e.message || e), '_ucBuscar()');
  }).obtenerCorreoCorporativoDeUsuario(u.correo || '', u.documento || '', currentUser.usuario, u.correoCorporativoId || '');
}

function _ucError(msg, reintentar) {
  _ucPintar(_ucCab('Nombre y correo del usuario') + '</div><p class="uc-nota uc-error"><i class="fa-solid fa-triangle-exclamation"></i><span>' + escapeHtml(msg) +
    ' <button type="button" class="uc-link" onclick="' + reintentar + '">Reintentar</button></span></p>');
}

// Ficha: Nombre + correo corporativo (con sus botones) + Área y Puesto
function _ucMostrar() {
  var x = _uc.registro, u = _uc.usuario;
  if (!x) {
    // Usuario sin correo corporativo: se muestran sus datos actuales (solo lectura)
    _ucPintar(_ucCab('Nombre y correo del usuario') + '</div>' +
      '<div class="uc-persona"><span class="uc-avatar">' + escapeHtml(_ucIniciales(u && u.nombre)) + '</span><div class="uc-quien">' +
        '<b>' + escapeHtml((u && u.nombre) || '—') + '</b><span><i class="fa-regular fa-envelope"></i> ' + escapeHtml((u && u.correo) || 'Sin correo') + '</span></div></div>' +
      '<p class="uc-nota uc-aviso"><i class="fa-solid fa-link-slash"></i><span>Este usuario no tiene un correo corporativo vinculado. Vincúlelo para ver su Área y Puesto y editar sus datos.</span></p>' +
      '<div class="uc-acciones"><button type="button" class="btn btn-sm btn-primary" onclick="_ucPicker()"><i class="fa-solid fa-link"></i> Vincular correo corporativo</button></div>');
    return;
  }
  var activo = x.estado === 'Activo', vacio = '<span class="uc-vacio">Sin registrar</span>';
  // Aviso cuando el vínculo aún no está guardado (usuario nuevo, cambio de correo o vínculo hallado por coincidencia)
  var notaVinculo = (!u || u.correoCorporativoId !== x.id)
    ? '<p class="uc-nota"><i class="fa-solid fa-link"></i><span>Al guardar, el usuario quedará vinculado a este correo corporativo y tomará de él su nombre, documento, correo, teléfono y puesto.</span></p>' : '';
  _ucPintar(_ucCab('Nombre y correo del usuario') +
      '<span class="badge ' + (activo ? 'badge-success' : 'badge-danger') + '">' + escapeHtml(x.estado || '—') + '</span></div>' +
    '<div class="uc-persona"><span class="uc-avatar">' + escapeHtml(_ucIniciales(x.nombreCompleto)) + '</span><div class="uc-quien">' +
      '<b>' + escapeHtml(x.nombreCompleto || '—') + '</b><span class="uc-correo"><i class="fa-regular fa-envelope"></i> ' + escapeHtml(x.correo || 'Sin correo') + '</span></div></div>' +
    '<div class="uc-datos">' +
      '<div><span>Área</span><b>' + (x.area ? escapeHtml(x.area) : vacio) + '</b></div>' +
      '<div><span>Puesto en la empresa</span><b>' + (x.puesto ? escapeHtml(x.puesto) : vacio) + '</b></div>' +
    '</div>' +
    (activo ? '' : '<p class="uc-nota uc-aviso"><i class="fa-solid fa-triangle-exclamation"></i><span>Este correo corporativo está De Baja.</span></p>') +
    notaVinculo +
    '<div class="uc-acciones">' +
      (hasAction('editar') ? '<button type="button" class="btn btn-sm btn-primary" onclick="_ucEditarCorreo()"><i class="fa-solid fa-pen-to-square"></i> Editar Correo Corporativo</button>' : '') +
      '<button type="button" class="btn btn-sm btn-outline" onclick="_ucPicker()"><i class="fa-solid fa-right-left"></i> ' + (u ? 'Cambiar' : 'Elegir otro') + '</button>' +
    '</div>');
}

// Selector de correo corporativo (lista con buscador)
function _ucPicker() {
  var n = ++_uc.n;
  if (_uc.lista) return _ucPintarPicker();
  _ucPintar(_ucCab('Elija el correo corporativo del usuario') + '</div><p class="uc-nota"><span class="loader loader-dark" style="width:14px;height:14px;border-width:2px"></span> Cargando correos corporativos…</p>');
  google.script.run.withSuccessHandler(function(r){
    if (n !== _uc.n || !document.getElementById('uCorreoCorp')) return;
    if (!r || !r.success) return _ucError((r && r.message) || 'No se pudo cargar la lista.', '_ucPicker()');
    _uc.lista = r.correos || [];
    _ucPintarPicker();
  }).withFailureHandler(function(e){ if (n === _uc.n) _ucError('Error: ' + (e && e.message || e), '_ucPicker()'); })
    .obtenerCorreosParaUsuario(currentUser.usuario);
}

function _ucPintarPicker() {
  var hayActual = !!_uc.registro;
  _ucPintar(_ucCab('Elija el correo corporativo del usuario') +
      (hayActual ? '<button type="button" class="btn btn-sm btn-outline" onclick="_ucMostrar()">Cancelar</button>' : '') + '</div>' +
    '<div class="uc-buscar"><i class="fa-solid fa-magnifying-glass"></i><input type="search" class="form-input" id="ucBuscar" placeholder="Buscar por nombre, correo, documento o área…" value="' + escapeHtml(_uc.filtro) + '" oninput="_uc.filtro=this.value;_ucFiltrarPicker()" autocomplete="off"></div>' +
    '<div class="uc-lista" id="ucLista" role="listbox" aria-label="Correos corporativos"></div>' +
    '<p class="uc-nota"><i class="fa-solid fa-circle-info"></i><span>¿No aparece? Regístrelo primero con <strong>Solicitud de Credenciales → Alta de Correo</strong>.</span></p>');
  _ucFiltrarPicker();
  var b = document.getElementById('ucBuscar'); if (b && window.matchMedia && window.matchMedia('(hover:hover)').matches) b.focus();
}

function _ucFiltrarPicker() {
  var cont = document.getElementById('ucLista'); if (!cont) return;
  var q = _acNormTxt(_uc.filtro), propio = _uc.usuario ? _uc.usuario.usuario : '';
  var res = (_uc.lista || []).filter(function(r){
    if (!q) return true;
    return _acNormTxt([r.nombreCompleto, r.correo, r.documento, r.area, r.puesto].join(' ')).indexOf(q) !== -1;
  });
  var total = res.length; res = res.slice(0, 40);
  if (!total) { cont.innerHTML = '<div class="uc-lista-vacia">' + ((_uc.lista || []).length ? 'Ningún correo corporativo coincide con la búsqueda.' : 'No hay correos corporativos registrados.') + '</div>'; return; }
  cont.innerHTML = res.map(function(r){
    var ocupado = r.vinculadoA && r.vinculadoA !== propio, actual = _uc.registro && _uc.registro.id === r.id;
    return '<button type="button" class="uc-opcion' + (actual ? ' actual' : '') + '" role="option" aria-selected="' + actual + '"' + (ocupado ? ' disabled' : '') +
      ' onclick="_ucElegir(\'' + escapeHtml(r.id) + '\')"><span class="uc-avatar">' + escapeHtml(_ucIniciales(r.nombreCompleto)) + '</span>' +
      '<span class="uc-op-txt"><b>' + escapeHtml(r.nombreCompleto || '—') + '</b><small>' + escapeHtml(r.correo || 'Sin correo') + '</small>' +
      ((r.area || r.puesto) ? '<small>' + escapeHtml([r.area, r.puesto].filter(Boolean).join(' · ')) + '</small>' : '') + '</span>' +
      (ocupado ? '<span class="badge badge-warning">Usuario: ' + escapeHtml(r.vinculadoA) + '</span>' : (r.estado !== 'Activo' ? '<span class="badge badge-danger">' + escapeHtml(r.estado || '—') + '</span>' : '')) +
    '</button>';
  }).join('') + (total > res.length ? '<div class="uc-lista-vacia">Se muestran ' + res.length + ' de ' + total + '. Escriba para filtrar.</div>' : '');
}

function _ucElegir(id) {
  var r = (_uc.lista || []).filter(function(x){ return x.id === id; })[0]; if (!r) return;
  _uc.registro = r; _uc.coincidencia = 'eleccion';
  _ucMostrar();
  // Sugerencia: en un usuario nuevo, propone el nombre de usuario a partir del correo
  var uu = document.getElementById('uUsuario');
  if (uu && !_uc.usuario && !uu.value.trim() && r.correo) uu.value = r.correo.split('@')[0];
}

// Abre «Editar Correo Corporativo» encima del formulario del usuario (no se pierde lo elegido)
function _ucEditarCorreo() {
  var x = _uc.registro; if (!x) return;
  showEditCorreoModal(x.id, {row: x, capa: true, alGuardar: function(){ _uc.lista = null; _ucBuscar(); }});
}

function toggleCredSubFunc() {
  const credChecked = Array.from(document.querySelectorAll('.funcCheck')).some(c => c.value === 'SolicitudCredenciales' && c.checked);
  document.getElementById('subCredGroup').style.display = credChecked ? '' : 'none';
  if (!credChecked) {
    // Si se desactiva Credenciales, ocultar también las secciones de plataformas
    var g = document.getElementById('seccionesPlatGroup');
    if (g) g.style.display = 'none';
  } else {
    toggleSeccionesPlat();
  }
}

// Muestra/oculta el bloque de Secciones de Plataformas según AccesoPlataformas/BajaPlataformas
function toggleSeccionesPlat() {
  var activo = Array.from(document.querySelectorAll('.subCredCheck')).some(function(c){
    return (c.value === 'AccesoPlataformas' || c.value === 'BajaPlataformas') && c.checked;
  });
  var g = document.getElementById('seccionesPlatGroup');
  if (g) g.style.display = activo ? '' : 'none';
}

// Carga las Secciones de Plataformas como checkboxes, marcando las ya asignadas
function cargarSeccionesPlatUsuario() {
  var cont = document.getElementById('seccionesPlatChecks');
  if (!cont) return;
  var seleccion = window._userSeccPlatSel || [];
  google.script.run.withSuccessHandler(function(secciones){
    if (!secciones || secciones.length === 0) {
      cont.innerHTML = '<span style="color:var(--text-light);font-size:0.85em;">No hay secciones de plataformas registradas. Créelas en Configuración → Secciones de Plataformas.</span>';
      return;
    }
    var html = '';
    secciones.forEach(function(s){
      var marcado = seleccion.indexOf(String(s.id)) !== -1 ? 'checked' : '';
      html += '<label class="checkbox-item"><input type="checkbox" value="'+escapeHtml(String(s.id))+'" class="seccPlatCheck" '+marcado+'><span>'+escapeHtml(s.nombre)+'</span></label>';
    });
    cont.innerHTML = html;
  }).withFailureHandler(function(){
    cont.innerHTML = '<span style="color:var(--danger);font-size:0.85em;">No se pudieron cargar las secciones.</span>';
  }).obtenerSeccionesPlataformas();
}

function toggleVerSolTypes() {
  var verSolChecked = Array.from(document.querySelectorAll('.buzCheck')).some(function(c) { return c.value === 'verSolicitud' && c.checked; });
  document.getElementById('subVerSolGroup').style.display = verSolChecked ? '' : 'none';
  if (!verSolChecked) {
    document.querySelectorAll('.tipoSolVerCheck').forEach(function(cb) { cb.checked = false; });
  }
}

function saveUser(isEdit) {
  const usuario = document.getElementById('uUsuario').value.trim();
  const contrasena = document.getElementById('uContrasena').value.trim();
  const cc = _uc.registro;
  if (!isEdit && !cc) { _ucPicker(); return showToast('Seleccione el correo corporativo del nuevo usuario.','warning'); }
  if (!usuario||(!contrasena && !isEdit)) return showToast('Complete el usuario y la contraseña.','warning');
  
  const funciones = Array.from(document.querySelectorAll('.funcCheck:checked')).map(c=>c.value).join(',');
  const acciones = Array.from(document.querySelectorAll('.accCheck:checked')).map(c=>c.value).join(',');
  const subCred = Array.from(document.querySelectorAll('.subCredCheck:checked')).map(c=>c.value).join(',');
  const buzAcciones = Array.from(document.querySelectorAll('.buzCheck:checked')).map(c=>c.value).join(',');
  const tiposSolVer = Array.from(document.querySelectorAll('.tipoSolVerCheck:checked')).map(c=>c.value).join(',');
  const seccPlatVer = Array.from(document.querySelectorAll('.seccPlatCheck:checked')).map(c=>c.value).join(',');

  const datos = {
    id: document.getElementById('uId').value,
    correoCorporativoId: cc ? cc.id : '',   // el servidor toma de aquí nombre, documento, correo, teléfono y puesto
    usuario: usuario, contrasena: contrasena,
    rol: document.getElementById('uRol').value,
    estado: document.getElementById('uEstado').value,
    funcionesAcceso: funciones, accionesPermitidas: acciones,
    subFuncionesCredenciales: subCred, accionesBuzon: buzAcciones,
    tiposSolicitudVer: tiposSolVer, seccionesPlataformasVer: seccPlatVer
  };
  
  showLoading('Guardando...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading();
    showToast((r && r.message) || 'Sin respuesta del servidor', r && r.success ? 'success' : 'error');
    if (!r || !r.success) return;          // con error, el formulario sigue abierto para corregirlo
    closeModal();
    loadUsers();
  }).withFailureHandler(function(e) {
    hideLoading(); showToast('Error: '+e.message,'error');
  }).guardarUsuario(datos, isEdit);
}

function editUser(id) {
  google.script.run.withSuccessHandler(function(users) {
    const user = users.find(u => u.id === id);
    if (user) showUserModal(user);
  }).obtenerTodosUsuarios();
}

async function deleteUser(id) {
  if (!(await confirmSystem('¿Está seguro de eliminar este usuario?'))) return;
  showLoading('Eliminando...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading(); showToast(r.message, r.success?'success':'error');
    if (r.success) loadUsers();
  }).withFailureHandler(function(e) {
    hideLoading(); showToast('Error: '+e.message,'error');
  }).eliminarUsuario(id, currentUser.rol);
}

function showReporteModal() {
  const html = '<div class="form-group"><label>Fecha Desde</label><input type="date" class="form-input" id="repDesde"></div>' +
    '<div class="form-group"><label>Fecha Hasta</label><input type="date" class="form-input" id="repHasta"></div>' +
    '<button class="btn btn-primary" onclick="downloadReporteUsuarios()" style="margin-top:10px;">📄 Generar Reporte PDF</button>';
  showModal('Reporte de Usuarios', html);
}

function downloadReporteUsuarios() {
  const desde = document.getElementById('repDesde').value;
  const hasta = document.getElementById('repHasta').value;
  showLoading('Generando reporte...');
  google.script.run.withSuccessHandler(function(base64) {
    hideLoading(); closeModal();
    if (!base64) return showToast('Error al generar reporte','error');
    const link = document.createElement('a');
    link.href = 'data:application/pdf;base64,' + base64;
    link.download = 'Reporte_Usuarios.pdf';
    link.click();
    showToast('Reporte descargado','success');
  }).withFailureHandler(function(e) {
    hideLoading(); showToast('Error: '+e.message,'error');
  }).generarReportePDFUsuarios(desde, hasta);
}

// ===== CONSULTAS =====
function renderConsultas(page) {
  var tabs = [
    {id:'CorreosCorporativos', label:'📧 Correos Corporativos'},
    {id:'SolicitudCredenciales', label:'🔐 Solicitudes de Credenciales'},
    {id:'AccesoPlataformas', label:'🌐 Acceso a Plataformas'},
    {id:'SolicitudEquipos', label:'💻 Solicitudes de Equipos'},
    {id:'SolicitudSoporte', label:'🔧 Solicitudes de Soporte'},
    {id:'SolicitudVacaciones', label:'🏖️ Solicitudes de Vacaciones'}
  ];

  var tabsHtml = '<div class="sub-nav">';
  tabs.forEach(function(t, idx) {
    tabsHtml += '<button class="sub-nav-btn' + (idx === 0 ? ' active' : '') + '" onclick="cargarConsulta(\'' + t.id + '\',this)">' + t.label + '</button>';
  });
  tabsHtml += '</div>';

  page.innerHTML = tabsHtml + '<div id="consultaContent"></div>';
  cargarConsulta('CorreosCorporativos', document.querySelector('.sub-nav-btn.active'));
}

function cargarConsulta(tipo, btnEl) {
  // Activar tab
  document.querySelectorAll('.sub-nav-btn').forEach(function(b) { b.classList.remove('active'); });
  if (btnEl) btnEl.classList.add('active');

  var container = document.getElementById('consultaContent');
  window._consultaTipo = tipo;

  // Títulos
  var titulos = {
    'CorreosCorporativos': 'Correos Corporativos',
    'SolicitudCredenciales': 'Solicitudes de Credenciales',
    'AccesoPlataformas': 'Acceso a Plataformas',
    'SolicitudEquipos': 'Solicitudes de Equipos',
    'SolicitudSoporte': 'Solicitudes de Soporte',
    'SolicitudVacaciones': 'Solicitudes de Vacaciones'
  };
  window._consultaTitulo = titulos[tipo] || tipo;

  // Campos disponibles por tipo (key: label)
  var camposPorTipo = {
    'CorreosCorporativos': {
      id:'ID', nombre:'Nombre', apellido:'Apellido', tipoDocumento:'Tipo Documento', documento:'Documento',
      puesto:'Puesto', correo:'Correo', telefono:'Teléfono', tipoContrato:'Tipo Contrato',
      area:'Área', sede:'Sede', asistencia:'Asistencia', observacion:'Observación',
      estado:'Estado', fechaRegistro:'Fecha Registro',
      fechaActivacion:'Fecha Activación', fechaBaja:'Fecha Baja', solicitante:'Solicitante'
    },
    'SolicitudCredenciales': {
      id:'ID', tipo:'Tipo', fecha:'Fecha', hora:'Hora', solicitante:'Solicitante',
      nombre:'Nombre', apellido:'Apellido', correoSolicitado:'Correo Solicitado',
      plataforma:'Plataforma', motivoSolicitud:'Motivo Solicitud', estado:'Estado', aprobadoPor:'Aprobado Por', fechaAprobacion:'Fecha Aprobación'
    },
    'AccesoPlataformas': {
      id:'ID', tipo:'Tipo', fecha:'Fecha', hora:'Hora', solicitante:'Solicitante',
      correo:'Correo', plataforma:'Plataforma', motivoSolicitud:'Motivo Solicitud', estado:'Estado',
      aprobadoPor:'Aprobado Por', fechaAprobacion:'Fecha Aprobación'
    },
    'SolicitudEquipos': {
      id:'ID', fecha:'Fecha', hora:'Hora', solicitante:'Solicitante', tipoEquipo:'Tipo Equipo',
      caracteristicas:'Características', motivo:'Motivo', estado:'Estado',
      fechaEntrega:'Fecha Entrega', aprobadoPor:'Aprobado Por'
    },
    'SolicitudSoporte': {
      id:'ID', fecha:'Fecha', hora:'Hora', solicitante:'Solicitante',
      tipoSoporte:'Tipo Soporte', plataforma:'Plataforma', tipoEquipo:'Tipo Equipo',
      codigo:'Código', ubicacion:'Ubicación', responsable:'Responsable',
      descripcionFalla:'Descripción Falla', fechaFalla:'Fecha Falla', estado:'Estado',
      fechaProgramacion:'Fecha Programación', aprobadoPor:'Aprobado Por'
    },
    'SolicitudVacaciones': {
      id:'ID', fecha:'Fecha', hora:'Hora', solicitante:'Solicitante',
      nombreColaborador:'Colaborador', correoColaborador:'Correo Colaborador',
      tipoVacaciones:'Tipo', diasSolicitados:'Días', fechaInicio:'Fecha Inicio',
      fechaFin:'Fecha Fin', anioVacacional:'Año', estado:'Estado',
      aprobadoPor:'Aprobado Por', fechaAprobacion:'Fecha Aprobación'
    }
  };

  var campos = camposPorTipo[tipo] || {};
  window._consultaCampos = campos;

  // Generar checkboxes de campos
  var camposHtml = '<div class="form-group" style="margin-bottom:14px;"><label style="font-size:0.8em;font-weight:600;margin-bottom:6px;display:flex;align-items:center;gap:8px;">Campos a consultar ' +
    '<button class="btn btn-sm btn-outline" onclick="toggleCamposConsulta(true)" style="padding:2px 8px;font-size:0.75em;">Todos</button>' +
    '<button class="btn btn-sm btn-outline" onclick="toggleCamposConsulta(false)" style="padding:2px 8px;font-size:0.75em;">Ninguno</button></label>' +
    '<div class="checkbox-group" id="camposCheckboxes">';
  for (var key in campos) {
    if (key === 'tipoRaw') continue;
    camposHtml += '<label class="checkbox-item"><input type="checkbox" value="' + key + '" class="campoCheck" checked><span>' + escapeHtml(campos[key]) + '</span></label>';
  }
  camposHtml += '</div></div>';

  // Estados posibles
  var estadoOpts = '<option value="">Todos los estados</option>';
  if (tipo === 'CorreosCorporativos') {
    estadoOpts += '<option value="Activo">Activo</option><option value="De Baja">De Baja</option>';
  } else {
    estadoOpts += '<option value="Pendiente">Pendiente</option><option value="Aprobada">Aprobada</option><option value="Rechazada">Rechazada</option>';
  }

  // Subtipo solo para Credenciales
  var subtipoHtml = '';
  if (tipo === 'SolicitudCredenciales') {
    subtipoHtml = '<div class="form-group" style="min-width:160px;margin-bottom:0;">' +
      '<select class="form-input" id="conSubtipo" style="width:100%;">' +
      '<option value="">Todos los tipos</option>' +
      '<option value="AltaCorreo">Alta de Correo</option>' +
      '<option value="BajaCorreo">Baja de Correo</option>' +
      '<option value="AccesoPlataforma">Acceso Plataforma</option>' +
      '<option value="BajaPlataforma">Baja Plataforma</option>' +
      '</select></div>';
  }

  container.innerHTML = '<div class="card"><div class="card-header"><h3>🔍 ' + escapeHtml(window._consultaTitulo) + '</h3>' +
    '<button class="btn btn-sm btn-primary" onclick="descargarPDFConsulta()">📄 Descargar PDF</button></div>' +
    '<div class="card-body">' +
    camposHtml +
    '<div class="filter-bar" style="flex-wrap:wrap;gap:10px;margin-bottom:18px;">' +
    '<div class="form-group" style="min-width:140px;margin-bottom:0;"><label style="font-size:0.75em;margin-bottom:3px;">Desde</label><input type="date" class="form-input" id="conDesde"></div>' +
    '<div class="form-group" style="min-width:140px;margin-bottom:0;"><label style="font-size:0.75em;margin-bottom:3px;">Hasta</label><input type="date" class="form-input" id="conHasta"></div>' +
    '<div class="form-group" style="min-width:140px;margin-bottom:0;"><label style="font-size:0.75em;margin-bottom:3px;">Estado</label><select class="form-input" id="conEstado">' + estadoOpts + '</select></div>' +
    subtipoHtml +
    '<div class="form-group" style="flex:1;min-width:200px;margin-bottom:0;"><label style="font-size:0.75em;margin-bottom:3px;">Buscar</label><input type="text" class="form-input" id="conTexto" placeholder="Buscar en todos los campos..."></div>' +
    '<div style="display:flex;align-items:flex-end;gap:6px;">' +
    '<button class="btn btn-primary btn-sm" onclick="ejecutarConsulta()" style="height:39px;">🔍 Consultar</button>' +
    '<button class="btn btn-outline btn-sm" onclick="limpiarFiltrosConsulta()" style="height:39px;">✕ Limpiar</button>' +
    '</div></div>' +
    '<div id="consultaResultados"><div class="empty-state"><div class="empty-icon">🔍</div><p>Seleccione los campos y presione Consultar para ver resultados</p></div></div>' +
    '</div></div>';
}

function toggleCamposConsulta(marcar) {
  document.querySelectorAll('.campoCheck').forEach(function(cb) { cb.checked = marcar; });
}

function obtenerCamposSeleccionados() {
  var seleccionados = [];
  document.querySelectorAll('.campoCheck:checked').forEach(function(cb) {
    seleccionados.push(cb.value);
  });
  return seleccionados;
}

function ejecutarConsulta() {
  var tipo = window._consultaTipo;
  var camposSeleccionados = obtenerCamposSeleccionados();
  if (camposSeleccionados.length === 0) {
    showToast('Seleccione al menos un campo para consultar', 'warning');
    return;
  }
  window._camposSeleccionados = camposSeleccionados;

  var filtros = {
    fechaDesde: document.getElementById('conDesde').value,
    fechaHasta: document.getElementById('conHasta').value,
    estado: document.getElementById('conEstado').value,
    texto: document.getElementById('conTexto').value.trim()
  };
  var subtipoEl = document.getElementById('conSubtipo');
  if (subtipoEl) filtros.subtipo = subtipoEl.value;

  window._consultaFiltros = filtros;

  var container = document.getElementById('consultaResultados');
  container.innerHTML = '<div class="empty-state"><div class="loader loader-dark"></div><p>Consultando...</p></div>';

  google.script.run.withSuccessHandler(function(r) {
    if (!r || !r.success) {
      container.innerHTML = '<div class="alert alert-error">Error: ' + (r ? r.message : 'Sin respuesta') + '</div>';
      return;
    }
    if (r.resultados.length === 0) {
      container.innerHTML = '<div class="empty-state"><div class="empty-icon">📭</div><p>No se encontraron resultados con los filtros aplicados</p></div>';
      return;
    }

    var datos = r.resultados;
    var campos = window._consultaCampos || {};

    // Filtrar solo las keys seleccionadas, manteniendo el orden del selector
    var keys = camposSeleccionados.filter(function(k) {
      return k !== 'tipoRaw' && datos[0].hasOwnProperty(k);
    });

    var thHtml = '';
    keys.forEach(function(k) {
      var label = campos[k] || k.replace(/([A-Z])/g, ' $1').replace(/^./, function(s) { return s.toUpperCase(); });
      thHtml += '<th>' + escapeHtml(label) + '</th>';
    });
    // Columna de acciones para Correos Corporativos si tiene permiso editar
    var mostrarAcciones = (tipo === 'CorreosCorporativos' && hasAction('editar'));
    if (mostrarAcciones) {
      thHtml += '<th>Acciones</th>';
    }

    var tbHtml = '';
    datos.forEach(function(row) {
      tbHtml += '<tr>';
      keys.forEach(function(k) {
        var val = row[k] || '';
        if (k === 'estado') {
          var badgeClass = val === 'Activo' || val === 'Aprobada' ? 'badge-success' : (val === 'Pendiente' ? 'badge-warning' : 'badge-danger');
          val = '<span class="badge ' + badgeClass + '">' + escapeHtml(val) + '</span>';
        } else if (k === 'hora') {
          val = escapeHtml(formatHora12(val));
        } else if (k.toLowerCase().indexOf('fecha') !== -1) {
          val = escapeHtml(formatFechaDDMMYYYY(val));
        } else {
          val = escapeHtml(val);
        }
        tbHtml += '<td>' + val + '</td>';
      });
      if (mostrarAcciones) {
        tbHtml += '<td><button class="btn btn-sm btn-outline" onclick="showEditCorreoModal(\'' + escapeHtml(row.id) + '\')">✏️ Editar</button></td>';
      }
      tbHtml += '</tr>';
    });

    // Guardar datos para edición
    window._consultaDatos = datos;

    container.innerHTML = '<p style="font-size:0.82em;color:var(--text-light);margin-bottom:10px;">Se encontraron <strong>' + r.total + '</strong> registro(s) | Mostrando <strong>' + keys.length + '</strong> campo(s)</p>' +
      '<div class="table-container"><table class="data-table"><thead><tr>' + thHtml + '</tr></thead><tbody>' + tbHtml + '</tbody></table></div>';
  }).withFailureHandler(function(e) {
    container.innerHTML = '<div class="alert alert-error">Error: ' + e.message + '</div>';
  }).consultarDatos(tipo, filtros);
}

// opts (opcional): {row, capa:true, alGuardar:function(r){}} — con «capa» el formulario se abre
// ENCIMA de la ventana actual (p. ej. Editar Usuario) sin cerrarla.
function showEditCorreoModal(id, opts) {
  opts = opts || {};
  var datos = window._consultaDatos || [];
  var row = opts.row || datos.find(function(r) { return r.id === id; });
  if (!row) { showToast('Registro no encontrado', 'error'); return; }

  showLoading('Cargando opciones...');
  google.script.run.withSuccessHandler(function(opciones) {
    hideLoading();
    opciones = opciones || {tiposContrato:[], areas:[], sedes:[]};

    var estadoOpts = '<option value="Activo"' + (row.estado === 'Activo' ? ' selected' : '') + '>Activo</option>' +
      '<option value="De Baja"' + (row.estado === 'De Baja' ? ' selected' : '') + '>De Baja</option>';

    function buildEditCombo(id, label, items, currentVal) {
      var opts = '<option value="">Seleccionar...</option>';
      var found = false;
      items.forEach(function(v) {
        var sel = (v === currentVal) ? ' selected' : '';
        if (v === currentVal) found = true;
        opts += '<option value="'+escapeHtml(v)+'"'+sel+'>'+escapeHtml(v)+'</option>';
      });
      // Si el valor actual no está en la lista, agregarlo
      if (currentVal && !found) {
        opts += '<option value="'+escapeHtml(currentVal)+'" selected>'+escapeHtml(currentVal)+'</option>';
      }
      opts += '<option value="__NUEVO__">+ Registrar nuevo</option>';
      return '<div class="form-group"><label>' + label + '</label>' +
        '<select class="form-input" id="'+id+'Select" onchange="toggleComboNuevo(\''+id+'\')">' + opts + '</select>' +
        '<input type="text" class="form-input hidden" id="'+id+'Nuevo" placeholder="Escriba el nuevo valor..." style="margin-top:6px;"></div>';
    }

    var asistOpts = '<option value="">Seleccionar...</option>' +
      '<option value="Sí"' + (row.asistencia === 'Sí' ? ' selected' : '') + '>Sí</option>' +
      '<option value="No"' + (row.asistencia === 'No' ? ' selected' : '') + '>No</option>';

    var html = '<input type="hidden" id="editCorreoId" value="' + escapeHtml(row.id) + '">' +
      '<div class="form-grid">' +
      '<div class="form-group"><label>Nombre <span class="required">*</span></label><input type="text" class="form-input" id="editCorreoNombre" value="' + escapeHtml(row.nombre || '') + '"></div>' +
      '<div class="form-group"><label>Apellido <span class="required">*</span></label><input type="text" class="form-input" id="editCorreoApellido" value="' + escapeHtml(row.apellido || '') + '"></div>' +
      '<div class="form-group"><label>Tipo de Documento de Identidad</label><select class="form-input" id="editCorreoTipoDocumento">' + buildTipoDocOptions(row.tipoDocumento || '') + '</select></div>' +
      '<div class="form-group"><label>Documento de Identidad</label><input type="text" class="form-input" id="editCorreoDocumento" value="' + escapeHtml(row.documento || '') + '"></div>' +
      _acCamposHtml('editAP', opciones.areasCargos, {area: row.area || '', puesto: row.puesto || ''}) +
      '<div class="form-group"><label>Correo Corporativo <span class="required">*</span></label><input type="email" class="form-input" id="editCorreoEmail" value="' + escapeHtml(row.correo || '') + '"></div>' +
      '<div class="form-group"><label>Teléfono</label><input type="text" class="form-input" id="editCorreoTelefono" value="' + escapeHtml(row.telefono || '') + '"></div>' +
      buildEditCombo('editTipoContrato', 'Tipo de Contrato', opciones.tiposContrato, row.tipoContrato || '') +
      buildEditCombo('editSede', 'Sede', opciones.sedes, row.sede || '') +
      '<div class="form-group"><label>Asistencia</label><select class="form-input" id="editCorreoAsistencia">' + asistOpts + '</select></div>' +
      '<div class="form-group full-width"><label>Observación</label><textarea class="form-input" id="editCorreoObservacion" rows="2">' + escapeHtml(row.observacion || '') + '</textarea></div>' +
      '<div class="form-group"><label>Estado</label><select class="form-input" id="editCorreoEstado">' + estadoOpts + '</select></div>' +
      '</div>' +
      '<div style="margin-top:18px;display:flex;gap:10px;">' +
      '<button class="btn btn-primary" onclick="guardarEditCorreo()">💾 Guardar Cambios</button>' +
      '<button class="btn btn-outline" onclick="cerrarEditCorreo()">Cancelar</button>' +
      '</div>';

    window._editCorreoCtx = opts;
    if (opts.capa) _capaAbrir('Editar Correo Corporativo #' + id, html, 'editCorreoCapa');
    else showModal('Editar Correo Corporativo #' + id, html);
  }).withFailureHandler(function() {
    hideLoading();
    showToast('Error al cargar opciones', 'error');
  }).obtenerOpcionesCorreoCorp();
}

function cerrarEditCorreo() {
  var ctx = window._editCorreoCtx || {};
  if (ctx.capa) _capaCerrar('editCorreoCapa'); else closeModal();
}

// Ventana secundaria que se abre ENCIMA del modal general (z-index 1100) sin reemplazar su contenido.
function _capaAbrir(titulo, html, id) {
  _capaCerrar(id, true);
  var ov = document.createElement('div');
  ov.className = 'modal-overlay capa-sobre-modal';
  ov.id = id; ov.style.zIndex = '1100';
  ov.innerHTML = '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="' + id + 'Tit">' +
    '<div class="modal-header"><h3 id="' + id + 'Tit"></h3><button type="button" class="modal-close" aria-label="Cerrar"><i class="fa-solid fa-xmark"></i></button></div>' +
    '<div class="modal-body"></div></div>';
  ov.querySelector('h3').textContent = titulo;
  ov.querySelector('.modal-body').innerHTML = html;
  ov.querySelector('.modal-close').addEventListener('click', function(){ _capaCerrar(id); });
  ov.addEventListener('click', function(e){ if (e.target === ov) _capaCerrar(id); });
  ov._tecla = function(e){
    if (e.key !== 'Escape') return;
    // Una confirmación abierta encima tiene prioridad
    if (Array.prototype.some.call(document.querySelectorAll('.modal-overlay'), function(o){ return (parseInt(o.style.zIndex, 10) || 0) > 1100 && !o.classList.contains('closing'); })) return;
    e.stopPropagation(); _capaCerrar(id);
  };
  document.addEventListener('keydown', ov._tecla);
  document.body.appendChild(ov);
  if (typeof RPC !== 'undefined' && RPC.modal) RPC.modal();
}
function _capaCerrar(id, inmediato) {
  var ov = document.getElementById(id); if (!ov) return;
  if (ov._tecla) document.removeEventListener('keydown', ov._tecla);
  ov.id = '';
  if (inmediato) { ov.remove(); return; }
  ov.classList.add('closing');
  setTimeout(function(){ ov.remove(); }, 190);
}

function guardarEditCorreo() {
  var id = document.getElementById('editCorreoId').value;
  var nombre = document.getElementById('editCorreoNombre').value.trim();
  var apellido = document.getElementById('editCorreoApellido').value.trim();
  var correo = document.getElementById('editCorreoEmail').value.trim();
  if (!nombre || !apellido || !correo) {
    showToast('Nombre, Apellido y Correo son obligatorios', 'warning');
    return;
  }
  var apEd = _acValores('editAP');
  if (apEd.error) return showToast(apEd.error, 'warning');

  var datos = {
    id: id,
    nombre: nombre,
    apellido: apellido,
    tipoDocumento: document.getElementById('editCorreoTipoDocumento').value,
    documento: document.getElementById('editCorreoDocumento').value.trim(),
    puesto: _acValores('editAP').puesto,
    correo: correo,
    telefono: document.getElementById('editCorreoTelefono').value.trim(),
    tipoContrato: getComboValue('editTipoContrato'),
    area: _acValores('editAP').area,
    sede: getComboValue('editSede'),
    asistencia: document.getElementById('editCorreoAsistencia').value,
    observacion: document.getElementById('editCorreoObservacion').value.trim(),
    estado: document.getElementById('editCorreoEstado').value
  };

  var ctx = window._editCorreoCtx || {};
  showLoading('Guardando cambios...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading();
    showToast((r && r.message) || 'Sin respuesta del servidor', r && r.success ? 'success' : 'error');
    if (!r || !r.success) return;          // si hay un error, el formulario sigue abierto para corregirlo
    cerrarEditCorreo();
    if (typeof ctx.alGuardar === 'function') ctx.alGuardar(r, datos);
    else if (typeof ejecutarConsulta === 'function' && document.getElementById('conTexto')) ejecutarConsulta();
  }).withFailureHandler(function(e) {
    hideLoading();
    showToast('Error: ' + e.message, 'error');
  }).editarCorreoCorporativo(datos);
}

function limpiarFiltrosConsulta() {
  document.getElementById('conDesde').value = '';
  document.getElementById('conHasta').value = '';
  document.getElementById('conEstado').value = '';
  document.getElementById('conTexto').value = '';
  var subtipoEl = document.getElementById('conSubtipo');
  if (subtipoEl) subtipoEl.value = '';
  toggleCamposConsulta(true);
  document.getElementById('consultaResultados').innerHTML = '<div class="empty-state"><div class="empty-icon">🔍</div><p>Seleccione los campos y presione Consultar para ver resultados</p></div>';
}

function descargarPDFConsulta() {
  var tipo = window._consultaTipo;
  var camposSeleccionados = obtenerCamposSeleccionados();
  if (camposSeleccionados.length === 0) {
    showToast('Seleccione al menos un campo para el reporte', 'warning');
    return;
  }
  var filtros = {
    fechaDesde: document.getElementById('conDesde').value,
    fechaHasta: document.getElementById('conHasta').value,
    estado: document.getElementById('conEstado').value,
    texto: document.getElementById('conTexto').value.trim()
  };
  var subtipoEl = document.getElementById('conSubtipo');
  if (subtipoEl) filtros.subtipo = subtipoEl.value;

  // Construir mapa de labels para los campos seleccionados
  var campos = window._consultaCampos || {};
  var camposConLabels = {};
  camposSeleccionados.forEach(function(k) {
    camposConLabels[k] = campos[k] || k;
  });

  showLoading('Generando PDF...');
  google.script.run.withSuccessHandler(function(base64) {
    hideLoading();
    if (!base64) { showToast('No hay datos para generar el PDF. Ejecute la consulta primero.', 'warning'); return; }
    var link = document.createElement('a');
    link.href = 'data:application/pdf;base64,' + base64;
    link.download = 'Consulta_' + tipo + '.pdf';
    link.click();
    showToast('PDF descargado', 'success');
  }).withFailureHandler(function(e) {
    hideLoading(); showToast('Error: ' + e.message, 'error');
  }).generarPDFConsulta(tipo, filtros, window._consultaTitulo || 'Consulta', camposConLabels);
}

// ===== CONFIGURACIONES =====
// Metadatos de las sub-secciones de Configuración (para el menú y los títulos)
var CFG_SECCIONES = [
  {key:'empresa',     icon:'🏢', label:'Datos de la Empresa'},
  {key:'areas',       icon:'🏷️', label:'Áreas y Cargos'},
  {key:'colores',     icon:'🎨', label:'Personalización de Colores'},
  {key:'login',       icon:'🔐', label:'Opciones del Login'},
  {key:'correos',     icon:'📧', label:'Correos para Comprobantes PDF'},
  {key:'secciones',   icon:'📂', label:'Secciones de Plataformas'},
  {key:'plataformas', icon:'🌐', label:'Plataformas'},
  {key:'tipos',       icon:'💻', label:'Tipos de Equipos'},
  {key:'soporte',     icon:'🔧', label:'Plataformas de Soporte Técnico'},
  {key:'ia',          icon:'🤖', label:'Inteligencia Artificial'}
];

// Compatibilidad: renderiza la sub-sección actual (por defecto, la primera)
function renderConfiguraciones(page) {
  renderConfigSeccion(page, window._cfgSeccionActual || 'empresa');
}

// Re-renderiza la sub-sección de configuración activa (usado tras agregar/eliminar)
function renderConfigActual() {
  var page = document.getElementById('pageContent');
  if (page) renderConfigSeccion(page, window._cfgSeccionActual || 'empresa');
}

function renderConfigSeccion(page, seccion) {
  seccion = seccion || 'empresa';
  window._cfgSeccionActual = seccion;
  if (seccion === 'ia') return renderConfigIA(page);
  if (seccion === 'areas') return renderConfigAreas(page);
  showLoading('Cargando configuración...');

  // Cargar config SIN logo (evita enviar MB de base64 que causan timeout)
  var configPromise = new Promise(function(resolve, reject) {
    google.script.run
      .withSuccessHandler(resolve)
      .withFailureHandler(function(e) { resolve({}); })
      .obtenerConfiguracionSinLogo();
  });
  var platPromise = new Promise(function(resolve, reject) {
    google.script.run
      .withSuccessHandler(resolve)
      .withFailureHandler(function(e) { resolve([]); })
      .obtenerTodasPlataformas();
  });
  var eqPromise = new Promise(function(resolve, reject) {
    google.script.run
      .withSuccessHandler(resolve)
      .withFailureHandler(function(e) { resolve([]); })
      .obtenerTodosTiposEquipos();
  });
  var seccionesPromise = new Promise(function(resolve, reject) {
    google.script.run
      .withSuccessHandler(resolve)
      .withFailureHandler(function(e) { resolve([]); })
      .obtenerSeccionesPlataformas();
  });
  var platSopPromise = new Promise(function(resolve, reject) {
    google.script.run
      .withSuccessHandler(resolve)
      .withFailureHandler(function(e) { resolve([]); })
      .obtenerPlataformasSoporte();
  });

  Promise.all([configPromise, platPromise, eqPromise, seccionesPromise, platSopPromise]).then(function(results) {
    var config = results[0] || {};
    var plataformas = results[1] || [];
    var tiposEquipos = results[2] || [];
    var seccionesPlat = results[3] || [];
    var plataformasSoporte = results[4] || [];
    window._cfgSeccionesPlat = seccionesPlat;
    hideLoading();

    // Actualizar currentConfig con valores frescos del servidor (sin sobreescribir logo local)
    var logoLocal = currentConfig.LogotipoURL || '';
    for (var key in config) {
      if (key !== 'LogotipoURL') {
        currentConfig[key] = config[key];
      }
    }
    
    // Leer los correos directamente del config fresco del servidor
    var correoCred = config.CorreosNotificacionCredenciales || '';
    var correoEq = config.CorreosNotificacionEquipos || '';
    var correoSop = config.CorreosNotificacionSoporte || '';
    var correoVac = config.CorreosNotificacionVacaciones || '';
    
    var registroActivo = String(config.RegistroActivo || 'Si').toLowerCase() !== 'no';
    var linkDescargaApp = config.LinkDescargaApp || '';

    var sec = {};

    // Datos de la Empresa
    sec.empresa = '<div class="config-section"><h4>🏢 Datos de la Empresa</h4>' +
      '<div class="form-grid">' +
      '<div class="form-group"><label>Nombre de la Empresa</label><input type="text" class="form-input" id="cfgNombre" value="'+escapeHtml(config.NombreEmpresa||'')+'"></div>' +
      '<div class="form-group"><label>Nombre del Sistema</label><input type="text" class="form-input" id="cfgNombreSistema" value="'+escapeHtml(config.NombreSistema||'Sistema de Solicitudes')+'" placeholder="Aparece en la cabecera y como remitente de los correos"></div>' +
      '<div class="form-group"><label>RUC</label><input type="text" class="form-input" id="cfgRUC" value="'+escapeHtml(config.RUC||'')+'" placeholder="RUC de la empresa (para el Acta de Entrega)"></div>' +
      '<div class="form-group"><label>Correo de la Empresa</label><input type="email" class="form-input" id="cfgCorreo" value="'+escapeHtml(config.CorreoEmpresa||'')+'"></div>' +
      '<div class="form-group full-width"><label>Dirección</label><input type="text" class="form-input" id="cfgDireccion" value="'+escapeHtml(config.DireccionEmpresa||'')+'"></div>' +
      '<div class="form-group full-width"><label>Logotipo</label>' +
      '<div class="file-upload" onclick="document.getElementById(\'logoFile\').click()"><input type="file" id="logoFile" accept="image/*" onchange="uploadLogo(this)">' +
      '<p>📷 Click para cargar logotipo</p>' +
      '<div id="logoPreviewConfig">' + (logoLocal && logoLocal.indexOf('data:') === 0 ? '<img src="'+logoLocal+'" style="max-height:50px;margin-top:10px;">' : (config.LogotipoURL === 'HAS_LOGO' ? '<p style="color:var(--success);font-size:0.8em;margin-top:5px;">✓ Logotipo cargado</p>' : '')) + '</div>' +
      '</div></div>' +
      '<div class="form-group"><label>Link de Acceso al Correo</label><input type="text" class="form-input" id="cfgLinkCorreo" value="'+escapeHtml(config.LinkAccesoCorreo||'')+'"></div>' +
      '<div class="form-group full-width"><label>Link de Acceso al Sistema</label><input type="text" class="form-input" id="cfgLinkSistema" value="'+escapeHtml(config.LinkAccesoSistema||'')+'" placeholder="URL del sistema (usado en el botón «Ingresar al sistema» de los correos)"></div>' +
      '<div class="form-group full-width"><label>Link del visor QR <span style="font-weight:500;color:var(--text-light);">(opcional)</span></label><input type="text" class="form-input" id="cfgLinkVisorQR" value="'+escapeHtml(config.LinkVisorQR||'')+'" placeholder="https://script.google.com/macros/s/…/exec">'+
        '<small style="display:block;font-size:0.78em;color:var(--text-light);margin-top:5px;line-height:1.5;">Dirección que usan los códigos QR de Despachos para abrir el PDF. Debe ser la URL directa de la aplicación web (termina en <strong>/exec</strong>). Déjelo vacío para detectarla automáticamente. No use un dominio que muestre el sistema dentro de un marco (p. ej. Blogger), porque no transmite el código del QR.</small>'+
        '<button type="button" class="btn btn-sm btn-outline" style="margin-top:8px;" onclick="despRevisarVisorPublico(\'cfgVisorEstado\', true)"><i class="fa-solid fa-globe"></i> Verificar que la ventana de clave sea pública</button>'+
        '<div id="cfgVisorEstado"></div></div>' +
      '</div></div>' +
      (currentUser && currentUser.rol === 'Administrador' ?
      '<div class="config-section"><h4>✉️ Correos del Sistema</h4>' +
        '<p style="font-size:0.84em;color:var(--text-light);margin:-4px 0 14px;">Todos los correos usan el logotipo, el nombre del sistema y el color principal configurados. Guarde los cambios antes de previsualizar.</p>' +
        '<div class="filter-bar" style="margin-bottom:10px;">' +
          '<select class="form-input" id="cfgCorreoTipo">' +
            '<option value="registro">Solicitud registrada</option>' +
            '<option value="aprobacion">Solicitud aprobada</option>' +
            '<option value="rechazo">Solicitud rechazada</option>' +
            '<option value="acceso">Datos de acceso</option>' +
          '</select>' +
          '<button class="btn btn-outline" onclick="previsualizarCorreoSistema()"><i class="fa-regular fa-eye"></i> Vista previa</button>' +
        '</div>' +
        '<div class="filter-bar" style="margin-bottom:0;">' +
          '<input type="email" class="form-input" id="cfgCorreoPrueba" placeholder="correo@empresa.com" value="'+escapeHtml((currentUser && currentUser.correo) || '')+'" style="flex:1;min-width:220px;">' +
          '<button class="btn btn-primary" onclick="enviarCorreoPrueba()"><i class="fa-solid fa-paper-plane"></i> Enviar correo de prueba</button>' +
        '</div>' +
      '</div>' : '');

    // Personalización de Colores
    sec.colores = '<div class="config-section"><h4>🎨 Personalización de Colores</h4>' +
      '<div class="form-grid">' +
      '<div class="form-group"><label>Color de Fondo (Login y Principal)</label><div class="color-picker-group">' +
      '<input type="color" id="cfgColorFondo" value="'+(config.ColorFondoLogin||'#0f766e')+'">' +
      '<span id="cfgColorFondoLabel">'+(config.ColorFondoLogin||'#0f766e')+'</span></div></div>' +
      '<div class="form-group"><label>Color Principal PDF</label><div class="color-picker-group">' +
      '<input type="color" id="cfgColorPDF" value="'+(config.ColorPDF||'#0f766e')+'">' +
      '<span>'+(config.ColorPDF||'#0f766e')+'</span></div></div>' +
      '<div class="form-group"><label>Color Secundario PDF</label><div class="color-picker-group">' +
      '<input type="color" id="cfgColorPDF2" value="'+(config.ColorSecundarioPDF||'#0d9488')+'">' +
      '<span>'+(config.ColorSecundarioPDF||'#0d9488')+'</span></div></div>' +
      '</div></div>';

    // Opciones del Login
    sec.login = '<div class="config-section"><h4>🔐 Opciones del Login</h4>' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;">' +
        '<div style="flex:1;min-width:220px;">' +
          '<label style="font-weight:600;font-size:0.9em;">Permitir registro de nuevos usuarios</label>' +
          '<p style="font-size:0.8em;color:var(--text-light);margin-top:4px;">Cuando está desactivado, la pestaña <strong>Registrarse</strong> no se mostrará en la pantalla de inicio de sesión.</p>' +
        '</div>' +
        '<label class="toggle-switch"><input type="checkbox" id="cfgRegistroActivo" '+(registroActivo?'checked':'')+'><span class="toggle-slider"></span></label>' +
      '</div>' +
      '<div class="form-group" style="margin-top:14px;"><label>📲 Link de descarga de la App</label>' +
      '<input type="text" class="form-input" id="cfgLinkDescargaApp" placeholder="https://... (enlace al APK o a la tienda)" value="'+escapeHtml(linkDescargaApp)+'">' +
      '<p style="font-size:0.78em;color:var(--text-light);margin-top:4px;">Si se completa, en la pantalla de inicio de sesión aparecerá el botón <strong>Descargar App</strong> debajo de <em>Iniciar Sesión</em>. Déjelo vacío para ocultar el botón.</p></div>' +
      '</div>';

    // Correos para Comprobantes PDF
    sec.correos = '<div class="config-section"><h4>📧 Correos para Comprobantes PDF</h4>' +
      '<p style="font-size:0.8em;color:var(--text-light);margin-bottom:12px;">Ingrese los correos electrónicos separados por coma que recibirán los comprobantes PDF de cada módulo.</p>' +
      '<div class="form-group"><label>Credenciales</label><input type="text" class="form-input" id="cfgCorreoCred" placeholder="correo1@empresa.com, correo2@empresa.com" value="'+escapeHtml(correoCred)+'">' +
      (correoCred ? '<p style="font-size:0.75em;color:var(--success);margin-top:4px;">✓ Registrado(s): '+escapeHtml(correoCred)+'</p>' : '<p style="font-size:0.75em;color:var(--text-light);margin-top:4px;">Sin correos registrados</p>') + '</div>' +
      '<div class="form-group"><label>Equipos y Materiales</label><input type="text" class="form-input" id="cfgCorreoEq" placeholder="correo1@empresa.com, correo2@empresa.com" value="'+escapeHtml(correoEq)+'">'+
      (correoEq ? '<p style="font-size:0.75em;color:var(--success);margin-top:4px;">✓ Registrado(s): '+escapeHtml(correoEq)+'</p>' : '<p style="font-size:0.75em;color:var(--text-light);margin-top:4px;">Sin correos registrados</p>') + '</div>' +
      '<div class="form-group"><label>Soporte Técnico</label><input type="text" class="form-input" id="cfgCorreoSop" placeholder="correo1@empresa.com, correo2@empresa.com" value="'+escapeHtml(correoSop)+'">'+
      (correoSop ? '<p style="font-size:0.75em;color:var(--success);margin-top:4px;">✓ Registrado(s): '+escapeHtml(correoSop)+'</p>' : '<p style="font-size:0.75em;color:var(--text-light);margin-top:4px;">Sin correos registrados</p>') + '</div>' +
      '<div class="form-group"><label>Vacaciones</label><input type="text" class="form-input" id="cfgCorreoVac" placeholder="correo1@empresa.com, correo2@empresa.com" value="'+escapeHtml(correoVac)+'">'+
      (correoVac ? '<p style="font-size:0.75em;color:var(--success);margin-top:4px;">✓ Registrado(s): '+escapeHtml(correoVac)+'</p>' : '<p style="font-size:0.75em;color:var(--text-light);margin-top:4px;">Sin correos registrados</p>') + '</div>' +
      '</div>';

    // Secciones de Plataformas
    var hSecc = '<div class="config-section"><h4>📂 Secciones de Plataformas</h4>' +
      '<p style="font-size:0.8em;color:var(--text-light);margin-bottom:8px;">Cree secciones para organizar las plataformas (ej: Sistemas, Comunicación, Diseño).</p>' +
      '<div id="seccionList">';
    if (seccionesPlat && seccionesPlat.length > 0) {
      seccionesPlat.forEach(function(s) {
        var numPlats = plataformas.filter(function(p){ return String(p.seccionId) === String(s.id); }).length;
        hSecc += '<div class="sol-card" style="margin-bottom:8px;"><div class="sol-info"><h4>'+escapeHtml(s.nombre)+'</h4><p>'+numPlats+' plataforma(s) · Orden: '+s.orden+'</p></div>' +
          '<button class="btn btn-sm btn-danger" onclick="delSeccionPlat(\''+s.id+'\')">🗑️</button></div>';
      });
    } else {
      hSecc += '<p style="font-size:0.85em;color:var(--text-light);">No hay secciones registradas.</p>';
    }
    hSecc += '</div><div class="form-grid" style="margin-top:10px;">' +
      '<div class="form-group"><label>Nombre de la Sección</label><input type="text" class="form-input" id="newSeccionNombre" placeholder="Ej: Sistemas"></div>' +
      '<div class="form-group"><label>Orden</label><input type="number" class="form-input" id="newSeccionOrden" placeholder="1" min="0"></div>' +
      '</div><button class="btn btn-sm btn-primary" onclick="addSeccionPlat()" style="margin-top:5px;">+ Agregar Sección</button></div>';
    sec.secciones = hSecc;

    // Plataformas
    var seccionOpts = '<option value="">Sin sección</option>';
    (seccionesPlat || []).forEach(function(s) {
      seccionOpts += '<option value="'+s.id+'">'+escapeHtml(s.nombre)+'</option>';
    });
    window._cfgPlataformas = plataformas;
    var hPlat = '<div class="config-section"><h4>🌐 Plataformas</h4>' +
      '<div id="platList">';
    if (plataformas && plataformas.length > 0) {
      plataformas.forEach(function(p) {
        var nombreSeccion = '';
        if (p.seccionId) {
          var sec2 = (seccionesPlat||[]).find(function(s){ return String(s.id) === String(p.seccionId); });
          nombreSeccion = sec2 ? sec2.nombre : '';
        }
        var selOpts = '<option value="">Sin sección</option>';
        (seccionesPlat || []).forEach(function(s) {
          selOpts += '<option value="'+s.id+'"'+(String(s.id)===String(p.seccionId)?' selected':'')+'>'+escapeHtml(s.nombre)+'</option>';
        });
        var numCampos = (p.camposAdicionales && p.camposAdicionales.length) ? p.camposAdicionales.length : 0;
        var infoCampos = numCampos ? ' · 📝 '+numCampos+' campo'+(numCampos!==1?'s':'')+' adicional'+(numCampos!==1?'es':'') : '';
        hPlat += '<div class="sol-card" style="margin-bottom:8px;"><div class="sol-info"><h4>'+escapeHtml(p.nombre)+'</h4><p>'+escapeHtml(p.descripcion||'')+(nombreSeccion?' · 📂 '+escapeHtml(nombreSeccion):'')+infoCampos+'</p></div>' +
          '<select class="form-input" style="max-width:160px;font-size:0.8em;padding:4px 8px;" onchange="cambiarSeccionPlat(\''+p.id+'\',this.value,\''+escapeHtml(p.nombre).replace(/'/g,"")+'\',\''+escapeHtml(p.descripcion||'').replace(/'/g,"")+'\')">'+selOpts+'</select>' +
          '<span class="badge '+(p.estado==='Activo'?'badge-success':'badge-danger')+'">'+p.estado+'</span>' +
          '<button class="btn btn-sm btn-primary" onclick="editPlataforma(\''+p.id+'\')" data-tooltip="Editar / campos">✏️</button>' +
          '<button class="btn btn-sm btn-danger" onclick="delPlataforma(\''+p.id+'\')">🗑️</button></div>';
      });
    } else {
      hPlat += '<p style="font-size:0.85em;color:var(--text-light);">No hay plataformas registradas.</p>';
    }
    hPlat += '</div><div class="form-grid" style="margin-top:10px;">' +
      '<div class="form-group"><label>Nombre</label><input type="text" class="form-input" id="newPlatNombre"></div>' +
      '<div class="form-group"><label>Descripción</label><input type="text" class="form-input" id="newPlatDesc"></div>' +
      '<div class="form-group"><label>Sección</label><select class="form-input" id="newPlatSeccion">'+seccionOpts+'</select></div>' +
      '<div class="form-group full-width"><label>Campos adicionales a solicitar <small style="font-weight:normal;color:var(--text-light);">(uno por línea; se pedirán como obligatorios al solicitar acceso a esta plataforma)</small></label>' +
      '<textarea class="form-input" id="newPlatCampos" rows="3" placeholder="Ej.\nNúmero de licencia\nÁrea\nMotivo del acceso"></textarea></div>' +
      '</div><button class="btn btn-sm btn-primary" onclick="addPlataforma()" style="margin-top:5px;">+ Agregar Plataforma</button>' +
      '<div style="margin-top:14px;padding-top:12px;border-top:1px dashed var(--border);">' +
        '<button class="btn btn-sm btn-outline" onclick="limpiarAccesosDuplicados()">🧹 Eliminar accesos de plataformas duplicados</button>' +
        '<p style="font-size:0.75em;color:var(--text-light);margin-top:5px;">Revisa la hoja de accesos y elimina las plataformas asignadas más de una vez al mismo correo (conserva una).</p>' +
      '</div></div>';
    sec.plataformas = hPlat;

    // Tipos de Equipos
    var hTipo = '<div class="config-section"><h4>💻 Tipos de Equipos</h4>' +
      '<div id="eqTypeList">';
    if (tiposEquipos && tiposEquipos.length > 0) {
      tiposEquipos.forEach(function(t) {
        hTipo += '<div class="sol-card" style="margin-bottom:8px;"><div class="sol-info"><h4>'+escapeHtml(t.nombre)+'</h4><p>'+escapeHtml(t.descripcion||'')+'</p></div>' +
          '<span class="badge '+(t.estado==='Activo'?'badge-success':'badge-danger')+'">'+t.estado+'</span>' +
          '<button class="btn btn-sm btn-danger" onclick="delTipoEquipo(\''+t.id+'\')">🗑️</button></div>';
      });
    } else {
      hTipo += '<p style="font-size:0.85em;color:var(--text-light);">No hay tipos de equipos registrados.</p>';
    }
    hTipo += '</div><div class="form-grid" style="margin-top:10px;">' +
      '<div class="form-group"><label>Nombre</label><input type="text" class="form-input" id="newEqTipoNombre"></div>' +
      '<div class="form-group"><label>Descripción</label><input type="text" class="form-input" id="newEqTipoDesc"></div>' +
      '</div><button class="btn btn-sm btn-primary" onclick="addTipoEquipo()" style="margin-top:5px;">+ Agregar Tipo</button></div>';
    sec.tipos = hTipo;

    // Plataformas de Soporte Técnico
    var hSop = '<div class="config-section"><h4>🌐 Plataformas de Soporte Técnico</h4>' +
      '<p style="font-size:0.8em;color:var(--text-light);margin-bottom:8px;">Estas plataformas aparecerán en <strong>Soporte Técnico → Soporte en Plataformas</strong> para que los usuarios soliciten atención.</p>' +
      '<div id="platSopList">';
    if (plataformasSoporte && plataformasSoporte.length > 0) {
      plataformasSoporte.forEach(function(p) {
        hSop += '<div class="sol-card" style="margin-bottom:8px;"><div class="sol-info"><h4>'+escapeHtml(p.nombre)+'</h4><p>'+escapeHtml(p.descripcion||'')+'</p></div>' +
          '<span class="badge badge-success">Activo</span>' +
          '<button class="btn btn-sm btn-danger" onclick="delPlataformaSoporte(\''+p.id+'\')">🗑️</button></div>';
      });
    } else {
      hSop += '<p style="font-size:0.85em;color:var(--text-light);">No hay plataformas de soporte registradas.</p>';
    }
    hSop += '</div><div class="form-grid" style="margin-top:10px;">' +
      '<div class="form-group"><label>Nombre</label><input type="text" class="form-input" id="newPlatSopNombre" placeholder="Ej: ERP, CRM, Correo Web"></div>' +
      '<div class="form-group"><label>Descripción</label><input type="text" class="form-input" id="newPlatSopDesc" placeholder="Descripción (opcional)"></div>' +
      '</div><button class="btn btn-sm btn-primary" onclick="addPlataformaSoporte()" style="margin-top:5px;">+ Agregar Plataforma de Soporte</button></div>';
    sec.soporte = hSop;

    // --- Ensamblar solo la sub-sección solicitada ---
    var contenido = sec[seccion] || sec.empresa;

    var botones = '<div style="display:flex;gap:10px;margin-top:20px;flex-wrap:wrap;">' +
      '<button class="btn btn-primary" onclick="saveConfigSeccion(\''+seccion+'\')">💾 Guardar Configuración</button>';
    if (currentUser.rol === 'Administrador' && seccion === 'empresa') {
      botones += '<button class="btn btn-danger" onclick="borrarTodo()">⚠️ Borrar Todos los Datos</button>';
    }
    botones += '</div>';

    page.innerHTML = contenido + botones;
    
    // Cargar vista previa del logo de forma asíncrona (sin bloquear la carga)
    if (config.LogotipoURL === 'HAS_LOGO' && (!logoLocal || logoLocal.indexOf('data:') !== 0)) {
      google.script.run.withSuccessHandler(function(logo) {
        if (logo && logo.indexOf('data:') === 0) {
          currentConfig.LogotipoURL = logo;
          var previewDiv = document.getElementById('logoPreviewConfig');
          if (previewDiv) {
            previewDiv.innerHTML = '<img src="'+logo+'" style="max-height:50px;margin-top:10px;">';
          }
        }
      }).withFailureHandler(function(){}).obtenerLogoEmpresa();
    }
  });
}

function uploadLogo(input) {
  const file = input.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function(e) {
    showLoading('Guardando logotipo...');
    google.script.run.withSuccessHandler(function(r) {
      hideLoading();
      showToast('Logotipo guardado','success');
      currentConfig.LogotipoURL = e.target.result;
      const sidebarLogo = document.getElementById('sidebarLogo');
      sidebarLogo.innerHTML = '<img src="'+e.target.result+'" alt="Logo">';
    }).withFailureHandler(function(err) {
      hideLoading(); showToast('Error: '+err.message,'error');
    }).guardarLogotipo(e.target.result);
  };
  reader.readAsDataURL(file);
}

// Helper: lee el valor .trim() de un input si existe
function _cfgVal(id) {
  var el = document.getElementById(id);
  return el ? el.value.trim() : undefined;
}

// Guarda únicamente los campos de configuración de la sub-sección indicada.
// Las sub-secciones de listas (secciones, plataformas, tipos, soporte) guardan
// sus cambios al agregar/eliminar, por lo que aquí solo se informa.
function saveConfigSeccion(seccion) {
  seccion = seccion || window._cfgSeccionActual || 'empresa';
  var configs = {};

  if (seccion === 'empresa') {
    configs.NombreEmpresa = _cfgVal('cfgNombre') || '';
    var _nomSis = _cfgVal('cfgNombreSistema');
    if (_nomSis !== undefined) configs.NombreSistema = _nomSis || 'Sistema de Solicitudes';
    configs.RUC = _cfgVal('cfgRUC') || '';
    configs.CorreoEmpresa = _cfgVal('cfgCorreo') || '';
    configs.DireccionEmpresa = _cfgVal('cfgDireccion') || '';
    configs.LinkAccesoCorreo = _cfgVal('cfgLinkCorreo') || '';
    var _linkSis = _cfgVal('cfgLinkSistema');
    if (_linkSis !== undefined) configs.LinkAccesoSistema = _linkSis;
    var _linkQR = _cfgVal('cfgLinkVisorQR');
    if (_linkQR !== undefined) configs.LinkVisorQR = _linkQR;
  } else if (seccion === 'colores') {
    var cf = document.getElementById('cfgColorFondo');
    if (cf) { configs.ColorFondoLogin = cf.value; configs.ColorFondoPrincipal = cf.value; }
    var cp = document.getElementById('cfgColorPDF'); if (cp) configs.ColorPDF = cp.value;
    var cp2 = document.getElementById('cfgColorPDF2'); if (cp2) configs.ColorSecundarioPDF = cp2.value;
  } else if (seccion === 'login') {
    var reg = document.getElementById('cfgRegistroActivo');
    configs.RegistroActivo = (reg && reg.checked) ? 'Si' : 'No';
    configs.LinkDescargaApp = (_cfgVal('cfgLinkDescargaApp') || '').trim();
  } else if (seccion === 'correos') {
    configs.CorreosNotificacionCredenciales = _cfgVal('cfgCorreoCred') || '';
    configs.CorreosNotificacionEquipos = _cfgVal('cfgCorreoEq') || '';
    configs.CorreosNotificacionSoporte = _cfgVal('cfgCorreoSop') || '';
    configs.CorreosNotificacionVacaciones = _cfgVal('cfgCorreoVac') || '';
  } else {
    // Secciones de listas: ya se guardan al agregar/eliminar
    showToast('Los cambios de esta sección se guardan al instante al agregar o eliminar elementos.', 'info');
    return;
  }

  showLoading('Guardando configuración...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading();
    if (r.success) {
      showToast('Configuración guardada correctamente', 'success');
      for (var key in configs) { currentConfig[key] = configs[key]; }
      applyTheme();
      if (configs.NombreEmpresa) {
        document.getElementById('sidebarEmpresa').textContent = configs.NombreEmpresa || 'Sistema';
      }
      // Recargar la sub-sección actual para mostrar los valores actualizados
      renderConfigSeccion(document.getElementById('pageContent'), seccion);
    } else {
      showToast(r.message || 'Error al guardar', 'error');
    }
  }).withFailureHandler(function(e) {
    hideLoading(); showToast('Error: '+e.message,'error');
  }).guardarConfiguracion(configs);
}

function addPlataforma() {
  const nombre = document.getElementById('newPlatNombre').value.trim();
  if (!nombre) return showToast('Ingrese un nombre','warning');
  showLoading('Guardando...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading(); showToast(r.message, r.success?'success':'error');
    if (r.success) renderConfigActual();
  }).guardarPlataforma({
    nombre: nombre,
    descripcion: document.getElementById('newPlatDesc').value.trim(),
    seccionId: document.getElementById('newPlatSeccion').value,
    camposAdicionales: (document.getElementById('newPlatCampos') ? document.getElementById('newPlatCampos').value : '')
  });
}

async function limpiarAccesosDuplicados() {
  if (!(await confirmSystem('Se revisará la hoja de accesos y se eliminarán las plataformas asignadas más de una vez al mismo correo (se conserva una). ¿Desea continuar?', {titulo:'Eliminar duplicados', textoConfirmar:'Eliminar'}))) return;
  showLoading('Buscando y eliminando duplicados...');
  google.script.run.withSuccessHandler(function(r){
    hideLoading();
    showToast((r && r.message) || 'Proceso finalizado', (r && r.success) ? 'success' : 'error');
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message, 'error'); }).limpiarAccesosPlataformasDuplicados();
}

function editPlataforma(id) {
  var p = (window._cfgPlataformas || []).find(function(x){ return String(x.id) === String(id); });
  if (!p) return showToast('Plataforma no encontrada', 'error');
  var seccionOpts = '<option value="">Sin sección</option>';
  (window._cfgSeccionesPlat || []).forEach(function(s){
    seccionOpts += '<option value="'+s.id+'"'+(String(s.id)===String(p.seccionId)?' selected':'')+'>'+escapeHtml(s.nombre)+'</option>';
  });
  var camposTxt = (p.camposAdicionales || []).join('\n');
  var html = '<div class="form-grid">' +
    '<div class="form-group"><label>Nombre <span class="required">*</span></label><input type="text" class="form-input" id="epNombre" value="'+escapeHtml(p.nombre||'')+'"></div>' +
    '<div class="form-group"><label>Sección</label><select class="form-input" id="epSeccion">'+seccionOpts+'</select></div>' +
    '<div class="form-group full-width"><label>Descripción</label><input type="text" class="form-input" id="epDesc" value="'+escapeHtml(p.descripcion||'')+'"></div>' +
    '<div class="form-group full-width"><label>Campos adicionales a solicitar <small style="font-weight:normal;color:var(--text-light);">(uno por línea; obligatorios al solicitar acceso)</small></label>' +
    '<textarea class="form-input" id="epCampos" rows="4" placeholder="Un campo por línea">'+escapeHtml(camposTxt)+'</textarea></div>' +
    '</div>' +
    '<input type="hidden" id="epId" value="'+escapeHtml(String(p.id))+'">' +
    '<div style="margin-top:14px;"><button class="btn btn-primary" onclick="submitPlataformaEdit()">💾 Guardar cambios</button></div>';
  showModal('Editar plataforma', html);
}

function submitPlataformaEdit() {
  var nombre = document.getElementById('epNombre').value.trim();
  if (!nombre) return showToast('Ingrese el nombre', 'warning');
  showLoading('Guardando...');
  google.script.run.withSuccessHandler(function(r){
    hideLoading();
    if (r && r.success) { showToast('Plataforma actualizada', 'success'); closeModal(); renderConfigActual(); }
    else showToast((r && r.message) || 'Error', 'error');
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message, 'error'); }).guardarPlataforma({
    id: document.getElementById('epId').value,
    nombre: nombre,
    descripcion: document.getElementById('epDesc').value.trim(),
    seccionId: document.getElementById('epSeccion').value,
    estado: 'Activo',
    camposAdicionales: document.getElementById('epCampos').value
  });
}

function cambiarSeccionPlat(id, seccionId, nombre, descripcion) {
  showLoading('Actualizando...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading(); showToast('Sección actualizada','success');
    if (r.success) renderConfigActual();
  }).withFailureHandler(function(e) {
    hideLoading(); showToast('Error: '+e.message,'error');
  }).guardarPlataforma({id: id, nombre: nombre, descripcion: descripcion, estado: 'Activo', seccionId: seccionId});
}

function addSeccionPlat() {
  const nombre = document.getElementById('newSeccionNombre').value.trim();
  if (!nombre) return showToast('Ingrese un nombre para la sección','warning');
  var orden = document.getElementById('newSeccionOrden').value.trim();
  showLoading('Guardando...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading(); showToast(r.message, r.success?'success':'error');
    if (r.success) renderConfigActual();
  }).withFailureHandler(function(e) {
    hideLoading(); showToast('Error: '+e.message,'error');
  }).guardarSeccionPlataforma({nombre: nombre, orden: orden !== '' ? parseInt(orden) : undefined});
}

async function delSeccionPlat(id) {
  if (!(await confirmSystem('¿Eliminar esta sección? Las plataformas asignadas quedarán sin sección.'))) return;
  showLoading('Eliminando...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading(); showToast('Sección eliminada','success');
    renderConfigActual();
  }).withFailureHandler(function(e) {
    hideLoading(); showToast('Error: '+e.message,'error');
  }).eliminarSeccionPlataforma(id);
}

async function delPlataforma(id) {
  if (!(await confirmSystem('¿Eliminar esta plataforma?'))) return;
  google.script.run.withSuccessHandler(function(r) {
    showToast('Plataforma eliminada','success');
    renderConfigActual();
  }).eliminarPlataforma(id);
}

function addTipoEquipo() {
  const nombre = document.getElementById('newEqTipoNombre').value.trim();
  if (!nombre) return showToast('Ingrese un nombre','warning');
  showLoading('Guardando...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading(); showToast(r.message, r.success?'success':'error');
    if (r.success) renderConfigActual();
  }).guardarTipoEquipo({nombre: nombre, descripcion: document.getElementById('newEqTipoDesc').value.trim()});
}

async function delTipoEquipo(id) {
  if (!(await confirmSystem('¿Eliminar este tipo de equipo?'))) return;
  google.script.run.withSuccessHandler(function(r) {
    showToast('Tipo de equipo eliminado','success');
    renderConfigActual();
  }).eliminarTipoEquipo(id);
}

function addPlataformaSoporte() {
  const nombre = document.getElementById('newPlatSopNombre').value.trim();
  if (!nombre) return showToast('Ingrese un nombre','warning');
  showLoading('Guardando...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading(); showToast(r.message, r.success?'success':'error');
    if (r.success) renderConfigActual();
  }).withFailureHandler(function(e){
    hideLoading(); showToast('Error: '+e.message,'error');
  }).guardarPlataformaSoporte({
    nombre: nombre,
    descripcion: document.getElementById('newPlatSopDesc').value.trim()
  });
}

async function delPlataformaSoporte(id) {
  if (!(await confirmSystem('¿Eliminar esta plataforma de soporte?'))) return;
  google.script.run.withSuccessHandler(function(r) {
    showToast('Plataforma de soporte eliminada','success');
    renderConfigActual();
  }).eliminarPlataformaSoporte(id);
}

async function borrarTodo() {
  if (!(await confirmSystem('⚠️ ¿ESTÁ SEGURO? Esta acción eliminará TODOS los datos del sistema.'))) return;
  if (!(await confirmSystem('Esta acción es IRREVERSIBLE. ¿Desea continuar?'))) return;
  showLoading('Borrando datos...');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading(); showToast(r.message, r.success?'success':'error');
    if (r.success) logout();
  }).borrarTodosDatos(currentUser.id);
}

// ===== MODAL =====
var _modalCloseTimer = null;

function showModal(title, content) {
  RPC.modal();
  const modal = document.getElementById('modalOverlay');
  if (_modalCloseTimer) { clearTimeout(_modalCloseTimer); _modalCloseTimer = null; }
  var yaVisible = !modal.classList.contains('hidden') && !modal.classList.contains('closing');
  modal.classList.remove('closing');
  document.getElementById('modalTitle').textContent = title;
  var body = document.getElementById('modalBody');
  body.innerHTML = content;
  body.scrollTop = 0;
  if (!yaVisible) {
    // Reinicia la animación de entrada
    var box = modal.querySelector('.modal');
    modal.classList.add('hidden');
    void modal.offsetWidth;
    if (box) { box.style.animation = 'none'; void box.offsetWidth; box.style.animation = ''; }
  }
  modal.classList.remove('hidden');
}

function closeModal() {
  RPC.modal();
  const modal = document.getElementById('modalOverlay');
  if (modal.classList.contains('hidden') || modal.classList.contains('closing')) return;
  modal.classList.add('closing');
  _modalCloseTimer = setTimeout(function(){
    modal.classList.add('hidden');
    modal.classList.remove('closing');
    _modalCloseTimer = null;
  }, 190);
}

// Diálogo de confirmación del propio sistema (reemplaza a confirm() nativo,
// que en Apps Script muestra "script.googleusercontent.com"). Devuelve una
// promesa que resuelve true/false. Se apila sobre cualquier modal abierto.
function confirmSystem(mensaje, opciones) {
  opciones = opciones || {};
  return new Promise(function(resolve){
    var peligro = !!opciones.peligro;
    var icono = opciones.icono || (peligro ? '⚠️' : '❓');
    var titulo = opciones.titulo || 'Confirmación';
    var txtOk = opciones.textoConfirmar || 'Aceptar';
    var txtCancel = opciones.textoCancelar || 'Cancelar';

    var ov = document.createElement('div');
    ov.className = 'modal-overlay';
    ov.style.zIndex = '2000';

    var modal = document.createElement('div');
    modal.className = 'modal';
    modal.style.maxWidth = '440px';
    modal.innerHTML =
      '<div class="modal-header"><h3>' + icono + ' ' + escapeHtml(titulo) + '</h3></div>' +
      '<div class="modal-body"><p style="font-size:0.92em;line-height:1.6;color:var(--text);white-space:pre-wrap;word-break:break-word;"></p></div>' +
      '<div class="modal-footer">' +
        '<button class="btn btn-outline" data-role="cancel">' + escapeHtml(txtCancel) + '</button>' +
        '<button class="btn ' + (peligro ? 'btn-danger' : 'btn-primary') + '" data-role="ok">' + escapeHtml(txtOk) + '</button>' +
      '</div>';
    modal.querySelector('.modal-body p').textContent = mensaje;
    ov.appendChild(modal);
    document.body.appendChild(ov);

    function cerrar(val){
      document.removeEventListener('keydown', onKey);
      ov.classList.add('closing');
      setTimeout(function(){ if (ov.parentNode) ov.parentNode.removeChild(ov); }, 190);
      resolve(val);
    }
    function onKey(e){
      if (e.key === 'Escape') cerrar(false);
      else if (e.key === 'Enter') cerrar(true);
    }
    modal.querySelector('[data-role="ok"]').addEventListener('click', function(){ cerrar(true); });
    modal.querySelector('[data-role="cancel"]').addEventListener('click', function(){ cerrar(false); });
    ov.addEventListener('click', function(e){ if (e.target === ov) cerrar(false); });
    document.addEventListener('keydown', onKey);
    setTimeout(function(){ var b = modal.querySelector('[data-role="ok"]'); if (b) b.focus(); }, 50);
  });
}

function showChangePasswordModal() {
  const html = '<div class="form-group"><label>Contraseña Actual</label><input type="password" class="form-input" id="cpCurrent"></div>' +
    '<div class="form-group"><label>Nueva Contraseña</label><input type="password" class="form-input" id="cpNew"></div>' +
    '<div class="form-group"><label>Confirmar Nueva Contraseña</label><input type="password" class="form-input" id="cpConfirm"></div>' +
    '<button class="btn btn-primary" onclick="doChangePassword()" style="margin-top:10px;">🔒 Cambiar Contraseña</button>';
  showModal('Cambiar Contraseña', html);
}

// ===== AUTO UPDATE =====
function startAutoUpdate() {
  if (updateInterval) clearInterval(updateInterval);
  // Cada 30 s, solo con la pestaña visible (no compite con la carga de pantallas)
  updateInterval = setInterval(function(){ if (!document.hidden) updateBadges(); }, 30000);
  // El primer conteo se hace después de mostrar el Dashboard
  setTimeout(updateBadges, 1800);
}
document.addEventListener('visibilitychange', function(){
  if (!document.hidden && currentUser && updateInterval) updateBadges();
});

function updateBadges() {
  if (!currentUser) return;
  google.script.run.withSuccessHandler(function(r) {
    if (!r) return;
    
    // Campana de la cabecera
    var hb = document.getElementById('badge-header-notif');
    if (hb) {
      var nn = Number(r.notificacionesNoLeidas) || 0;
      hb.textContent = nn > 99 ? '99+' : String(nn);
      hb.classList.toggle('hidden', nn <= 0);
    }

    // Notificaciones badge
    var notifBadge = document.getElementById('badge-notificaciones');
    if (notifBadge) {
      if (r.notificacionesNoLeidas > 0) {
        notifBadge.textContent = r.notificacionesNoLeidas;
        notifBadge.classList.remove('hidden');
      } else {
        notifBadge.textContent = '0';
        notifBadge.classList.add('hidden');
      }
    }
    
    // Mensajes badge
    var msgBadge = document.getElementById('badge-mensajes');
    if (msgBadge) {
      if (r.mensajesNoLeidos > 0) {
        msgBadge.textContent = r.mensajesNoLeidos;
        msgBadge.classList.remove('hidden');
      } else {
        msgBadge.textContent = '0';
        msgBadge.classList.add('hidden');
      }
    }
    
    // Contadores por función: definir TODAS las funciones posibles
    var funcMap = {
      'SolicitudCredenciales':'credenciales',
      'SolicitudEquipos':'equipos',
      'SolicitudSoporte':'soporte',
      'BuzonSolicitudes':'buzon',
      'Consultas':'consultas',
      'Usuarios':'usuarios',
      'Configuraciones':'configuraciones'
    };
    var contadores = r.contadores || {};
    
    // Recorrer TODAS las funciones del mapa
    for (var func in funcMap) {
      var badgeId = funcMap[func];
      var badge = document.getElementById('badge-' + badgeId);
      if (badge) {
        // Ocultar badge de Credenciales si el usuario no tiene permiso de registrar
        if (func === 'SolicitudCredenciales' && !hasAction('registrar')) {
          badge.textContent = '0';
          badge.classList.add('hidden');
          continue;
        }
        var count = contadores[func] || 0;
        if (count > 0) {
          badge.textContent = count;
          badge.classList.remove('hidden');
        } else {
          badge.textContent = '0';
          badge.classList.add('hidden');
        }
      }
    }
    
  }).withFailureHandler(function(e) {
    // Silenciar errores de actualización automática
  }).verificarActualizaciones(currentUser.usuario, currentUser.funcionesAcceso);
}

// ===== ENTER KEY =====
document.addEventListener('keydown', function(e) {
  if (e.key !== 'Enter') return;
  // En textareas, Enter debe insertar un salto de línea (no accionar nada)
  if (e.target && (e.target.tagName === 'TEXTAREA' || e.target.isContentEditable)) return;
  // Solo iniciar sesión con Enter cuando la pantalla de login está visible
  var loginCont = document.getElementById('loginContainer');
  var appCont = document.getElementById('appContainer');
  var loginVisible = loginCont && !loginCont.classList.contains('hidden');
  var appVisible = appCont && !appCont.classList.contains('hidden');
  if (loginVisible && !appVisible) {
    const loginForm = document.getElementById('form-login');
    if (loginForm && !loginForm.classList.contains('hidden')) {
      doLogin();
    }
  }
});

// ===== MODAL CLOSE ON OVERLAY =====
document.addEventListener('click', function(e) {
  if (e.target.id === 'modalOverlay') closeModal();
});

// ===== EFECTO ONDA (RIPPLE) EN BOTONES =====
document.addEventListener('click', function(e) {
  var btn = e.target.closest ? e.target.closest('.btn') : null;
  if (!btn || btn.disabled) return;
  var rect = btn.getBoundingClientRect();
  var size = Math.max(rect.width, rect.height);
  var ripple = document.createElement('span');
  ripple.className = 'ripple';
  ripple.style.width = ripple.style.height = size + 'px';
  ripple.style.left = (e.clientX - rect.left - size / 2) + 'px';
  ripple.style.top = (e.clientY - rect.top - size / 2) + 'px';
  btn.appendChild(ripple);
  setTimeout(function() { if (ripple.parentNode) ripple.parentNode.removeChild(ripple); }, 600);
});

// =====================================================
// ============  MÓDULO: PROGRAMACIÓN (CLIENT)  ========
// =====================================================

var PROG_MAX_MB = 35; // límite práctico de subida directa a Drive

function renderProgramacion(page) {
  var html = '<div class="sub-nav">' +
    '<button class="sub-nav-btn" onclick="showProgTab(\'programas\',this)">💾 Programas (Drive)</button>' +
    '<button class="sub-nav-btn" onclick="showProgTab(\'ips\',this)">🔑 IP y Claves</button>' +
    '<button class="sub-nav-btn" onclick="showProgTab(\'web\',this)">🌐 Direcciones Web</button>' +
    '</div><div id="progContent"></div>';
  page.innerHTML = html;
  var first = page.querySelector('.sub-nav-btn');
  if (first) first.click();
}

function showProgTab(tab, el) {
  document.querySelectorAll('#pageContent .sub-nav-btn').forEach(function(b){ b.classList.remove('active'); });
  if (!el) {
    document.querySelectorAll('#pageContent .sub-nav-btn').forEach(function(b){
      var oc = b.getAttribute('onclick') || '';
      if (oc.indexOf("'" + tab + "'") !== -1) el = b;
    });
  }
  if (el) el.classList.add('active');
  var c = document.getElementById('progContent');
  switch(tab) {
    case 'programas': renderProgProgramas(c); break;
    case 'ips': renderProgIPs(c); break;
    case 'web': renderProgWeb(c); break;
  }
}

// ================= UTILIDADES COMPARTIDAS =================
function progCopiar(texto, etiqueta) {
  if (!texto) return;
  try {
    var ta = document.createElement('textarea');
    ta.value = texto;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.focus(); ta.select();
    var ok = document.execCommand('copy');
    document.body.removeChild(ta);
    if (ok) { showToast((etiqueta||'Texto') + ' copiado', 'success'); return; }
  } catch(e) {}
  if (navigator.clipboard) {
    navigator.clipboard.writeText(texto).then(function(){
      showToast((etiqueta||'Texto') + ' copiado', 'success');
    }, function(){ showToast('No se pudo copiar', 'warning'); });
  } else {
    showToast('No se pudo copiar', 'warning');
  }
}

// Normaliza una dirección para usarla como enlace: respeta cualquier
// esquema ya indicado (http, https, ftp, ssh, rdp, etc.) y, si no hay
// ninguno, asume web segura (https://).
function progNormalizarURL(v) {
  v = String(v || '').trim();
  if (!v) return '';
  if (/^[a-z][a-z0-9+.\-]*:\/\//i.test(v)) return v;
  return 'https://' + v;
}

function progAbrirURL(url) {
  url = progNormalizarURL(url);
  if (!url) return;
  window.open(url, '_blank');
}

// Alterna la visibilidad de una clave enmascarada
function progToggleClave(btn) {
  var span = btn.previousElementSibling;
  if (!span) return;
  var real = span.getAttribute('data-real') || '';
  if (span.getAttribute('data-shown') === '1') {
    span.textContent = real ? '••••••••' : '—';
    span.setAttribute('data-shown', '0');
    btn.textContent = '👁️';
  } else {
    span.textContent = real || '—';
    span.setAttribute('data-shown', '1');
    btn.textContent = '🙈';
  }
}

function progClaveCell(clave) {
  if (!clave) return '<span style="color:var(--text-light);">—</span>';
  var safe = escapeHtml(clave);
  return '<span class="prog-clave" data-real="'+safe+'" data-shown="0">••••••••</span>' +
    '<button class="btn btn-sm btn-outline" style="padding:2px 6px;margin-left:4px;" onclick="progToggleClave(this)" data-tooltip="Mostrar/ocultar">👁️</button>' +
    '<button class="btn btn-sm btn-outline" style="padding:2px 6px;margin-left:2px;" onclick="progCopiar(\''+safe.replace(/'/g,"\\'")+'\',\'Clave\')" data-tooltip="Copiar clave">📋</button>';
}

/* =====================  TAB 1: PROGRAMAS (DRIVE)  ===================== */
function renderProgProgramas(container) {
  container.innerHTML =
    '<div class="card"><div class="card-header"><h3>💾 Programas en Drive</h3>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
        '<button class="btn btn-sm btn-primary" onclick="showProgNuevoPrograma()">⬆️ Subir programa</button>' +
        '<button class="btn btn-sm btn-outline" onclick="showProgNuevoEnlace()">🔗 Registrar enlace</button>' +
      '</div></div>' +
    '<div class="card-body">' +
    '<div class="filter-bar" style="flex-wrap:wrap;gap:8px;">' +
      '<input type="text" class="form-input" id="progFTexto" placeholder="Buscar por nombre, descripción, categoría..." style="min-width:260px;flex:1;" oninput="cargarProgProgramas()">' +
      '<select class="form-input" id="progFCategoria" onchange="cargarProgProgramas()" style="min-width:180px;"><option value="">Todas las categorías</option></select>' +
    '</div>' +
    '<div id="progProgramasList"><div class="empty-state"><div class="loader loader-dark"></div></div></div>' +
    '</div></div>';

  google.script.run.withSuccessHandler(function(cats){
    var sel = document.getElementById('progFCategoria');
    if (sel && cats) cats.forEach(function(c){ sel.innerHTML += '<option value="'+escapeHtml(c)+'">'+escapeHtml(c)+'</option>'; });
  }).obtenerCategoriasProgramas();

  cargarProgProgramas();
}

function cargarProgProgramas() {
  var txt = document.getElementById('progFTexto');
  var cat = document.getElementById('progFCategoria');
  var filtros = { texto: txt ? txt.value : '', categoria: cat ? cat.value : '' };
  rpcLista(); google.script.run.withSuccessHandler(function(items){
    var cont = document.getElementById('progProgramasList');
    if (!cont) return;
    window._progProgramas = items || [];
    if (!items || items.length === 0) {
      cont.innerHTML = '<div class="empty-state"><div class="empty-icon">💾</div><p>No hay programas registrados.</p></div>';
      return;
    }
    var html = '<p style="font-size:0.82em;color:var(--text-light);margin-bottom:10px;">'+items.length+' programa(s)</p>' +
      '<div class="table-container"><table class="data-table"><thead><tr>' +
      '<th>Nombre</th><th>Categoría</th><th>Tipo</th><th>Tamaño</th><th>Registrado</th><th>Acciones</th>' +
      '</tr></thead><tbody>';
    items.forEach(function(it){
      var tipoBadge = it.tipo === 'enlace'
        ? '<span class="badge badge-info">🔗 Enlace</span>'
        : '<span class="badge badge-primary">📦 Archivo</span>';
      var tam = it.tamano ? progFormatBytes(it.tamano) : '—';
      html += '<tr>' +
        '<td><strong>'+escapeHtml(it.nombre)+'</strong>'+(it.descripcion?'<br><span style="font-size:0.8em;color:var(--text-light);">'+escapeHtml(it.descripcion)+'</span>':'')+'</td>' +
        '<td>'+escapeHtml(it.categoria||'—')+'</td>' +
        '<td>'+tipoBadge+'</td>' +
        '<td>'+tam+'</td>' +
        '<td>'+escapeHtml(it.fechaRegistro||'—')+'</td>' +
        '<td style="white-space:nowrap;">'+ progProgramaAcciones(it) +'</td>' +
        '</tr>';
    });
    html += '</tbody></table></div>';
    cont.innerHTML = html;
  }).withFailureHandler(function(e){
    var cont = document.getElementById('progProgramasList');
    if (cont) cont.innerHTML = '<div class="empty-state"><div class="empty-icon">⚠️</div><p>Error: '+e.message+'</p></div>';
  }).obtenerProgramasDrive(filtros);
}

function progProgramaAcciones(it) {
  var btns = '';
  if (it.tipo === 'enlace') {
    btns += '<button class="btn btn-sm btn-success" onclick="progAbrirURL(this.getAttribute(\'data-url\'))" data-url="'+escapeHtml(it.fileURL)+'" data-tooltip="Abrir enlace">🔗 Abrir</button> ';
  } else {
    btns += '<button class="btn btn-sm btn-success" onclick="descargarPrograma(\''+it.id+'\')" data-tooltip="Descargar">⬇️ Descargar</button> ';
  }
  btns += '<button class="btn btn-sm btn-primary" onclick="editProgPrograma(\''+it.id+'\')" data-tooltip="Editar">✏️</button> ';
  if (hasAction('eliminar') || (currentUser && currentUser.rol === 'Administrador')) {
    btns += '<button class="btn btn-sm btn-danger" onclick="delProgPrograma(\''+it.id+'\')" data-tooltip="Eliminar">🗑️</button>';
  }
  return btns;
}

function progFormatBytes(v) {
  var n = parseInt(v, 10);
  if (isNaN(n) || n <= 0) return '—';
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n/1024).toFixed(1) + ' KB';
  if (n < 1073741824) return (n/1048576).toFixed(1) + ' MB';
  return (n/1073741824).toFixed(2) + ' GB';
}

// ----- Modal: subir archivo -----
function showProgNuevoPrograma() {
  var html = '<div class="form-grid">' +
    '<div class="form-group"><label>Nombre del programa <span class="required">*</span></label><input type="text" class="form-input" id="progNombre" placeholder="Ej. Instalador AnyDesk"></div>' +
    '<div class="form-group"><label>Categoría</label><input type="text" class="form-input" id="progCategoria" placeholder="Ej. Utilidades, Drivers, Setup" list="progCatList"></div>' +
    '<div class="form-group full-width"><label>Descripción</label><textarea class="form-input" id="progDescripcion" rows="2" placeholder="Descripción o notas del programa"></textarea></div>' +
    '<div class="form-group full-width"><label>Archivo <span class="required">*</span></label>' +
      '<input type="file" class="form-input" id="progArchivo" onchange="progValidarArchivo(this)">' +
      '<small style="color:var(--text-light);">Se guardará en la carpeta de Drive del sistema. Máx. recomendado: '+PROG_MAX_MB+' MB. Para archivos mayores use "Registrar enlace".</small>' +
      '<div id="progArchivoInfo" style="margin-top:6px;font-size:0.85em;"></div>' +
    '</div>' +
    '</div>' +
    '<div style="margin-top:14px;"><button class="btn btn-primary" onclick="submitProgPrograma()" id="progBtnSubir">⬆️ Subir a Drive</button></div>' +
    progDatalistCategorias();
  showModal('Subir programa a Drive', html);
}

// ----- Modal: registrar enlace -----
function showProgNuevoEnlace() {
  var html = '<div class="form-grid">' +
    '<div class="form-group"><label>Nombre <span class="required">*</span></label><input type="text" class="form-input" id="progEnlNombre" placeholder="Ej. Repositorio del sistema"></div>' +
    '<div class="form-group"><label>Categoría</label><input type="text" class="form-input" id="progEnlCategoria" placeholder="Ej. Repos, Descargas" list="progCatList"></div>' +
    '<div class="form-group full-width"><label>Enlace / URL <span class="required">*</span></label><input type="text" class="form-input" id="progEnlURL" placeholder="https://drive.google.com/... o https://github.com/..."></div>' +
    '<div class="form-group full-width"><label>Descripción</label><textarea class="form-input" id="progEnlDescripcion" rows="2" placeholder="Descripción o notas"></textarea></div>' +
    '</div>' +
    '<div style="margin-top:14px;"><button class="btn btn-primary" onclick="submitProgEnlace()">🔗 Registrar enlace</button></div>' +
    progDatalistCategorias();
  showModal('Registrar enlace de programa', html);
}

function progDatalistCategorias() {
  var cats = [];
  (window._progProgramas || []).forEach(function(p){ if (p.categoria && cats.indexOf(p.categoria) === -1) cats.push(p.categoria); });
  var opts = cats.map(function(c){ return '<option value="'+escapeHtml(c)+'">'; }).join('');
  return '<datalist id="progCatList">'+opts+'</datalist>';
}

function progValidarArchivo(input) {
  var info = document.getElementById('progArchivoInfo');
  var f = input.files && input.files[0];
  if (!f) { if (info) info.innerHTML = ''; return; }
  var mb = f.size / 1048576;
  var color = mb > PROG_MAX_MB ? 'var(--danger)' : 'var(--success)';
  info.innerHTML = '<span style="color:'+color+';">📎 '+escapeHtml(f.name)+' · '+progFormatBytes(f.size)+'</span>';
  if (mb > PROG_MAX_MB) info.innerHTML += '<br><span style="color:var(--danger);">Supera el máximo recomendado. Considere registrar un enlace.</span>';
}

async function submitProgPrograma() {
  var nombre = document.getElementById('progNombre').value.trim();
  var input = document.getElementById('progArchivo');
  var f = input.files && input.files[0];
  if (!nombre) return showToast('Ingrese el nombre del programa', 'warning');
  if (!f) return showToast('Seleccione un archivo', 'warning');
  if (f.size / 1048576 > PROG_MAX_MB) {
    if (!(await confirmSystem('El archivo supera '+PROG_MAX_MB+' MB y la subida puede fallar. ¿Desea continuar de todos modos?'))) return;
  }
  var btn = document.getElementById('progBtnSubir');
  if (btn) btn.disabled = true;
  var reader = new FileReader();
  reader.onload = function(e) {
    var base64 = String(e.target.result).split(',')[1];
    var datos = {
      nombre: nombre,
      descripcion: document.getElementById('progDescripcion').value.trim(),
      categoria: document.getElementById('progCategoria').value.trim(),
      tipo: 'archivo',
      base64: base64,
      mimeType: f.type || 'application/octet-stream',
      nombreArchivo: f.name,
      tamano: f.size
    };
    showLoading('Subiendo a Drive...');
    google.script.run.withSuccessHandler(function(r){
      hideLoading();
      if (btn) btn.disabled = false;
      if (r && r.success) { showToast('Programa subido correctamente', 'success'); closeModal(); cargarProgProgramas(); }
      else showToast((r && r.message) || 'Error al subir', 'error');
    }).withFailureHandler(function(err){
      hideLoading(); if (btn) btn.disabled = false; showToast('Error: '+err.message, 'error');
    }).subirProgramaDrive(datos, currentUser ? currentUser.usuario : '');
  };
  reader.onerror = function(){ if (btn) btn.disabled = false; showToast('No se pudo leer el archivo', 'error'); };
  reader.readAsDataURL(f);
}

function submitProgEnlace() {
  var nombre = document.getElementById('progEnlNombre').value.trim();
  var url = document.getElementById('progEnlURL').value.trim();
  if (!nombre) return showToast('Ingrese el nombre', 'warning');
  if (!url) return showToast('Ingrese el enlace/URL', 'warning');
  var datos = {
    nombre: nombre,
    descripcion: document.getElementById('progEnlDescripcion').value.trim(),
    categoria: document.getElementById('progEnlCategoria').value.trim(),
    tipo: 'enlace',
    fileURL: url
  };
  showLoading('Registrando enlace...');
  google.script.run.withSuccessHandler(function(r){
    hideLoading();
    if (r && r.success) { showToast('Enlace registrado', 'success'); closeModal(); cargarProgProgramas(); }
    else showToast((r && r.message) || 'Error', 'error');
  }).withFailureHandler(function(err){
    hideLoading(); showToast('Error: '+err.message, 'error');
  }).subirProgramaDrive(datos, currentUser ? currentUser.usuario : '');
}

function descargarPrograma(id) {
  showLoading('Preparando descarga...');
  google.script.run.withSuccessHandler(function(r){
    hideLoading();
    if (!r || !r.success) return showToast((r && r.message) || 'Error al descargar', 'error');
    var link = document.createElement('a');
    link.href = 'data:' + (r.mimeType || 'application/octet-stream') + ';base64,' + r.base64;
    link.download = r.nombreArchivo || 'programa';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast('Descarga iniciada', 'success');
  }).withFailureHandler(function(e){
    hideLoading(); showToast('Error: '+e.message, 'error');
  }).descargarProgramaDrive(id);
}

function editProgPrograma(id) {
  var it = (window._progProgramas || []).find(function(x){ return x.id === id; });
  if (!it) return showToast('Programa no encontrado', 'error');
  var esEnlace = it.tipo === 'enlace';
  var html = '<div class="form-grid">' +
    '<div class="form-group"><label>Nombre <span class="required">*</span></label><input type="text" class="form-input" id="progEdNombre" value="'+escapeHtml(it.nombre)+'"></div>' +
    '<div class="form-group"><label>Categoría</label><input type="text" class="form-input" id="progEdCategoria" value="'+escapeHtml(it.categoria)+'" list="progCatList"></div>' +
    (esEnlace ? '<div class="form-group full-width"><label>Enlace / URL</label><input type="text" class="form-input" id="progEdURL" value="'+escapeHtml(it.fileURL)+'"></div>' : '') +
    '<div class="form-group full-width"><label>Descripción</label><textarea class="form-input" id="progEdDescripcion" rows="2">'+escapeHtml(it.descripcion)+'</textarea></div>' +
    '</div>' +
    '<input type="hidden" id="progEdId" value="'+it.id+'"><input type="hidden" id="progEdTipo" value="'+it.tipo+'">' +
    '<div style="margin-top:14px;"><button class="btn btn-primary" onclick="submitProgProgramaEdit()">💾 Guardar cambios</button></div>' +
    progDatalistCategorias();
  showModal('Editar programa', html);
}

function submitProgProgramaEdit() {
  var datos = {
    id: document.getElementById('progEdId').value,
    nombre: document.getElementById('progEdNombre').value.trim(),
    categoria: document.getElementById('progEdCategoria').value.trim(),
    descripcion: document.getElementById('progEdDescripcion').value.trim()
  };
  var urlEl = document.getElementById('progEdURL');
  if (urlEl) datos.fileURL = urlEl.value.trim();
  if (!datos.nombre) return showToast('El nombre es obligatorio', 'warning');
  showLoading('Guardando...');
  google.script.run.withSuccessHandler(function(r){
    hideLoading();
    if (r && r.success) { showToast('Programa actualizado', 'success'); closeModal(); cargarProgProgramas(); }
    else showToast((r && r.message) || 'Error', 'error');
  }).withFailureHandler(function(e){
    hideLoading(); showToast('Error: '+e.message, 'error');
  }).actualizarProgramaDrive(datos);
}

async function delProgPrograma(id) {
  var it = (window._progProgramas || []).find(function(x){ return x.id === id; });
  var nom = it ? it.nombre : '';
  if (!(await confirmSystem('¿Eliminar el programa "'+nom+'"?' + (it && it.tipo==='archivo' ? ' El archivo se moverá a la papelera de Drive.' : '')))) return;
  showLoading('Eliminando...');
  google.script.run.withSuccessHandler(function(r){
    hideLoading();
    if (r && r.success) { showToast('Programa eliminado', 'success'); cargarProgProgramas(); }
    else showToast((r && r.message) || 'Error', 'error');
  }).withFailureHandler(function(e){
    hideLoading(); showToast('Error: '+e.message, 'error');
  }).eliminarProgramaDrive(id, currentUser ? currentUser.rol : '');
}

/* =====================  TAB 2: IP Y CLAVES  ===================== */
function renderProgIPs(container) {
  container.innerHTML =
    '<div class="card"><div class="card-header"><h3>🔑 Registro de IP y Claves</h3>' +
      '<button class="btn btn-sm btn-primary" onclick="showProgIPModal()">➕ Nuevo registro</button>' +
    '</div>' +
    '<div class="card-body">' +
    '<div class="filter-bar" style="flex-wrap:wrap;gap:8px;">' +
      '<input type="text" class="form-input" id="ipFTexto" placeholder="Buscar por nombre, IP, usuario..." style="min-width:260px;flex:1;" oninput="cargarProgIPs()">' +
      '<select class="form-input" id="ipFTipo" onchange="cargarProgIPs()" style="min-width:160px;"><option value="">Todos los tipos</option>' +
        '<option>RDP</option><option>SSH</option><option>FTP/SFTP</option><option>VPN</option><option>Base de Datos</option><option>Panel Web</option><option>Otro</option>' +
      '</select>' +
    '</div>' +
    '<div id="progIPsList"><div class="empty-state"><div class="loader loader-dark"></div></div></div>' +
    '</div></div>';
  cargarProgIPs();
}

function cargarProgIPs() {
  var txt = document.getElementById('ipFTexto');
  var tipo = document.getElementById('ipFTipo');
  var filtros = { texto: txt ? txt.value : '', tipoConexion: tipo ? tipo.value : '' };
  rpcLista(); google.script.run.withSuccessHandler(function(items){
    var cont = document.getElementById('progIPsList');
    if (!cont) return;
    window._progIPs = items || [];
    if (!items || items.length === 0) {
      cont.innerHTML = '<div class="empty-state"><div class="empty-icon">🔑</div><p>No hay registros de IP/claves.</p></div>';
      return;
    }
    var html = '<p style="font-size:0.82em;color:var(--text-light);margin-bottom:10px;">'+items.length+' registro(s)</p>' +
      '<div class="table-container"><table class="data-table"><thead><tr>' +
      '<th>Nombre</th><th>Tipo</th><th>Dirección</th><th>IP / Puerto</th><th>Usuario</th><th>Clave</th><th>Acciones</th>' +
      '</tr></thead><tbody>';
    items.forEach(function(it){
      var dirURL = it.direccion ? progNormalizarURL(it.direccion) : '';
      var dir = it.direccion ? '<a href="'+escapeHtml(dirURL)+'" target="_blank" rel="noopener noreferrer" class="prog-dir-link" title="Abrir '+escapeHtml(dirURL)+'">'+escapeHtml(it.direccion)+'</a> <button class="btn btn-sm btn-outline" style="padding:2px 6px;" onclick="progCopiar(this.getAttribute(\'data-v\'),\'Dirección\')" data-v="'+escapeHtml(it.direccion)+'" data-tooltip="Copiar">📋</button>' : '—';
      var usr = it.usuario ? '<span>'+escapeHtml(it.usuario)+'</span> <button class="btn btn-sm btn-outline" style="padding:2px 6px;" onclick="progCopiar(this.getAttribute(\'data-v\'),\'Usuario\')" data-v="'+escapeHtml(it.usuario)+'" data-tooltip="Copiar">📋</button>' : '—';
      html += '<tr>' +
        '<td><strong>'+escapeHtml(it.nombre)+'</strong>'+(it.descripcion?'<br><span style="font-size:0.8em;color:var(--text-light);">'+escapeHtml(it.descripcion)+'</span>':'')+'</td>' +
        '<td>'+(it.tipoConexion?'<span class="badge badge-primary">'+escapeHtml(it.tipoConexion)+'</span>':'—')+'</td>' +
        '<td>'+dir+'</td>' +
        '<td>'+escapeHtml(it.puerto||'—')+'</td>' +
        '<td>'+usr+'</td>' +
        '<td>'+progClaveCell(it.clave)+'</td>' +
        '<td style="white-space:nowrap;">' +
          '<button class="btn btn-sm btn-primary" onclick="editProgIP(\''+it.id+'\')" data-tooltip="Editar">✏️</button> ' +
          ((hasAction('eliminar') || (currentUser && currentUser.rol==='Administrador')) ? '<button class="btn btn-sm btn-danger" onclick="delProgIP(\''+it.id+'\')" data-tooltip="Eliminar">🗑️</button>' : '') +
        '</td></tr>';
    });
    html += '</tbody></table></div>';
    cont.innerHTML = html;
  }).withFailureHandler(function(e){
    var cont = document.getElementById('progIPsList');
    if (cont) cont.innerHTML = '<div class="empty-state"><div class="empty-icon">⚠️</div><p>Error: '+e.message+'</p></div>';
  }).obtenerIPsClaves(filtros);
}

function showProgIPModal(data) {
  var isEdit = !!data;
  var d = data || {};
  var tipos = ['RDP','SSH','FTP/SFTP','VPN','Base de Datos','Panel Web','Otro'];
  var opts = '<option value="">Seleccionar...</option>';
  tipos.forEach(function(t){ opts += '<option value="'+t+'" '+(d.tipoConexion===t?'selected':'')+'>'+t+'</option>'; });
  var html = '<div class="form-grid">' +
    '<div class="form-group"><label>Nombre / Referencia <span class="required">*</span></label><input type="text" class="form-input" id="ipNombre" value="'+escapeHtml(d.nombre||'')+'" placeholder="Ej. Servidor Producción"></div>' +
    '<div class="form-group"><label>Tipo de conexión</label><select class="form-input" id="ipTipo">'+opts+'</select></div>' +
    '<div class="form-group"><label>Dirección <span class="required">*</span></label><input type="text" class="form-input" id="ipDireccion" value="'+escapeHtml(d.direccion||'')+'" placeholder="Ej. 192.168.1.10 o host.com"></div>' +
    '<div class="form-group"><label>IP / Puerto</label><input type="text" class="form-input" id="ipPuerto" value="'+escapeHtml(d.puerto||'')+'" placeholder="Ej. 3389"></div>' +
    '<div class="form-group"><label>Usuario</label><input type="text" class="form-input" id="ipUsuario" value="'+escapeHtml(d.usuario||'')+'"></div>' +
    '<div class="form-group"><label>Clave</label><input type="text" class="form-input" id="ipClave" value="'+escapeHtml(d.clave||'')+'"></div>' +
    '<div class="form-group full-width"><label>Descripción / Notas</label><textarea class="form-input" id="ipDescripcion" rows="2">'+escapeHtml(d.descripcion||'')+'</textarea></div>' +
    '</div>' +
    '<input type="hidden" id="ipId" value="'+(d.id||'')+'">' +
    '<div style="margin-top:14px;"><button class="btn btn-primary" onclick="submitProgIP('+(isEdit?'true':'false')+')">'+(isEdit?'💾 Guardar cambios':'➕ Registrar')+'</button></div>';
  showModal((isEdit?'Editar':'Nuevo')+' registro de IP/Clave', html);
}

function submitProgIP(isEdit) {
  var datos = {
    id: document.getElementById('ipId').value,
    nombre: document.getElementById('ipNombre').value.trim(),
    tipoConexion: document.getElementById('ipTipo').value,
    direccion: document.getElementById('ipDireccion').value.trim(),
    puerto: document.getElementById('ipPuerto').value.trim(),
    usuario: document.getElementById('ipUsuario').value.trim(),
    clave: document.getElementById('ipClave').value,
    descripcion: document.getElementById('ipDescripcion').value.trim()
  };
  if (!datos.nombre) return showToast('Ingrese el nombre', 'warning');
  if (!datos.direccion) return showToast('Ingrese la dirección', 'warning');
  showLoading('Guardando...');
  var cb = function(r){
    hideLoading();
    if (r && r.success) { showToast('Registro guardado', 'success'); closeModal(); cargarProgIPs(); }
    else showToast((r && r.message) || 'Error', 'error');
  };
  var fb = function(e){ hideLoading(); showToast('Error: '+e.message, 'error'); };
  if (isEdit) google.script.run.withSuccessHandler(cb).withFailureHandler(fb).actualizarIPClave(datos);
  else google.script.run.withSuccessHandler(cb).withFailureHandler(fb).registrarIPClave(datos, currentUser ? currentUser.usuario : '');
}

function editProgIP(id) {
  var it = (window._progIPs || []).find(function(x){ return x.id === id; });
  if (!it) return showToast('Registro no encontrado', 'error');
  showProgIPModal(it);
}

async function delProgIP(id) {
  var it = (window._progIPs || []).find(function(x){ return x.id === id; });
  if (!(await confirmSystem('¿Eliminar el registro "'+(it?it.nombre:'')+'"?'))) return;
  showLoading('Eliminando...');
  google.script.run.withSuccessHandler(function(r){
    hideLoading();
    if (r && r.success) { showToast('Registro eliminado', 'success'); cargarProgIPs(); }
    else showToast((r && r.message) || 'Error', 'error');
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message, 'error'); }).eliminarIPClave(id, currentUser ? currentUser.rol : '');
}

/* =====================  TAB 3: DIRECCIONES WEB  ===================== */
function renderProgWeb(container) {
  container.innerHTML =
    '<div class="card"><div class="card-header"><h3>🌐 Direcciones Web</h3>' +
      '<button class="btn btn-sm btn-primary" onclick="showProgWebModal()">➕ Nueva dirección</button>' +
    '</div>' +
    '<div class="card-body">' +
    '<div class="filter-bar" style="flex-wrap:wrap;gap:8px;">' +
      '<input type="text" class="form-input" id="webFTexto" placeholder="Buscar por nombre, URL, categoría..." style="min-width:260px;flex:1;" oninput="cargarProgWeb()">' +
      '<select class="form-input" id="webFCategoria" onchange="cargarProgWeb()" style="min-width:180px;"><option value="">Todas las categorías</option></select>' +
    '</div>' +
    '<div id="progWebList"><div class="empty-state"><div class="loader loader-dark"></div></div></div>' +
    '</div></div>';
  google.script.run.withSuccessHandler(function(cats){
    var sel = document.getElementById('webFCategoria');
    if (sel && cats) cats.forEach(function(c){ sel.innerHTML += '<option value="'+escapeHtml(c)+'">'+escapeHtml(c)+'</option>'; });
  }).obtenerCategoriasWeb();
  cargarProgWeb();
}

function cargarProgWeb() {
  var txt = document.getElementById('webFTexto');
  var cat = document.getElementById('webFCategoria');
  var filtros = { texto: txt ? txt.value : '', categoria: cat ? cat.value : '' };
  rpcLista(); google.script.run.withSuccessHandler(function(items){
    var cont = document.getElementById('progWebList');
    if (!cont) return;
    window._progWebs = items || [];
    if (!items || items.length === 0) {
      cont.innerHTML = '<div class="empty-state"><div class="empty-icon">🌐</div><p>No hay direcciones web registradas.</p></div>';
      return;
    }
    var html = '<div class="prog-web-grid">';
    items.forEach(function(it){
      var host = it.url;
      try { host = it.url.replace(/^https?:\/\//i,'').split('/')[0]; } catch(e) {}
      var credInfo = '';
      if (it.usuario) credInfo += '<div class="prog-web-cred"><span>👤 '+escapeHtml(it.usuario)+'</span> <button class="btn btn-sm btn-outline" style="padding:1px 6px;" onclick="progCopiar(this.getAttribute(\'data-v\'),\'Usuario\')" data-v="'+escapeHtml(it.usuario)+'">📋</button></div>';
      if (it.clave) credInfo += '<div class="prog-web-cred">🔑 '+progClaveCell(it.clave)+'</div>';
      html += '<div class="prog-web-card">' +
        '<div class="prog-web-head">' +
          '<div class="prog-web-icon">🌐</div>' +
          '<div style="flex:1;min-width:0;"><div class="prog-web-name">'+escapeHtml(it.nombre)+'</div>' +
          '<div class="prog-web-host" title="'+escapeHtml(it.url)+'">'+escapeHtml(host)+'</div></div>' +
        '</div>' +
        (it.categoria ? '<div><span class="badge badge-info">'+escapeHtml(it.categoria)+'</span></div>' : '') +
        (it.descripcion ? '<div class="prog-web-desc">'+escapeHtml(it.descripcion)+'</div>' : '') +
        (credInfo ? '<div class="prog-web-creds">'+credInfo+'</div>' : '') +
        '<div class="prog-web-actions">' +
          '<button class="btn btn-sm btn-success" onclick="progAbrirURL(this.getAttribute(\'data-url\'))" data-url="'+escapeHtml(it.url)+'">🔗 Abrir</button>' +
          '<button class="btn btn-sm btn-outline" onclick="progCopiar(this.getAttribute(\'data-url\'),\'URL\')" data-url="'+escapeHtml(it.url)+'">📋</button>' +
          '<button class="btn btn-sm btn-primary" onclick="editProgWeb(\''+it.id+'\')">✏️</button>' +
          ((hasAction('eliminar') || (currentUser && currentUser.rol==='Administrador')) ? '<button class="btn btn-sm btn-danger" onclick="delProgWeb(\''+it.id+'\')">🗑️</button>' : '') +
        '</div>' +
        '</div>';
    });
    html += '</div>';
    cont.innerHTML = html;
  }).withFailureHandler(function(e){
    var cont = document.getElementById('progWebList');
    if (cont) cont.innerHTML = '<div class="empty-state"><div class="empty-icon">⚠️</div><p>Error: '+e.message+'</p></div>';
  }).obtenerDireccionesWeb(filtros);
}

function showProgWebModal(data) {
  var isEdit = !!data;
  var d = data || {};
  var html = '<div class="form-grid">' +
    '<div class="form-group"><label>Nombre <span class="required">*</span></label><input type="text" class="form-input" id="webNombre" value="'+escapeHtml(d.nombre||'')+'" placeholder="Ej. Panel de Hosting"></div>' +
    '<div class="form-group"><label>Categoría</label><input type="text" class="form-input" id="webCategoria" value="'+escapeHtml(d.categoria||'')+'" placeholder="Ej. Hosting, Correo, Admin" list="webCatList"></div>' +
    '<div class="form-group full-width"><label>Dirección web (URL) <span class="required">*</span></label><input type="text" class="form-input" id="webURL" value="'+escapeHtml(d.url||'')+'" placeholder="https://ejemplo.com"></div>' +
    '<div class="form-group"><label>Usuario (opcional)</label><input type="text" class="form-input" id="webUsuario" value="'+escapeHtml(d.usuario||'')+'"></div>' +
    '<div class="form-group"><label>Clave (opcional)</label><input type="text" class="form-input" id="webClave" value="'+escapeHtml(d.clave||'')+'"></div>' +
    '<div class="form-group full-width"><label>Descripción</label><textarea class="form-input" id="webDescripcion" rows="2">'+escapeHtml(d.descripcion||'')+'</textarea></div>' +
    '</div>' +
    '<input type="hidden" id="webId" value="'+(d.id||'')+'">' +
    '<div style="margin-top:14px;"><button class="btn btn-primary" onclick="submitProgWeb('+(isEdit?'true':'false')+')">'+(isEdit?'💾 Guardar cambios':'➕ Registrar')+'</button></div>' +
    progWebDatalist();
  showModal((isEdit?'Editar':'Nueva')+' dirección web', html);
}

function progWebDatalist() {
  var cats = [];
  (window._progWebs || []).forEach(function(p){ if (p.categoria && cats.indexOf(p.categoria) === -1) cats.push(p.categoria); });
  var opts = cats.map(function(c){ return '<option value="'+escapeHtml(c)+'">'; }).join('');
  return '<datalist id="webCatList">'+opts+'</datalist>';
}

function submitProgWeb(isEdit) {
  var datos = {
    id: document.getElementById('webId').value,
    nombre: document.getElementById('webNombre').value.trim(),
    url: document.getElementById('webURL').value.trim(),
    categoria: document.getElementById('webCategoria').value.trim(),
    usuario: document.getElementById('webUsuario').value.trim(),
    clave: document.getElementById('webClave').value,
    descripcion: document.getElementById('webDescripcion').value.trim()
  };
  if (!datos.nombre) return showToast('Ingrese el nombre', 'warning');
  if (!datos.url) return showToast('Ingrese la dirección web', 'warning');
  showLoading('Guardando...');
  var cb = function(r){
    hideLoading();
    if (r && r.success) { showToast('Dirección guardada', 'success'); closeModal(); cargarProgWeb(); }
    else showToast((r && r.message) || 'Error', 'error');
  };
  var fb = function(e){ hideLoading(); showToast('Error: '+e.message, 'error'); };
  if (isEdit) google.script.run.withSuccessHandler(cb).withFailureHandler(fb).actualizarDireccionWeb(datos);
  else google.script.run.withSuccessHandler(cb).withFailureHandler(fb).registrarDireccionWeb(datos, currentUser ? currentUser.usuario : '');
}

function editProgWeb(id) {
  var it = (window._progWebs || []).find(function(x){ return x.id === id; });
  if (!it) return showToast('Registro no encontrado', 'error');
  showProgWebModal(it);
}

async function delProgWeb(id) {
  var it = (window._progWebs || []).find(function(x){ return x.id === id; });
  if (!(await confirmSystem('¿Eliminar la dirección "'+(it?it.nombre:'')+'"?'))) return;
  showLoading('Eliminando...');
  google.script.run.withSuccessHandler(function(r){
    hideLoading();
    if (r && r.success) { showToast('Dirección eliminada', 'success'); cargarProgWeb(); }
    else showToast((r && r.message) || 'Error', 'error');
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message, 'error'); }).eliminarDireccionWeb(id, currentUser ? currentUser.rol : '');
}

// =====================================================
// MÓDULO NOTAS  (privado por usuario)
// =====================================================
var NOTA_COLORES = [
  '#fff9c4', // amarillo
  '#ffe0b2', // naranja
  '#ffccbc', // coral
  '#f8bbd0', // rosa
  '#e1bee7', // morado
  '#d1c4e9', // lila
  'var(--primary-soft-border)', // índigo
  '#bbdefb', // azul
  '#b2dfdb', // turquesa
  '#c8e6c9'  // verde
];

function renderNotas(page) {
  page.innerHTML =
    '<div class="card"><div class="card-header"><h3>🗒️ Mis Notas</h3>' +
      '<button class="btn btn-sm btn-primary" onclick="showNotaModal()">➕ Nueva nota</button>' +
    '</div>' +
    '<div class="card-body">' +
    '<div class="filter-bar" style="flex-wrap:wrap;gap:8px;">' +
      '<input type="text" class="form-input" id="notaFTexto" placeholder="Buscar por título, categoría o contenido..." style="min-width:260px;flex:1;" oninput="cargarNotas()">' +
      '<select class="form-input" id="notaFCategoria" onchange="cargarNotas()" style="min-width:180px;"><option value="">Todas las categorías</option></select>' +
    '</div>' +
    '<div id="notasList"><div class="empty-state"><div class="loader loader-dark"></div></div></div>' +
    '</div></div>';
  cargarCategoriasNotas();
  cargarNotas();
}

function cargarCategoriasNotas() {
  google.script.run.withSuccessHandler(function(cats){
    var sel = document.getElementById('notaFCategoria');
    if (!sel) return;
    var actual = sel.value;
    sel.innerHTML = '<option value="">Todas las categorías</option>';
    (cats || []).forEach(function(c){ sel.innerHTML += '<option value="'+escapeHtml(c)+'">'+escapeHtml(c)+'</option>'; });
    sel.value = actual;
  }).obtenerCategoriasNotas(currentUser ? currentUser.usuario : '');
}

function cargarNotas() {
  var txt = document.getElementById('notaFTexto');
  var cat = document.getElementById('notaFCategoria');
  var filtros = { texto: txt ? txt.value : '', categoria: cat ? cat.value : '' };
  rpcLista(); google.script.run.withSuccessHandler(function(items){
    var cont = document.getElementById('notasList');
    if (!cont) return;
    window._notas = items || [];
    if (!items || items.length === 0) {
      cont.innerHTML = '<div class="empty-state"><div class="empty-icon">🗒️</div><p>No hay notas registradas. Cree su primera nota.</p></div>';
      return;
    }
    var html = '<p style="font-size:0.82em;color:var(--text-light);margin-bottom:10px;">'+items.length+' nota(s)</p>' +
      '<div class="notas-grid">';
    items.forEach(function(it){
      var color = it.color || '#fff9c4';
      var preview = escapeHtml(it.contenido || '').replace(/\n/g,'<br>');
      html += '<div class="nota-card" style="background:'+escapeHtml(color)+';" onclick="verNota(\''+it.id+'\')">' +
        '<div class="nota-card-head">' +
          '<h4 class="nota-titulo">'+escapeHtml(it.titulo)+'</h4>' +
          (it.categoria ? '<span class="nota-cat-badge">'+escapeHtml(it.categoria)+'</span>' : '') +
        '</div>' +
        '<div class="nota-contenido">'+preview+'</div>' +
        '<div class="nota-card-foot">' +
          '<span class="nota-fecha">'+escapeHtml(it.fechaRegistro||'')+(it.fechaModificacion?' · editada':'')+'</span>' +
          '<span class="nota-acciones" onclick="event.stopPropagation();">' +
            (it.enlace ? '<button class="nota-btn" style="width:auto;padding:0 8px;font-size:0.72em;font-weight:600;" onclick="progAbrirURL(this.getAttribute(\'data-url\'))" data-url="'+escapeHtml(it.enlace)+'" title="Abrir enlace">🔗 Abrir</button>' : '') +
            '<button class="nota-btn" onclick="editNota(\''+it.id+'\')" title="Editar">✏️</button>' +
            '<button class="nota-btn" onclick="delNota(\''+it.id+'\')" title="Eliminar">🗑️</button>' +
          '</span>' +
        '</div>' +
      '</div>';
    });
    html += '</div>';
    cont.innerHTML = html;
  }).withFailureHandler(function(e){
    var cont = document.getElementById('notasList');
    if (cont) cont.innerHTML = '<div class="empty-state"><div class="empty-icon">⚠️</div><p>Error: '+e.message+'</p></div>';
  }).obtenerNotas(currentUser ? currentUser.usuario : '', filtros);
}

function notaColorPickerHtml(seleccionado) {
  seleccionado = seleccionado || NOTA_COLORES[0];
  var sw = NOTA_COLORES.map(function(c){
    var activo = (c.toLowerCase() === String(seleccionado).toLowerCase()) ? ' nota-swatch-active' : '';
    return '<button type="button" class="nota-swatch'+activo+'" style="background:'+c+';" data-color="'+c+'" onclick="selectNotaColor(this)"></button>';
  }).join('');
  return '<div class="nota-swatches">'+sw+'</div><input type="hidden" id="notaColor" value="'+escapeHtml(seleccionado)+'">';
}

function selectNotaColor(btn) {
  document.querySelectorAll('.nota-swatch').forEach(function(b){ b.classList.remove('nota-swatch-active'); });
  btn.classList.add('nota-swatch-active');
  var inp = document.getElementById('notaColor');
  if (inp) inp.value = btn.getAttribute('data-color');
}

function notaDatalist() {
  var cats = [];
  (window._notas || []).forEach(function(p){ if (p.categoria && cats.indexOf(p.categoria) === -1) cats.push(p.categoria); });
  var opts = cats.map(function(c){ return '<option value="'+escapeHtml(c)+'">'; }).join('');
  return '<datalist id="notaCatList">'+opts+'</datalist>';
}

function showNotaModal(data) {
  var isEdit = !!data;
  var d = data || {};
  var html = '<div class="form-grid">' +
    '<div class="form-group full-width"><label>Título <span class="required">*</span></label><input type="text" class="form-input" id="notaTitulo" value="'+escapeHtml(d.titulo||'')+'" placeholder="Título de la nota"></div>' +
    '<div class="form-group full-width"><label>Categoría</label><input type="text" class="form-input" id="notaCategoria" value="'+escapeHtml(d.categoria||'')+'" placeholder="Seleccione o escriba una nueva categoría" list="notaCatList"></div>' +
    '<div class="form-group full-width"><label>Contenido</label><textarea class="form-input" id="notaContenido" rows="6" placeholder="Escriba el contenido de la nota...">'+escapeHtml(d.contenido||'')+'</textarea></div>' +
    '<div class="form-group full-width"><label>Enlace (opcional)</label><input type="text" class="form-input" id="notaEnlace" value="'+escapeHtml(d.enlace||'')+'" placeholder="https://... (para abrir con un clic)"></div>' +
    '<div class="form-group full-width"><label>Color de la nota</label>'+notaColorPickerHtml(d.color)+'</div>' +
    '</div>' +
    '<input type="hidden" id="notaId" value="'+(d.id||'')+'">' +
    '<div style="margin-top:14px;"><button class="btn btn-primary" onclick="submitNota('+(isEdit?'true':'false')+')">'+(isEdit?'💾 Guardar cambios':'➕ Crear nota')+'</button></div>' +
    notaDatalist();
  showModal((isEdit?'Editar':'Nueva')+' nota', html);
}

function submitNota(isEdit) {
  var datos = {
    id: document.getElementById('notaId').value,
    titulo: document.getElementById('notaTitulo').value.trim(),
    categoria: document.getElementById('notaCategoria').value.trim(),
    contenido: document.getElementById('notaContenido').value,
    color: document.getElementById('notaColor').value,
    enlace: document.getElementById('notaEnlace').value.trim()
  };
  if (!datos.titulo) return showToast('Ingrese el título de la nota', 'warning');
  showLoading('Guardando...');
  var cb = function(r){
    hideLoading();
    if (r && r.success) { showToast('Nota guardada', 'success'); closeModal(); cargarCategoriasNotas(); cargarNotas(); }
    else showToast((r && r.message) || 'Error', 'error');
  };
  var fb = function(e){ hideLoading(); showToast('Error: '+e.message, 'error'); };
  var usuario = currentUser ? currentUser.usuario : '';
  if (isEdit) google.script.run.withSuccessHandler(cb).withFailureHandler(fb).actualizarNota(datos, usuario);
  else google.script.run.withSuccessHandler(cb).withFailureHandler(fb).registrarNota(datos, usuario);
}

function verNota(id) {
  var it = (window._notas || []).find(function(x){ return x.id === id; });
  if (!it) return showToast('Nota no encontrada', 'error');
  var color = it.color || '#fff9c4';
  var contenido = escapeHtml(it.contenido || '').replace(/\n/g,'<br>') || '<span style="color:var(--text-light);">(Sin contenido)</span>';
  var html = '<div style="background:'+escapeHtml(color)+';border-radius:var(--radius-sm);padding:18px;margin-bottom:14px;">' +
      (it.categoria ? '<div style="margin-bottom:8px;"><span class="nota-cat-badge">'+escapeHtml(it.categoria)+'</span></div>' : '') +
      '<div style="font-size:0.95em;line-height:1.7;white-space:normal;word-break:break-word;">'+contenido+'</div>' +
    '</div>' +
    (it.enlace ? '<p style="font-size:0.9em;margin-bottom:6px;"><a href="#" onclick="progAbrirURL(this.getAttribute(\'data-url\'));return false;" data-url="'+escapeHtml(it.enlace)+'" class="prog-dir-link">🔗 Abrir enlace</a></p>' : '') +
    '<p style="font-size:0.78em;color:var(--text-light);">Creada: '+escapeHtml(it.fechaRegistro||'')+' '+escapeHtml(it.horaRegistro||'')+
      (it.fechaModificacion ? ' · Última edición: '+escapeHtml(it.fechaModificacion) : '')+'</p>' +
    '<div style="margin-top:14px;display:flex;gap:8px;flex-wrap:wrap;">' +
      (it.enlace ? '<button class="btn btn-sm btn-success" onclick="progAbrirURL(this.getAttribute(\'data-url\'))" data-url="'+escapeHtml(it.enlace)+'">🔗 Abrir enlace</button>' : '') +
      '<button class="btn btn-sm btn-primary" onclick="editNota(\''+it.id+'\')">✏️ Editar</button>' +
      '<button class="btn btn-sm btn-danger" onclick="delNota(\''+it.id+'\')">🗑️ Eliminar</button>' +
    '</div>';
  showModal(it.titulo || 'Nota', html);
}

function editNota(id) {
  var it = (window._notas || []).find(function(x){ return x.id === id; });
  if (!it) return showToast('Nota no encontrada', 'error');
  showNotaModal(it);
}

async function delNota(id) {
  var it = (window._notas || []).find(function(x){ return x.id === id; });
  if (!(await confirmSystem('¿Eliminar la nota "'+(it?it.titulo:'')+'"?'))) return;
  showLoading('Eliminando...');
  google.script.run.withSuccessHandler(function(r){
    hideLoading();
    if (r && r.success) { showToast('Nota eliminada', 'success'); closeModal(); cargarCategoriasNotas(); cargarNotas(); }
    else showToast((r && r.message) || 'Error', 'error');
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message, 'error'); }).eliminarNota(id, currentUser ? currentUser.usuario : '');
}

// =====================================================
// MÓDULO CLAVES  (privado por usuario)
// =====================================================
function renderClaves(page) {
  page.innerHTML =
    '<div class="card"><div class="card-header"><h3>🗝️ Mis Claves</h3>' +
      '<button class="btn btn-sm btn-primary" onclick="showClaveModal()">➕ Nueva clave</button>' +
    '</div>' +
    '<div class="card-body">' +
    '<div class="alert alert-info" style="margin-bottom:14px;">🔒 Tus claves son privadas: solo tú puedes verlas y gestionarlas. Las contraseñas se muestran ocultas; usa 👁️ para revelarlas y 📋 para copiarlas.</div>' +
    '<div class="filter-bar" style="flex-wrap:wrap;gap:8px;">' +
      '<input type="text" class="form-input" id="claveFTexto" placeholder="Buscar por plataforma, categoría o correo..." style="min-width:260px;flex:1;" oninput="cargarClaves()">' +
      '<select class="form-input" id="claveFCategoria" onchange="cargarClaves()" style="min-width:180px;"><option value="">Todas las categorías</option></select>' +
    '</div>' +
    '<div id="clavesList"><div class="empty-state"><div class="loader loader-dark"></div></div></div>' +
    '</div></div>';
  cargarCategoriasClaves();
  cargarClaves();
}

function cargarCategoriasClaves() {
  google.script.run.withSuccessHandler(function(cats){
    var sel = document.getElementById('claveFCategoria');
    if (!sel) return;
    var actual = sel.value;
    sel.innerHTML = '<option value="">Todas las categorías</option>';
    (cats || []).forEach(function(c){ sel.innerHTML += '<option value="'+escapeHtml(c)+'">'+escapeHtml(c)+'</option>'; });
    sel.value = actual;
  }).obtenerCategoriasClaves(currentUser ? currentUser.usuario : '');
}

function cargarClaves() {
  var txt = document.getElementById('claveFTexto');
  var cat = document.getElementById('claveFCategoria');
  var filtros = { texto: txt ? txt.value : '', categoria: cat ? cat.value : '' };
  rpcLista(); google.script.run.withSuccessHandler(function(items){
    var cont = document.getElementById('clavesList');
    if (!cont) return;
    window._claves = items || [];
    if (!items || items.length === 0) {
      cont.innerHTML = '<div class="empty-state"><div class="empty-icon">🗝️</div><p>No hay claves registradas. Registre su primera clave.</p></div>';
      return;
    }
    var html = '<p style="font-size:0.82em;color:var(--text-light);margin-bottom:10px;">'+items.length+' clave(s)</p>' +
      '<div class="prog-web-grid">';
    items.forEach(function(it){
      var creds = '';
      if (it.correo) creds += '<div class="prog-web-cred"><span>📧 '+escapeHtml(it.correo)+'</span> <button class="btn btn-sm btn-outline" style="padding:1px 6px;" onclick="progCopiar(this.getAttribute(\'data-v\'),\'Correo\')" data-v="'+escapeHtml(it.correo)+'">📋</button></div>';
      creds += '<div class="prog-web-cred">🔑 '+progClaveCell(it.clave)+'</div>';
      html += '<div class="prog-web-card">' +
        '<div class="prog-web-head">' +
          '<div class="prog-web-icon">🗝️</div>' +
          '<div style="flex:1;min-width:0;"><div class="prog-web-name">'+escapeHtml(it.plataforma)+'</div>' +
          (it.fechaRegistro ? '<div class="prog-web-host">Registrada: '+escapeHtml(it.fechaRegistro)+'</div>' : '') + '</div>' +
        '</div>' +
        (it.categoria ? '<div><span class="badge badge-info">'+escapeHtml(it.categoria)+'</span></div>' : '') +
        '<div class="prog-web-creds">'+creds+'</div>' +
        '<div class="prog-web-actions">' +
          (it.enlace ? '<button class="btn btn-sm btn-success" onclick="progAbrirURL(this.getAttribute(\'data-url\'))" data-url="'+escapeHtml(it.enlace)+'">🔗 Abrir</button>' : '') +
          '<button class="btn btn-sm btn-primary" onclick="editClave(\''+it.id+'\')">✏️ Editar</button>' +
          '<button class="btn btn-sm btn-danger" onclick="delClave(\''+it.id+'\')">🗑️</button>' +
        '</div>' +
      '</div>';
    });
    html += '</div>';
    cont.innerHTML = html;
  }).withFailureHandler(function(e){
    var cont = document.getElementById('clavesList');
    if (cont) cont.innerHTML = '<div class="empty-state"><div class="empty-icon">⚠️</div><p>Error: '+e.message+'</p></div>';
  }).obtenerClaves(currentUser ? currentUser.usuario : '', filtros);
}

function claveDatalist() {
  var cats = [];
  (window._claves || []).forEach(function(p){ if (p.categoria && cats.indexOf(p.categoria) === -1) cats.push(p.categoria); });
  var opts = cats.map(function(c){ return '<option value="'+escapeHtml(c)+'">'; }).join('');
  return '<datalist id="claveCatList">'+opts+'</datalist>';
}

function showClaveModal(data) {
  var isEdit = !!data;
  var d = data || {};
  var claveVal = escapeHtml(d.clave||'');
  var html = '<div class="form-grid">' +
    '<div class="form-group"><label>Nombre de la plataforma <span class="required">*</span></label><input type="text" class="form-input" id="clavePlataforma" value="'+escapeHtml(d.plataforma||'')+'" placeholder="Ej. Gmail, Facebook, Hosting"></div>' +
    '<div class="form-group"><label>Categoría</label><input type="text" class="form-input" id="claveCategoria" value="'+escapeHtml(d.categoria||'')+'" placeholder="Seleccione o escriba una nueva categoría" list="claveCatList"></div>' +
    '<div class="form-group"><label>Correo de acceso</label><input type="text" class="form-input" id="claveCorreo" value="'+escapeHtml(d.correo||'')+'" placeholder="correo@ejemplo.com o usuario" autocomplete="off"></div>' +
    '<div class="form-group"><label>Clave <span class="required">*</span></label>' +
      '<div style="display:flex;gap:6px;align-items:center;">' +
        '<input type="password" class="form-input" id="claveClave" value="'+claveVal+'" placeholder="Contraseña" autocomplete="new-password" style="flex:1;">' +
        '<button type="button" class="btn btn-sm btn-outline" style="padding:8px 10px;" onclick="toggleClaveInput(this)" title="Mostrar/ocultar">👁️</button>' +
      '</div>' +
    '</div>' +
    '<div class="form-group full-width"><label>Enlace de acceso (opcional)</label><input type="text" class="form-input" id="claveEnlace" value="'+escapeHtml(d.enlace||'')+'" placeholder="https://... (página de la plataforma para abrir con un clic)"></div>' +
    '</div>' +
    '<input type="hidden" id="claveId" value="'+(d.id||'')+'">' +
    '<div style="margin-top:14px;"><button class="btn btn-primary" onclick="submitClave('+(isEdit?'true':'false')+')">'+(isEdit?'💾 Guardar cambios':'➕ Registrar')+'</button></div>' +
    claveDatalist();
  showModal((isEdit?'Editar':'Nueva')+' clave', html);
}

function toggleClaveInput(btn) {
  var inp = document.getElementById('claveClave');
  if (!inp) return;
  if (inp.type === 'password') { inp.type = 'text'; btn.textContent = '🙈'; }
  else { inp.type = 'password'; btn.textContent = '👁️'; }
}

function submitClave(isEdit) {
  var datos = {
    id: document.getElementById('claveId').value,
    plataforma: document.getElementById('clavePlataforma').value.trim(),
    categoria: document.getElementById('claveCategoria').value.trim(),
    correo: document.getElementById('claveCorreo').value.trim(),
    clave: document.getElementById('claveClave').value,
    enlace: document.getElementById('claveEnlace').value.trim()
  };
  if (!datos.plataforma) return showToast('Ingrese el nombre de la plataforma', 'warning');
  if (!datos.clave) return showToast('Ingrese la clave', 'warning');
  showLoading('Guardando...');
  var cb = function(r){
    hideLoading();
    if (r && r.success) { showToast('Clave guardada', 'success'); closeModal(); cargarCategoriasClaves(); cargarClaves(); }
    else showToast((r && r.message) || 'Error', 'error');
  };
  var fb = function(e){ hideLoading(); showToast('Error: '+e.message, 'error'); };
  var usuario = currentUser ? currentUser.usuario : '';
  if (isEdit) google.script.run.withSuccessHandler(cb).withFailureHandler(fb).actualizarClave(datos, usuario);
  else google.script.run.withSuccessHandler(cb).withFailureHandler(fb).registrarClave(datos, usuario);
}

function editClave(id) {
  var it = (window._claves || []).find(function(x){ return x.id === id; });
  if (!it) return showToast('Registro no encontrado', 'error');
  showClaveModal(it);
}

async function delClave(id) {
  var it = (window._claves || []).find(function(x){ return x.id === id; });
  if (!(await confirmSystem('¿Eliminar la clave de "'+(it?it.plataforma:'')+'"?'))) return;
  showLoading('Eliminando...');
  google.script.run.withSuccessHandler(function(r){
    hideLoading();
    if (r && r.success) { showToast('Clave eliminada', 'success'); cargarCategoriasClaves(); cargarClaves(); }
    else showToast((r && r.message) || 'Error', 'error');
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message, 'error'); }).eliminarClave(id, currentUser ? currentUser.usuario : '');
}

// =====================================================
// MÓDULO MI PERFIL
// =====================================================
// Campos personales que pueden completarse si están vacíos (una sola vez)
var PERFIL_CAMPOS = [
  {key:'nombre',    label:'Nombre completo',       fillable:true},
  {key:'documento', label:'Documento de identidad', fillable:true},
  {key:'correo',    label:'Correo electrónico',      fillable:true},
  {key:'telefono',  label:'Teléfono',               fillable:true},
  {key:'puesto',    label:'Puesto',                 fillable:true},
  {key:'cargo',     label:'Cargo que desempeña',     fillable:true}
];

function renderPerfil(page) {
  page.innerHTML = '<div class="empty-state"><div class="loader loader-dark"></div><p>Cargando su perfil...</p></div>';
  if (!currentUser || !currentUser.id) {
    page.innerHTML = '<div class="empty-state"><div class="empty-icon">⚠️</div><p>No se pudo identificar la sesión.</p></div>';
    return;
  }
  google.script.run.withSuccessHandler(function(r){
    if (!r || !r.success) {
      page.innerHTML = '<div class="empty-state"><div class="empty-icon">⚠️</div><p>'+((r&&r.message)||'No se pudo cargar el perfil')+'</p></div>';
      return;
    }
    window._miPerfil = r;
    page.innerHTML = construirPerfilHtml(r.perfil, r.correos || []);
  }).withFailureHandler(function(e){
    page.innerHTML = '<div class="empty-state"><div class="empty-icon">⚠️</div><p>Error: '+e.message+'</p></div>';
  }).obtenerMiPerfil(currentUser.id);
}

// Genera una fila de dato: solo lectura, o input+guardar si está vacío y es completable
function _filaPerfil(campo, valor) {
  valor = valor || '';
  var label = escapeHtml(campo.label);
  var cont;
  if (campo.fillable && valor.trim() === '') {
    cont = '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">' +
      '<input type="text" class="form-input" id="perfilInp_'+campo.key+'" placeholder="Agregar '+label.toLowerCase()+'" style="flex:1;min-width:160px;">' +
      '<button class="btn btn-sm btn-primary" onclick="guardarPerfilCampo(\''+campo.key+'\')">💾 Guardar</button>' +
      '</div>' +
      '<div style="font-size:0.72em;color:var(--text-light);margin-top:3px;">⚠️ Una vez guardado, este dato no podrá modificarse.</div>';
  } else if (valor.trim() === '') {
    cont = '<span style="color:var(--text-light);">—</span>';
  } else {
    cont = escapeHtml(valor);
  }
  return '<div class="detail-label">'+label+'</div><div class="detail-value">'+cont+'</div>';
}

function construirPerfilHtml(p, correos) {
  var html = '';

  // --- Datos de acceso ---
  html += '<div class="card"><div class="card-header"><h3>🔑 Datos de Acceso</h3></div>' +
    '<div class="card-body"><div class="detail-grid">' +
      '<div class="detail-label">Usuario</div><div class="detail-value"><div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">' +
        '<strong>'+escapeHtml(p.usuario||'')+'</strong>' +
        (_puedeCambiarUsuario(p) ? '<button class="btn btn-sm btn-outline" onclick="abrirCambioUsuario()"><i class="fa-solid fa-pen"></i> Cambiar</button>' : '<span style="font-size:0.78em;color:var(--text-light);">Cuenta principal: no se puede cambiar</span>') +
      '</div><div class="field-hint"><i class="fa-solid fa-circle-info"></i> También puede iniciar sesión con su correo o su DNI.</div></div>' +
      '<div class="detail-label">Contraseña</div><div class="detail-value">'+ (p.contrasena ? progClaveCell(p.contrasena) : '<span style="color:var(--text-light);">—</span>') +'</div>' +
      '<div class="detail-label">Rol</div><div class="detail-value"><span class="badge badge-primary">'+escapeHtml(p.rol||'—')+'</span></div>' +
      '<div class="detail-label">Estado</div><div class="detail-value"><span class="badge '+(p.estado==='Activo'?'badge-success':'badge-danger')+'">'+escapeHtml(p.estado||'—')+'</span></div>' +
      '<div class="detail-label">Fecha de ingreso</div><div class="detail-value">'+(p.fechaIngreso?escapeHtml(p.fechaIngreso):'<span style="color:var(--text-light);">—</span>')+'</div>' +
    '</div></div></div>';

  // --- Datos personales (completables si están vacíos) ---
  html += '<div class="card"><div class="card-header"><h3>👤 Datos Personales</h3></div>' +
    '<div class="card-body"><div class="detail-grid">';
  PERFIL_CAMPOS.forEach(function(campo){
    html += _filaPerfil(campo, p[campo.key]);
  });
  html += '</div></div></div>';

  // --- Correos corporativos vinculados ---
  if (correos && correos.length > 0) {
    correos.forEach(function(c){
      var estadoBadge = '<span class="badge '+(c.estado==='Activo'?'badge-success':(c.estado==='De Baja'?'badge-danger':'badge-warning'))+'">'+escapeHtml(c.estado||'—')+'</span>';
      var filas = [
        ['Correo corporativo', c.correoCorporativo, true],
        ['Estado', null, false, estadoBadge],
        ['Nombre', ((c.nombre||'')+' '+(c.apellido||'')).trim()],
        ['Documento', c.documento],
        ['Puesto', c.puesto],
        ['Teléfono', c.telefono],
        ['Tipo de contrato', c.tipoContrato],
        ['Área', c.area],
        ['Sede', c.sede],
        ['Asistencia', c.asistencia],
        ['Fecha de registro', c.fechaRegistro],
        ['Fecha de activación', c.fechaActivacion],
        ['Fecha de baja', c.fechaBaja],
        ['Observación', c.observacion]
      ];
      var grid = '';
      filas.forEach(function(f){
        var valorHtml;
        if (f[3] !== undefined) { valorHtml = f[3]; }
        else {
          var v = (f[1]==null?'':String(f[1])).trim();
          valorHtml = v ? (f[2] ? '<strong>'+escapeHtml(v)+'</strong>' : escapeHtml(v)) : '<span style="color:var(--text-light);">—</span>';
        }
        grid += '<div class="detail-label">'+escapeHtml(f[0])+'</div><div class="detail-value">'+valorHtml+'</div>';
      });
      html += '<div class="card"><div class="card-header"><h3>📧 Correo Corporativo</h3>'+estadoBadge+'</div>' +
        '<div class="card-body"><div class="detail-grid">'+grid+'</div></div></div>';
    });
  } else {
    html += '<div class="card"><div class="card-header"><h3>📧 Correos Corporativos</h3></div>' +
      '<div class="card-body"><div class="empty-state" style="padding:24px;"><div class="empty-icon">📭</div><p>No tiene correos corporativos vinculados.</p></div></div></div>';
  }

  return html;
}

// ----- Cambio del nombre de usuario (Mi Perfil) -----
function _puedeCambiarUsuario(p) {
  return !(String(p.usuario || '') === 'Admin' && String(p.rol || '') === 'Administrador');
}

function abrirCambioUsuario() {
  var actual = (currentUser && currentUser.usuario) || '';
  showModal('Cambiar nombre de usuario',
    '<div class="alert alert-info"><i class="fa-solid fa-circle-info"></i><span>Su historial (solicitudes, mensajes, notas y claves) se mantiene con el nuevo nombre. ' +
      'Después del cambio ingrese con el nuevo usuario, o con su correo o DNI.</span></div>' +
    '<div class="form-group"><label>Usuario actual</label><input type="text" class="form-input" value="'+escapeHtml(actual)+'" readonly></div>' +
    '<div class="form-group"><label for="cuNuevo">Nuevo nombre de usuario <span class="required">*</span></label>' +
      '<input type="text" class="form-input" id="cuNuevo" maxlength="40" placeholder="Ej.: atorres" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" oninput="validarNuevoUsuarioInput()">' +
      '<div class="field-hint" id="cuHint"><i class="fa-solid fa-circle-info"></i> Entre 3 y 40 caracteres: letras, números, punto, guion o guion bajo. Sin espacios ni "@".</div></div>' +
    '<div class="form-group"><label for="cuClave">Contraseña actual <span class="required">*</span></label>' +
      '<input type="password" class="form-input" id="cuClave" placeholder="Para confirmar el cambio" autocomplete="current-password"></div>' +
    '<div class="modal-footer" style="margin:18px -22px -22px;">' +
      '<button class="btn btn-outline" onclick="closeModal()">Cancelar</button>' +
      '<button class="btn btn-primary" id="cuGuardar" onclick="guardarNuevoUsuario()"><i class="fa-solid fa-floppy-disk"></i> Guardar</button>' +
    '</div>');
  setTimeout(function(){ var el = document.getElementById('cuNuevo'); if (el) el.focus(); }, 60);
}

// Validación inmediata del formato (el servidor vuelve a validar y revisa duplicados)
function _errorFormatoUsuario(v) {
  if (!v) return 'Ingrese el nuevo nombre de usuario.';
  if (v.length < 3 || v.length > 40) return 'Debe tener entre 3 y 40 caracteres.';
  if (v.indexOf('@') !== -1) return 'No puede contener "@".';
  if (!/^[A-Za-z0-9ÁÉÍÓÚÜÑáéíóúüñ._\-]+$/.test(v)) return 'Use solo letras, números, punto, guion o guion bajo, sin espacios.';
  if (v.toLowerCase() === 'admin') return '"Admin" es un nombre reservado.';
  if (currentUser && v === currentUser.usuario) return 'Es igual a su usuario actual.';
  return '';
}

function validarNuevoUsuarioInput() {
  var inp = document.getElementById('cuNuevo'), hint = document.getElementById('cuHint');
  if (!inp || !hint) return;
  var v = inp.value.trim();
  var err = v ? _errorFormatoUsuario(v) : '';
  if (err) {
    hint.innerHTML = '<i class="fa-solid fa-triangle-exclamation" style="color:var(--danger)"></i> <span style="color:var(--danger)">' + escapeHtml(err) + '</span>';
    inp.style.borderColor = 'var(--danger)';
  } else {
    hint.innerHTML = '<i class="fa-solid fa-circle-info"></i> Entre 3 y 40 caracteres: letras, números, punto, guion o guion bajo. Sin espacios ni "@".';
    inp.style.borderColor = '';
  }
}

function guardarNuevoUsuario() {
  var nuevo = (document.getElementById('cuNuevo').value || '').trim();
  var clave = (document.getElementById('cuClave').value || '').trim();
  var err = _errorFormatoUsuario(nuevo);
  if (err) return showToast(err, 'warning');
  if (!clave) return showToast('Ingrese su contraseña actual para confirmar', 'warning');
  var btn = document.getElementById('cuGuardar');
  if (btn) btn.disabled = true;
  showLoading('Actualizando usuario...');
  google.script.run.withSuccessHandler(function(r){
    hideLoading();
    if (btn) btn.disabled = false;
    if (r && r.success) {
      currentUser.usuario = r.usuario;
      // La sesión recordada pasa a usar el nuevo nombre de usuario
      guardarSesionLocal(r.usuario, clave);
      guardarFotoSesion();
      RPC.limpiar(); RPC.usuario(r.usuario);   // la caché pertenece al nombre de usuario
      window._dashData = null;
      closeModal();
      showToast(r.message + (r.registros ? ' Se actualizaron ' + r.registros + ' registros de su historial.' : ''), (r.avisos && r.avisos.length) ? 'warning' : 'success');
      var pc = document.getElementById('pageContent');
      if (pc && currentSection === 'perfil') renderPerfil(pc);
    } else {
      showToast((r && r.message) || 'No se pudo cambiar el usuario', 'error');
    }
  }).withFailureHandler(function(e){
    hideLoading();
    if (btn) btn.disabled = false;
    showToast('Error: ' + e.message, 'error');
  }).cambiarMiNombreUsuario(currentUser.id, currentUser.usuario, nuevo, clave);
}

async function guardarPerfilCampo(campo) {
  var inp = document.getElementById('perfilInp_'+campo);
  if (!inp) return;
  var valor = inp.value.trim();
  if (!valor) return showToast('Ingrese un valor', 'warning');
  if (!(await confirmSystem('Una vez guardado, este dato no podrá modificarse. ¿Desea continuar?'))) return;
  showLoading('Guardando...');
  google.script.run.withSuccessHandler(function(r){
    hideLoading();
    if (r && r.success) {
      showToast('Dato guardado', 'success');
      // Reflejar en la sesión actual algunos campos
      if (currentUser) {
        if (campo === 'nombre') { currentUser.nombre = r.valor; var sn=document.getElementById('sidebarUserName'); if(sn) sn.textContent=r.valor; }
        if (campo === 'correo') currentUser.correo = r.valor;
        if (campo === 'cargo' || campo === 'puesto') { currentUser.cargo = r.valor; }
      }
      renderPerfil(document.getElementById('pageContent'));
    } else {
      showToast((r && r.message) || 'Error al guardar', 'error');
    }
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message, 'error'); }).guardarCampoPerfil(currentUser.id, campo, valor);
}

// =====================================================
// NOTIFICACIÓN DE ACCESO (solo Administrador) — Mensajes
// =====================================================
function renderNotifAcceso(container) {
  if (!currentUser || currentUser.rol !== 'Administrador') {
    container.innerHTML = '<div class="empty-state"><div class="empty-icon">🔒</div><p>Solo disponible para el Administrador.</p></div>';
    return;
  }
  container.innerHTML = '<div class="card"><div class="card-body"><div class="empty-state"><div class="loader loader-dark"></div></div></div></div>';
  google.script.run.withSuccessHandler(function(users){
    window._notifUsers = users || [];
    var html = '<div class="card"><div class="card-header"><h3>📧 Notificación de Acceso</h3></div><div class="card-body">' +
      '<p style="font-size:0.85em;color:var(--text-light);margin-bottom:12px;">Envíe por correo a uno o varios usuarios sus datos de acceso (usuario, contraseña, botón de ingreso) y las acciones que pueden realizar según sus credenciales. Seleccione los destinatarios:</p>' +
      '<div class="filter-bar" style="gap:8px;flex-wrap:wrap;">' +
        '<input type="text" class="form-input" id="notifSearch" placeholder="Buscar por nombre, usuario o correo..." style="min-width:240px;flex:1;" oninput="filtrarNotifUsers()">' +
        '<label class="checkbox-item"><input type="checkbox" id="notifAll" onchange="toggleNotifAll(this)"><span>Seleccionar todos</span></label>' +
      '</div>' +
      '<div id="notifUserList" style="max-height:340px;overflow-y:auto;border:1px solid var(--border);border-radius:var(--radius-sm);padding:6px;margin-bottom:14px;"></div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">' +
        '<button class="btn btn-primary" onclick="enviarNotifAcceso()">📧 Enviar notificación</button>' +
        '<button class="btn btn-outline" onclick="previsualizarNotifAcceso()">👁️ Vista previa</button>' +
        '<span id="notifCount" style="font-size:0.82em;color:var(--text-light);"></span>' +
      '</div>' +
    '</div></div>';
    container.innerHTML = html;
    pintarNotifUsers(window._notifUsers);
  }).withFailureHandler(function(e){
    container.innerHTML = '<div class="empty-state"><div class="empty-icon">⚠️</div><p>Error: '+e.message+'</p></div>';
  }).obtenerTodosUsuarios();
}

function pintarNotifUsers(users) {
  var cont = document.getElementById('notifUserList');
  if (!cont) return;
  if (!users || users.length === 0) {
    cont.innerHTML = '<div class="empty-state" style="padding:20px;"><p>No hay usuarios.</p></div>';
    return;
  }
  var html = '';
  users.forEach(function(u){
    var sinCorreo = !u.correo;
    html += '<label class="notif-user-row" style="display:flex;align-items:center;gap:10px;padding:8px 10px;border-bottom:1px solid var(--border);cursor:'+(sinCorreo?'not-allowed':'pointer')+';opacity:'+(sinCorreo?'0.55':'1')+';">' +
      '<input type="checkbox" class="notifChk" value="'+escapeHtml(u.usuario)+'" '+(sinCorreo?'disabled':'')+' onchange="actualizarNotifCount()">' +
      '<div style="flex:1;min-width:0;">' +
        '<div style="font-size:0.86em;font-weight:600;">'+escapeHtml(u.nombre||u.usuario)+' <span class="badge '+(u.rol==='Administrador'?'badge-primary':'badge-info')+'" style="font-size:0.7em;">'+escapeHtml(u.rol||'')+'</span></div>' +
        '<div style="font-size:0.76em;color:var(--text-light);">👤 '+escapeHtml(u.usuario)+(u.correo?' · 📧 '+escapeHtml(u.correo):' · <span style=\"color:var(--danger);\">sin correo</span>')+'</div>' +
      '</div>' +
    '</label>';
  });
  cont.innerHTML = html;
  actualizarNotifCount();
}

function filtrarNotifUsers() {
  var q = (document.getElementById('notifSearch').value || '').toLowerCase().trim();
  var users = (window._notifUsers || []).filter(function(u){
    if (!q) return true;
    return ((u.nombre||'')+' '+(u.usuario||'')+' '+(u.correo||'')).toLowerCase().indexOf(q) !== -1;
  });
  pintarNotifUsers(users);
  var all = document.getElementById('notifAll'); if (all) all.checked = false;
}

function toggleNotifAll(chk) {
  document.querySelectorAll('.notifChk').forEach(function(c){ if (!c.disabled) c.checked = chk.checked; });
  actualizarNotifCount();
}

function actualizarNotifCount() {
  var n = document.querySelectorAll('.notifChk:checked').length;
  var el = document.getElementById('notifCount');
  if (el) el.textContent = n > 0 ? (n + ' usuario(s) seleccionado(s)') : 'Ningún usuario seleccionado';
}

function _notifSeleccionados() {
  return Array.from(document.querySelectorAll('.notifChk:checked')).map(function(c){ return c.value; });
}

function previsualizarNotifAcceso() {
  var sel = _notifSeleccionados();
  if (sel.length === 0) return showToast('Seleccione al menos un usuario para previsualizar', 'warning');
  showLoading('Generando vista previa...');
  google.script.run.withSuccessHandler(function(r){
    hideLoading();
    if (!r || !r.success) return showToast((r && r.message) || 'No se pudo generar la vista previa', 'error');
    mostrarCorreoEnModal('Vista previa de la notificación', r.html,
      'Vista previa del correo para <strong>'+escapeHtml(r.usuario)+'</strong> ('+escapeHtml(r.correo||'sin correo')+'):');
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message, 'error'); }).previsualizarCorreoAcceso(sel[0], currentUser.rol);
}

// Muestra un correo HTML completo dentro de un iframe aislado (sin mezclar estilos con la app)
function mostrarCorreoEnModal(titulo, html, encabezadoHtml) {
  showModal(titulo,
    (encabezadoHtml ? '<p style="font-size:0.82em;color:var(--text-light);margin-bottom:10px;">' + encabezadoHtml + '</p>' : '') +
    '<iframe id="correoPreviewFrame" title="Vista previa del correo" style="width:100%;height:68vh;border:1px solid var(--border);border-radius:var(--radius-sm);background:#eef4f3;"></iframe>');
  var fr = document.getElementById('correoPreviewFrame');
  if (fr) fr.srcdoc = html;
}

function previsualizarCorreoSistema() {
  var sel = document.getElementById('cfgCorreoTipo');
  var tipo = sel ? sel.value : 'registro';
  showLoading('Generando vista previa...');
  google.script.run.withSuccessHandler(function(r){
    hideLoading();
    if (!r || !r.success) return showToast((r && r.message) || 'No se pudo generar la vista previa', 'error');
    mostrarCorreoEnModal('Vista previa del correo', r.html, 'Así verán los usuarios este correo (con datos de ejemplo).');
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message, 'error'); }).previsualizarCorreosSistema(tipo, currentUser.rol);
}

function enviarCorreoPrueba() {
  var inp = document.getElementById('cfgCorreoPrueba');
  var destino = inp ? inp.value.trim() : '';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(destino)) return showToast('Ingrese un correo válido', 'warning');
  showLoading('Enviando correo de prueba...');
  google.script.run.withSuccessHandler(function(r){
    hideLoading();
    showToast((r && r.message) || 'Proceso finalizado', (r && r.success) ? 'success' : 'error');
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message, 'error'); }).enviarCorreoPruebaSistema(destino, currentUser.rol);
}

async function enviarNotifAcceso() {
  var sel = _notifSeleccionados();
  if (sel.length === 0) return showToast('Seleccione al menos un usuario', 'warning');
  var ok = await confirmSystem('Se enviará el correo de acceso a ' + sel.length + ' usuario(s). ¿Desea continuar?', {titulo:'Enviar notificación', textoConfirmar:'Enviar'});
  if (!ok) return;
  showLoading('Enviando notificaciones...');
  google.script.run.withSuccessHandler(function(r){
    hideLoading();
    showToast((r && r.message) || 'Proceso finalizado', (r && r.success) ? 'success' : 'error');
  }).withFailureHandler(function(e){ hideLoading(); showToast('Error: '+e.message, 'error'); }).enviarNotificacionAccesoUsuarios(sel, currentUser.rol);
}


// =====================================================
// DASHBOARD (vista inicial al iniciar sesión)
// Muestra solo los módulos a los que el usuario tiene acceso.
// Los datos vienen de obtenerDashboardUsuario() (permisos validados en el servidor).
// Gráficos en SVG propio: sin librerías externas, animados con CSS.
// =====================================================
var DASH_COLORES = { pendiente:'#d97706', aprobada:'#059669', rechazada:'#e11d48', neutro:'#cfdcd9' };

function _dashMotionOff() {
  if (window._dashQuieto) return true;
  try { return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch(e) { return false; }
}

function _dashNum(n) {
  n = Number(n) || 0;
  return n.toLocaleString('es-PE');
}

function _dashPlural(n, sing, plur) { return _dashNum(n) + ' ' + (Number(n) === 1 ? sing : plur); }

// Tono estable por persona (identidad, no dato)
function _dashTono(nombre) {
  var h = 0, s = String(nombre || '');
  for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return h;
}

// "hoy", "ayer", "hace 3 días" a partir de dd/MM/yyyy
function _dashHace(fecha) {
  var d = parseFechaDDMMYYYY(fecha);
  if (!d) return fecha || '';
  var hoy = new Date(); hoy.setHours(0,0,0,0);
  var dias = Math.round((hoy - d) / 86400000);
  if (dias <= 0) return 'hoy';
  if (dias === 1) return 'ayer';
  return 'hace ' + dias + ' días';
}

// Escala "redonda" para los ejes
function _dashNiceMax(v) {
  v = Math.max(0, Number(v) || 0);
  if (v <= 4) return 4;
  var bruto = v / 4;
  var p = Math.pow(10, Math.floor(Math.log(bruto) / Math.LN10));
  var pasos = [1, 2, 2.5, 5, 10];
  for (var i = 0; i < pasos.length; i++) {
    var paso = pasos[i] * p;
    if (paso * 4 >= v) return paso * 4;
  }
  return Math.ceil(bruto) * 4;
}

// ---------- Gráfico de línea (7 días) ----------
function dashLineSvg(serie, etiquetas, idUnico) {
  serie = serie || [0,0,0,0,0,0,0];
  var W = 520, H = 170, L = 30, R = 14, T = 18, B = 26;
  var max = _dashNiceMax(Math.max.apply(null, serie));
  var iw = W - L - R, ih = H - T - B;
  var x = function(i){ return L + (serie.length === 1 ? iw / 2 : i * iw / (serie.length - 1)); };
  var y = function(v){ return T + ih - (v / max) * ih; };
  var grid = '', i;
  for (i = 0; i <= 4; i++) {
    var gv = max * i / 4, gy = y(gv);
    grid += '<line class="grid-l" x1="' + L + '" x2="' + (W - R) + '" y1="' + gy + '" y2="' + gy + '"' + (i === 0 ? ' style="stroke:var(--border-strong)"' : '') + '/>' +
            '<text class="axis-t" x="' + (L - 8) + '" y="' + (gy + 3) + '" text-anchor="end">' + (Math.round(gv * 10) / 10) + '</text>';
  }
  var pts = serie.map(function(v, k){ return [x(k), y(v)]; });
  var d = pts.map(function(p, k){ return (k ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join(' ');
  var area = d + ' L' + pts[pts.length - 1][0].toFixed(1) + ' ' + (T + ih) + ' L' + pts[0][0].toFixed(1) + ' ' + (T + ih) + ' Z';
  var len = 0;
  for (i = 1; i < pts.length; i++) len += Math.sqrt(Math.pow(pts[i][0] - pts[i-1][0], 2) + Math.pow(pts[i][1] - pts[i-1][1], 2));
  var dots = '', labs = '';
  pts.forEach(function(p, k){
    var hoy = k === pts.length - 1;
    dots += '<circle class="pt' + (hoy ? ' today' : '') + '" style="--i:' + k + '" cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="' + (hoy ? 4.5 : 3.5) + '"><title>' + escapeHtml((etiquetas && etiquetas[k]) || '') + ': ' + serie[k] + '</title></circle>';
    if (serie[k] > 0) dots += '<text class="pt-val" style="--i:' + k + '" x="' + p[0].toFixed(1) + '" y="' + (p[1] - 9).toFixed(1) + '">' + serie[k] + '</text>';
    labs += '<text class="axis-t" x="' + p[0].toFixed(1) + '" y="' + (H - 6) + '" text-anchor="' + (k === 0 ? 'start' : (hoy ? 'end' : 'middle')) + '"' + (hoy ? ' style="fill:var(--text);font-weight:700"' : '') + '>' + escapeHtml(hoy ? 'Hoy' : ((etiquetas && etiquetas[k]) || '')) + '</text>';
  });
  var gid = 'dg_' + (idUnico || Math.random().toString(36).slice(2, 8));
  return '<div class="dash-line"><svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Últimos 7 días">' +
    '<defs><linearGradient id="' + gid + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" style="stop-color:var(--primary);stop-opacity:0.18"/><stop offset="100%" style="stop-color:var(--primary);stop-opacity:0"/></linearGradient></defs>' +
    grid +
    '<path class="area" d="' + area + '" fill="url(#' + gid + ')"/>' +
    '<path class="line" d="' + d + '" style="--len:' + Math.ceil(len + 2) + '"/>' +
    dots + labs + '</svg></div>';
}

// ---------- Columnas (7 días) ----------
function dashColsSvg(serie, etiquetas) {
  serie = serie || [0,0,0,0,0,0,0];
  var W = 360, H = 140, L = 6, R = 6, T = 18, B = 22;
  var max = Math.max(1, Math.max.apply(null, serie));
  var iw = W - L - R, ih = H - T - B, n = serie.length;
  var slot = iw / n, bw = Math.min(30, slot * 0.58);
  var out = '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + (T + ih) + '" y2="' + (T + ih) + '" style="stroke:var(--border-strong);stroke-width:1"/>';
  serie.forEach(function(v, k){
    var hoy = k === n - 1;
    var h = v > 0 ? Math.max(3, (v / max) * ih) : 0;
    var cx = L + slot * k + slot / 2;
    if (h > 0) out += '<rect class="col' + (hoy ? ' today' : '') + '" style="--i:' + k + '" x="' + (cx - bw / 2).toFixed(1) + '" y="' + (T + ih - h).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + h.toFixed(1) + '" rx="3"><title>' + escapeHtml((etiquetas && etiquetas[k]) || '') + ': ' + v + '</title></rect>';
    out += '<text class="col-v" x="' + cx.toFixed(1) + '" y="' + (T + ih - h - 5).toFixed(1) + '"' + (v === 0 ? ' style="fill:var(--text-faint);font-weight:500"' : '') + '>' + v + '</text>';
    out += '<text class="axis-t" x="' + cx.toFixed(1) + '" y="' + (H - 5) + '" text-anchor="middle"' + (hoy ? ' style="fill:var(--text);font-weight:700"' : '') + '>' + escapeHtml(hoy ? 'Hoy' : String((etiquetas && etiquetas[k]) || '').split(' ')[0]) + '</text>';
  });
  return '<div class="dash-cols"><svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Últimos 7 días">' + out + '</svg></div>';
}

// ---------- Anillo de participación ----------
// segs: [{label, n, color}]
function dashRing(segs, centroValor, centroEtiqueta) {
  var r = 46, C = 2 * Math.PI * r;
  var total = segs.reduce(function(t, s){ return t + (Number(s.n) || 0); }, 0);
  var activos = segs.filter(function(s){ return s.n > 0; }).length;
  var gap = activos > 1 ? 3 : 0;
  var acum = 0, circles = '';
  segs.forEach(function(s){
    if (!(s.n > 0) || !total) return;
    var largo = Math.max(0, (s.n / total) * C - gap);
    circles += '<circle class="ring-seg" cx="60" cy="60" r="' + r + '" style="stroke:' + s.color + ';stroke-dasharray:0 ' + C.toFixed(2) + ';stroke-dashoffset:' + (-acum).toFixed(2) + '" data-len="' + largo.toFixed(2) + '" data-c="' + C.toFixed(2) + '"><title>' + escapeHtml(s.label) + ': ' + s.n + '</title></circle>';
    acum += (s.n / total) * C;
  });
  var leyenda = segs.map(function(s){
    var pct = total ? Math.round(s.n * 100 / total) : 0;
    return '<div><i style="background:' + s.color + '"></i><span>' + escapeHtml(s.label) + '</span><b>' + _dashNum(s.n) + '</b><span style="flex:0 0 32px;text-align:right;color:var(--text-faint)">' + pct + '%</span></div>';
  }).join('');
  return '<div class="dash-ring-wrap"><div class="dash-ring"><svg viewBox="0 0 120 120"><circle class="ring-track" cx="60" cy="60" r="' + r + '"/>' + circles + '</svg>' +
    '<div class="ring-center"><b data-count="' + (Number(centroValor) || 0) + '">0</b><span>' + escapeHtml(centroEtiqueta || '') + '</span></div></div>' +
    '<div class="dash-legend">' + leyenda + '</div></div>';
}

// ---------- Barras horizontales ordenadas ----------
function dashBars(items, color) {
  items = (items || []).filter(function(it){ return it && it.n > 0; });
  if (!items.length) return '<div class="dash-empty">Sin registros todavía.</div>';
  var max = Math.max.apply(null, items.map(function(it){ return it.n; }));
  return '<div class="dash-bars">' + items.map(function(it, k){
    var v = max ? (it.n / max) : 0;
    return '<div class="dash-bar-row"><span class="db-label" title="' + escapeHtml(it.nombre) + '">' + escapeHtml(it.nombre) + '</span><span class="db-val">' + _dashNum(it.n) + '</span>' +
      '<div class="dash-bar-track"><div class="dash-bar-fill" style="--v:' + v.toFixed(3) + ';--i:' + k + (color ? ';background:' + color : '') + '"></div></div></div>';
  }).join('') + '</div>';
}

function dashStat(valor, etiqueta, cls) {
  return '<div class="dp-stat ' + (cls || '') + '"><b data-count="' + (Number(valor) || 0) + '">0</b><span>' + escapeHtml(etiqueta) + '</span></div>';
}

function dashPanel(opt) {
  var link = opt.sec ? '<button class="dp-link" onclick="' + (opt.onclick || ('navigateTo(\'' + opt.sec + '\')')) + '">' + escapeHtml(opt.linkLabel || 'Abrir') + ' <i class="fa-solid fa-arrow-right"></i></button>' : '';
  return {
    span: opt.span || 4,
    html: function(i, span){
      return '<section class="dash-panel span-' + span + '" style="--i:' + i + '">' +
        '<div class="dp-head"><div class="dp-icon"' + (opt.tint ? ' style="background:' + opt.tint + ';color:' + opt.color + '"' : '') + '><i class="fa-solid ' + opt.icon + '"></i></div>' +
        '<div class="dp-title">' + escapeHtml(opt.titulo) + (opt.sub ? '<small>' + escapeHtml(opt.sub) + '</small>' : '') + '</div>' + link + '</div>' +
        '<div class="dp-body">' + opt.body + '</div></section>';
    }
  };
}

// Reparte los paneles en filas de 12 columnas sin dejar huecos al final de cada fila
function _dashEmpaquetar(paneles) {
  var spans = paneles.map(function(p){ return p.span; });
  var fila = 0, inicioFila = 0;
  for (var i = 0; i < spans.length; i++) {
    if (fila + spans[i] > 12) {
      spans[i - 1] += 12 - fila;
      fila = 0; inicioFila = i;
    }
    fila += spans[i];
    if (fila === 12) { fila = 0; inicioFila = i + 1; }
  }
  if (fila > 0 && spans.length) spans[spans.length - 1] += 12 - fila;
  return spans.map(function(s){ return [4, 6, 8, 12].indexOf(s) !== -1 ? s : (s < 6 ? 6 : (s < 8 ? 8 : 12)); });
}

function renderDashboard(page) {
  page.innerHTML = '<div class="dash-skeleton">' +
    '<div class="dash-skel" style="height:170px"></div>' +
    '<div class="dash-skel" style="height:96px"></div>' +
    '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:16px">' +
      '<div class="dash-skel" style="height:240px"></div><div class="dash-skel" style="height:240px"></div><div class="dash-skel" style="height:240px"></div>' +
    '</div></div>';
  rpcLista(); google.script.run.withSuccessHandler(function(r) {
    if (currentSection !== 'dashboard' || document.getElementById('pageContent') !== page) return;
    if (!r || !r.success) {
      page.innerHTML = '<div class="card"><div class="card-body"><div class="empty-state"><div class="empty-icon">⚠️</div><p>' + escapeHtml((r && r.message) || 'No se pudo cargar el dashboard.') + '</p>' +
        '<button class="btn btn-primary btn-sm" style="margin-top:12px" onclick="navigateTo(\'dashboard\')"><i class="fa-solid fa-rotate-right"></i> Reintentar</button></div></div></div>';
      return;
    }
    window._dashData = r;
    // Si es la actualización en segundo plano, se repinta sin animaciones de entrada
    var quieto = RPC.refrescando;
    page.classList.toggle('dash-quieto', quieto);
    window._dashQuieto = quieto;
    try { pintarDashboard(page, r); } finally { window._dashQuieto = false; }
    if (!quieto) RPC.calentar(1500);
  }).withFailureHandler(function(e) {
    if (document.getElementById('pageContent') !== page) return;
    page.innerHTML = '<div class="card"><div class="card-body"><div class="empty-state"><div class="empty-icon">⚠️</div><p>Error: ' + escapeHtml(e && e.message ? e.message : String(e)) + '</p>' +
      '<button class="btn btn-primary btn-sm" style="margin-top:12px" onclick="navigateTo(\'dashboard\')"><i class="fa-solid fa-rotate-right"></i> Reintentar</button></div></div></div>';
  }).obtenerDashboardUsuario(currentUser.usuario);
}

function pintarDashboard(page, r) {
  var m = r.modulos || {};
  var dias = r.dias || [];
  var nombre = String(currentUser.nombre || '').trim().split(/\s+/)[0] || 'equipo';
  var hora = new Date().getHours();
  var saludo = hora < 12 ? 'Buenos días' : (hora < 19 ? 'Buenas tardes' : 'Buenas noches');
  var fechaTxt = new Date().toLocaleDateString('es-PE', {weekday:'long', day:'numeric', month:'long'});
  fechaTxt = fechaTxt.charAt(0).toUpperCase() + fechaTxt.slice(1);

  // ---------- Resumen: qué necesita atención ----------
  var atencion = [];
  if (m.buzon && m.buzon.pendientes > 0) atencion.push('<strong>' + _dashPlural(m.buzon.pendientes, 'solicitud', 'solicitudes') + '</strong> esperando revisión en el buzón');
  if (m.misSolicitudes && m.misSolicitudes.pendientes > 0) atencion.push('<strong>' + _dashPlural(m.misSolicitudes.pendientes, 'solicitud tuya', 'solicitudes tuyas') + '</strong> en trámite');
  if (m.mensajes && m.mensajes.noLeidos > 0) atencion.push('<strong>' + _dashPlural(m.mensajes.noLeidos, 'mensaje', 'mensajes') + '</strong> sin leer');
  if (m.vigilancia && m.vigilancia.porRetornar > 0) atencion.push('<strong>' + _dashPlural(m.vigilancia.porRetornar, 'salida', 'salidas') + '</strong> con bienes por retornar');
  var resumen;
  if (atencion.length) {
    var ult = atencion.pop();
    resumen = 'Tienes ' + (atencion.length ? atencion.join(', ') + ' y ' : '') + ult + '.';
  } else {
    resumen = 'Todo está al día: no hay pendientes que requieran tu atención.';
  }

  // Acción principal: el trabajo más frecuente desde aquí
  var accion = null;
  if (m.buzon && m.buzon.pendientes > 0) accion = {sec:'buzon', icon:'fa-inbox', label:'Revisar buzón'};
  else if (hasAccess('SolicitudSoporte')) accion = {sec:'soporte', icon:'fa-screwdriver-wrench', label:'Pedir soporte técnico'};
  else if (hasAccess('SolicitudCredenciales')) accion = {sec:'credenciales', icon:'fa-id-card', label:'Nueva solicitud de credenciales'};
  else if (hasAccess('SolicitudVacaciones')) accion = {sec:'vacaciones', icon:'fa-umbrella-beach', label:'Solicitar vacaciones'};
  else accion = {sec:'perfil', icon:'fa-user', label:'Ver mi perfil'};
  var acciones = '<button class="dh-btn solid" onclick="navigateTo(\'' + accion.sec + '\')"><i class="fa-solid ' + accion.icon + '"></i> ' + escapeHtml(accion.label) + '</button>';
  if (m.mensajes && m.mensajes.noLeidos > 0) acciones += '<button class="dh-btn" onclick="navigateTo(\'mensajes\')"><i class="fa-solid fa-envelope"></i> Leer mensajes</button>';
  acciones += '<button class="dh-btn" onclick="RPC.olvidar(\'obtenerDashboardUsuario\');navigateTo(\'dashboard\')" title="Volver a consultar las cifras al servidor"><i class="fa-solid fa-rotate-right"></i> Actualizar</button>';

  var hero = '<section class="dash-hero"><div class="dash-hero-pattern"></div>' +
    '<div><div class="dh-kicker"><i class="fa-solid fa-heart-pulse" style="color:var(--mint)"></i>' + escapeHtml(fechaTxt) + '</div>' +
    '<h2>' + saludo + ', ' + escapeHtml(nombre) + '</h2>' +
    '<p class="dh-summary">' + resumen + '</p>' +
    '<div class="dh-actions">' + acciones + '</div></div>' +
    '<div><div class="ecg"><svg viewBox="0 0 600 90" preserveAspectRatio="none"><path class="ecg-base" d="M0 52 H600"/>' +
    '<path class="ecg-line" d="M0 52 H90 L108 52 L120 30 L132 52 L146 52 L158 8 L174 82 L188 40 L200 52 H300 L314 52 L324 36 L334 52 H400 L412 52 L424 8 L440 82 L454 40 L466 52 H600"/></svg></div>' +
    '<div class="dh-time"><i class="fa-regular fa-clock"></i> Actualizado ' + escapeHtml(r.generado || '') + '</div></div></section>';

  // ---------- Indicadores clave ----------
  var kpis = [];
  if (m.buzon) kpis.push({icon:'fa-inbox', label:'Por revisar', v:m.buzon.pendientes, sub:'de ' + _dashNum(m.buzon.total) + ' en el buzón', sec:'buzon', cls: m.buzon.pendientes > 0 ? 'is-warn' : '', flag: m.buzon.pendientes > 0});
  if (m.misSolicitudes) kpis.push({icon:'fa-file-medical', label:'Mis solicitudes en trámite', v:m.misSolicitudes.pendientes, sub:_dashNum(m.misSolicitudes.aprobadas) + ' aprobadas · ' + _dashNum(m.misSolicitudes.rechazadas) + ' rechazadas', sec:_dashPrimeraSolicitud()});
  if (m.notificaciones) kpis.push({icon:'fa-bell', label:'Avisos sin leer', v:m.notificaciones.noLeidas, sub:_dashPlural(m.notificaciones.hoy, 'aviso hoy', 'avisos hoy'), sec:'notificaciones'});
  if (m.mensajes) kpis.push({icon:'fa-envelope', label:'Mensajes sin leer', v:m.mensajes.noLeidos, sub:_dashPlural(m.mensajes.recibidos, 'recibido', 'recibidos'), sec:'mensajes'});
  if (m.vigilancia) kpis.push({icon:'fa-rotate-left', label:'Bienes por retornar', v:m.vigilancia.porRetornar, sub:_dashPlural(m.vigilancia.hoy, 'movimiento hoy', 'movimientos hoy'), sec:'vigilancia', cls: m.vigilancia.porRetornar > 0 ? 'is-warn' : ''});
  if (m.inventario) kpis.push({icon:'fa-boxes-stacked', label:'Equipos activos', v:m.inventario.activos, sub:_dashNum(m.inventario.asignados) + ' asignados', sec:'inventario'});
  if (m.despachos) kpis.push({icon:'fa-truck-medical', label:'Despachos del mes', v:m.despachos.mes, sub:_dashNum(m.despachos.hoy) + ' hoy', sec:'despachos'});
  if (m.correos) kpis.push({icon:'fa-at', label:'Correos activos', v:m.correos.activos, sub:_dashNum(m.correos.accesosActivos) + ' accesos a plataformas', sec:'consultas'});
  if (m.usuarios) kpis.push({icon:'fa-users', label:'Usuarios activos', v:m.usuarios.activos, sub:'de ' + _dashNum(m.usuarios.total) + ' registrados', sec:'usuarios'});
  if (m.notas) kpis.push({icon:'fa-note-sticky', label:'Mis notas', v:m.notas.total, sub:_dashNum(m.claves ? m.claves.total : 0) + ' claves guardadas', sec:'notas'});
  kpis = kpis.slice(0, 6);
  var kpiHtml = '<section class="dash-kpis">' + kpis.map(function(k, i){
    return '<div class="dash-kpi ' + (k.cls || '') + '" style="--i:' + i + '" onclick="navigateTo(\'' + k.sec + '\')" tabindex="0">' +
      (k.flag ? '<span class="kpi-flag"></span>' : '') +
      '<div class="dash-kpi-label"><i class="fa-solid ' + k.icon + '"></i>' + escapeHtml(k.label) + '</div>' +
      '<div class="dash-kpi-value" data-count="' + (Number(k.v) || 0) + '">0</div>' +
      '<div class="dash-kpi-sub">' + escapeHtml(k.sub) + '</div></div>';
  }).join('') + '</section>';

  // ---------- Paneles por módulo ----------
  var paneles = [];

  if (m.buzon) {
    var bz = m.buzon;
    paneles.push(dashPanel({span:8, icon:'fa-inbox', titulo:'Buzón de solicitudes', sub:'Recibidas en los últimos 7 días · ' + _dashNum(bz.hoy) + ' hoy', sec:'buzon', linkLabel:'Ir al buzón',
      body: '<div style="display:grid;grid-template-columns:minmax(0,1.5fr) minmax(220px,1fr);gap:18px;align-items:center" class="dash-split">' +
        dashLineSvg(bz.serie7, dias, 'bz') +
        dashRing([
          {label:'Pendientes', n:bz.pendientes, color:DASH_COLORES.pendiente},
          {label:'Aprobadas', n:bz.aprobadas, color:DASH_COLORES.aprobada},
          {label:'Rechazadas', n:bz.rechazadas, color:DASH_COLORES.rechazada}
        ], bz.total, 'en total') + '</div>' +
        (bz.porModulo && bz.porModulo.length > 1 ? '<div style="font-size:0.74em;font-weight:700;color:var(--text-light)">Por revisar, por módulo</div><div class="dp-stats">' + bz.porModulo.map(function(pm){ return dashStat(pm.pendientes, pm.modulo, pm.pendientes > 0 ? 'warn' : ''); }).join('') + '</div>' : '')
    }));
    var filas = (bz.recientes || []).map(function(p, i){
      var t = _dashTono(p.solicitante);
      return '<div class="dash-row" style="--i:' + i + '" onclick="navigateTo(\'buzon\')">' +
        '<div class="dr-ini" style="background:hsl(' + t + ' 60% 92%);color:hsl(' + t + ' 45% 30%)">' + escapeHtml(getInitials(p.solicitante)) + '</div>' +
        '<div class="dr-main"><b>' + escapeHtml(p.tipo) + '</b><span>' + escapeHtml(p.solicitante) + ' · ' + escapeHtml(p.modulo) + '</span></div>' +
        '<div class="dr-side">' + escapeHtml(_dashHace(p.fecha)) + '</div></div>';
    }).join('');
    paneles.push(dashPanel({span:4, icon:'fa-hourglass-half', titulo:'Esperando revisión', sub:'Las más antiguas primero', sec:'buzon', linkLabel:'Revisar', tint:'var(--warning-soft)', color:'#b45309',
      body: filas ? '<div class="dash-list">' + filas + '</div>' : '<div class="dash-empty"><i class="fa-solid fa-circle-check"></i>No hay solicitudes pendientes.</div>'
    }));
  }

  if (m.misSolicitudes) {
    var ms = m.misSolicitudes;
    var porMod = (ms.porModulo || []).map(function(pm){ return {nombre: pm.modulo, n: pm.total}; });
    paneles.push(dashPanel({span:4, icon:'fa-file-medical', titulo:'Mis solicitudes', sub:_dashPlural(ms.total, 'solicitud registrada', 'solicitudes registradas'), sec:_dashPrimeraSolicitud(), linkLabel:'Nueva',
      body: dashRing([
          {label:'En trámite', n:ms.pendientes, color:DASH_COLORES.pendiente},
          {label:'Aprobadas', n:ms.aprobadas, color:DASH_COLORES.aprobada},
          {label:'Rechazadas', n:ms.rechazadas, color:DASH_COLORES.rechazada}
        ], ms.total, 'registradas') +
        (porMod.length > 1 ? dashBars(porMod) : '')
    }));
  }

  if (m.notificaciones || m.mensajes) {
    var cuerpo = '<div class="dp-stats">';
    if (m.notificaciones) cuerpo += dashStat(m.notificaciones.noLeidas, 'Avisos sin leer', m.notificaciones.noLeidas > 0 ? 'warn' : '') + dashStat(m.notificaciones.hoy, 'Avisos hoy');
    if (m.mensajes) cuerpo += dashStat(m.mensajes.noLeidos, 'Mensajes sin leer', m.mensajes.noLeidos > 0 ? 'warn' : '') + dashStat(m.mensajes.enviados, 'Enviados');
    cuerpo += '</div>';
    if (m.mensajes && m.mensajes.ultimos && m.mensajes.ultimos.length) {
      cuerpo += '<div class="dash-list">' + m.mensajes.ultimos.map(function(x, i){
        var t = _dashTono(x.de);
        return '<div class="dash-row" style="--i:' + i + '" onclick="navigateTo(\'mensajes\')">' +
          '<div class="dr-ini" style="background:hsl(' + t + ' 60% 92%);color:hsl(' + t + ' 45% 30%)">' + escapeHtml(getInitials(x.de)) + '</div>' +
          '<div class="dr-main"><b>' + (x.leido ? '' : '<span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--primary);margin-right:6px"></span>') + escapeHtml(x.asunto || '(Sin asunto)') + '</b><span>' + escapeHtml(x.de) + '</span></div>' +
          '<div class="dr-side">' + escapeHtml(_dashHace(x.fecha)) + '</div></div>';
      }).join('') + '</div>';
    } else if (m.notificaciones) {
      cuerpo += dashColsSvg(m.notificaciones.serie7, dias);
    }
    paneles.push(dashPanel({span:4, icon:'fa-comments', titulo:'Comunicación', sub:'Avisos y mensajes internos', sec: m.mensajes ? 'mensajes' : 'notificaciones', linkLabel:'Abrir', body:cuerpo}));
  }

  if (m.inventario) {
    var iv = m.inventario;
    paneles.push(dashPanel({span:4, icon:'fa-boxes-stacked', titulo:'Inventario', sub:_dashPlural(iv.total, 'equipo registrado', 'equipos registrados'), sec:'inventario', linkLabel:'Ver inventario',
      body: '<div class="dp-stats">' + dashStat(iv.asignados, 'Asignados') + dashStat(iv.sinAsignar, 'Disponibles', 'good') + dashStat(iv.inactivos, 'Inactivos') + '</div>' +
        '<div style="font-size:0.74em;font-weight:700;color:var(--text-light);margin-top:2px">Por categoría</div>' + dashBars(iv.porCategoria)
    }));
  }

  if (m.vigilancia) {
    var vg = m.vigilancia;
    paneles.push(dashPanel({span:4, icon:'fa-shield-halved', titulo:'Vigilancia', sub:'Movimientos de los últimos 7 días', sec:'vigilancia', linkLabel:'Registrar',
      body: dashColsSvg(vg.serie7, dias) +
        '<div class="dp-stats">' + dashStat(vg.ingresos, 'Ingresos') + dashStat(vg.salidas, 'Salidas') + dashStat(vg.transferencias, 'Transfer.') + dashStat(vg.porRetornar, 'Por retornar', vg.porRetornar > 0 ? 'warn' : '') + '</div>'
    }));
  }

  if (m.despachos) {
    var dp = m.despachos;
    paneles.push(dashPanel({span:4, icon:'fa-truck-medical', titulo:'Despachos', sub:_dashPlural(dp.total, 'despacho registrado', 'despachos registrados'), sec:'despachos', linkLabel:'Registrar', onclick:'navigateTo(\'despachos\');despAbrirRegistro()',
      body: dashColsSvg(dp.serie7, dias) +
        '<div style="font-size:0.74em;font-weight:700;color:var(--text-light)">Por categoría</div>' + dashBars(dp.porCategoria)
    }));
  }

  if (m.correos) {
    var cc = m.correos;
    paneles.push(dashPanel({span:4, icon:'fa-at', titulo:'Correos corporativos', sub:'Personal con correo activo', sec:'consultas', linkLabel:'Consultar',
      body: '<div class="dp-stats">' + dashStat(cc.activos, 'Activos', 'good') + dashStat(cc.deBaja, 'De baja') + dashStat(cc.accesosActivos, 'Accesos') + '</div>' +
        '<div style="font-size:0.74em;font-weight:700;color:var(--text-light)">Activos por área</div>' + dashBars(cc.porArea)
    }));
  }

  if (m.usuarios) {
    var us = m.usuarios;
    paneles.push(dashPanel({span:4, icon:'fa-users', titulo:'Usuarios del sistema', sub:_dashPlural(us.admins, 'administrador', 'administradores'), sec:'usuarios', linkLabel:'Gestionar',
      body: dashRing([
        {label:'Activos', n:us.activos, color:'var(--primary)'},
        {label:'Inactivos', n:us.inactivos, color:DASH_COLORES.neutro}
      ], us.total, 'usuarios')
    }));
  }

  if (m.programacion) {
    var pg = m.programacion;
    paneles.push(dashPanel({span:4, icon:'fa-code', titulo:'Programación', sub:'Recursos técnicos registrados', sec:'programacion', linkLabel:'Abrir',
      body: '<div class="dp-stats">' + dashStat(pg.programas, 'Programas') + dashStat(pg.ips, 'IP y claves') + dashStat(pg.webs, 'Sitios web') + '</div>'
    }));
  }

  if (m.configuracion) {
    var cf = m.configuracion;
    paneles.push(dashPanel({span:4, icon:'fa-gear', titulo:'Configuración', sub:'Catálogos del sistema', sec:'cfg_plataformas', linkLabel:'Configurar',
      body: '<div class="dp-stats">' + dashStat(cf.plataformas, 'Plataformas') + dashStat(cf.secciones, 'Secciones') + dashStat(cf.tiposEquipo, 'Tipos de equipo') + dashStat(cf.plataformasSoporte, 'Plat. soporte') + dashStat(cf.sedes, 'Sedes') + '</div>'
    }));
  }

  if (m.notas || m.claves) {
    paneles.push(dashPanel({span:4, icon:'fa-user-shield', titulo:'Mi espacio', sub:'Privado: solo tú lo ves', sec:'perfil', linkLabel:'Mi perfil',
      body: '<div class="dp-stats">' + dashStat(m.notas ? m.notas.total : 0, 'Notas') + dashStat(m.claves ? m.claves.total : 0, 'Claves') + '</div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
        '<button class="btn btn-outline btn-sm" onclick="navigateTo(\'notas\')"><i class="fa-solid fa-note-sticky"></i> Notas</button>' +
        '<button class="btn btn-outline btn-sm" onclick="navigateTo(\'claves\')"><i class="fa-solid fa-key"></i> Claves</button>' +
        '<button class="btn btn-outline btn-sm" onclick="showChangePasswordModal()"><i class="fa-solid fa-lock"></i> Contraseña</button></div>'
    }));
  }

  var spans = _dashEmpaquetar(paneles);
  var gridHtml = '<div class="dash-grid">' + paneles.map(function(p, i){ return p.html(i, spans[i]); }).join('') + '</div>';

  page.innerHTML = '<div class="dash">' + hero + (kpis.length ? kpiHtml : '') + gridHtml +
    '<div class="dash-foot">Solo se muestran los módulos a los que tienes acceso.</div></div>';

  animarDashboard(page);
}

// Primera sección de solicitudes disponible para el usuario
function _dashPrimeraSolicitud() {
  var orden = [['SolicitudCredenciales','credenciales'],['SolicitudEquipos','equipos'],['SolicitudSoporte','soporte'],['SolicitudVacaciones','vacaciones']];
  for (var i = 0; i < orden.length; i++) if (hasAccess(orden[i][0])) return orden[i][1];
  return 'dashboard';
}

// Conteo animado de cifras y trazado de anillos
function animarDashboard(root) {
  var sinMov = _dashMotionOff();
  var nums = root.querySelectorAll('[data-count]');
  var dur = 900, t0 = null;
  function fin(el){ el.textContent = _dashNum(el.getAttribute('data-count')); }
  if (sinMov || !window.requestAnimationFrame) {
    Array.prototype.forEach.call(nums, fin);
  } else {
    var paso = function(ts){
      if (!t0) t0 = ts;
      var p = Math.min(1, (ts - t0) / dur);
      var e = 1 - Math.pow(1 - p, 3);
      Array.prototype.forEach.call(nums, function(el){
        var objetivo = Number(el.getAttribute('data-count')) || 0;
        el.textContent = _dashNum(Math.round(objetivo * e));
      });
      if (p < 1 && document.body.contains(root)) requestAnimationFrame(paso);
      else Array.prototype.forEach.call(nums, fin);
    };
    setTimeout(function(){ requestAnimationFrame(paso); }, 180);
  }
  // Anillos: de 0 al valor real (transición CSS)
  var segs = root.querySelectorAll('.ring-seg');
  var aplicar = function(){
    Array.prototype.forEach.call(segs, function(c){
      var len = c.getAttribute('data-len'), C = Number(c.getAttribute('data-c')) || 0;
      c.style.strokeDasharray = len + ' ' + (C - Number(len)).toFixed(2);
    });
  };
  if (sinMov) aplicar(); else setTimeout(aplicar, 320);

  // Teclado: Enter activa KPI
  Array.prototype.forEach.call(root.querySelectorAll('.dash-kpi'), function(k){
    k.addEventListener('keydown', function(ev){ if (ev.key === 'Enter') k.click(); });
  });
}


// =====================================================
// CHAT CON IA (ChatAI)
// Conversación, búsqueda e imágenes con varios asistentes.
// Si un modelo se queda sin créditos, el servidor cambia solo a otro.
// El historial guarda solo las consultas del día.
// =====================================================
var CHAT_MODOS = [
  { id: 'texto',    label: 'Conversación', icon: 'fa-comments' },
  { id: 'busqueda', label: 'Búsqueda',     icon: 'fa-magnifying-glass' },
  { id: 'imagen',   label: 'Imágenes',     icon: 'fa-image' }
];
var CHAT_SUGERENCIAS = {
  texto: [
    { t: '¿Cómo solicito mis vacaciones en el sistema?', i: 'fa-umbrella-beach' },
    { t: 'Redacta un correo formal para pedir soporte por una laptop que no enciende', i: 'fa-envelope' },
    { t: 'Explícame cómo usar BUSCARV en Excel con un ejemplo', i: 'fa-table' },
    { t: 'Dame 5 consejos para evitar el estrés en el trabajo', i: 'fa-heart-pulse' }
  ],
  busqueda: [
    { t: '¿Qué dice la evidencia sobre las pausas activas en oficina?', i: 'fa-person-walking' },
    { t: '¿La vitamina D ayuda a prevenir infecciones respiratorias?', i: 'fa-sun' },
    { t: 'Últimas recomendaciones de ergonomía para trabajo con computadora', i: 'fa-chair' },
    { t: 'Beneficios comprobados de la hidratación en la concentración', i: 'fa-glass-water' }
  ],
  imagen: [
    { t: 'Ilustración minimalista de un equipo de salud colaborando, colores verde azulado', i: 'fa-users' },
    { t: 'Afiche sobre lavado de manos, estilo plano y amigable', i: 'fa-hands-bubbles' },
    { t: 'Icono 3D de una cápsula médica sobre fondo blanco', i: 'fa-capsules' },
    { t: 'Fotografía de una oficina moderna con plantas y luz natural', i: 'fa-seedling' }
  ]
};

var _chat = { modo: 'texto', sel: { texto: '', busqueda: '', imagen: '' }, conv: null, datos: null, enviando: false };

function chatAIVisible() {
  if (!currentUser) return false;
  var cfg = currentConfig || {};
  if (currentUser.rol === 'Administrador') return true;
  if (String(cfg.ChatAIActivo || 'Si').toLowerCase() === 'no') return false;
  return String(cfg.ChatAIParaTodos || 'Si').toLowerCase() !== 'no' || hasAccess('ChatAI');
}

// Carga perezosa de las librerías de Markdown (solo al abrir el chat)
var _chatLibsPromesa = null;
function _chatCargarLibs() {
  if (window.marked && window.DOMPurify) return Promise.resolve();
  if (_chatLibsPromesa) return _chatLibsPromesa;
  function cargar(src) {
    return new Promise(function(res) {
      var s = document.createElement('script');
      s.src = src; s.async = true; s.onload = res; s.onerror = res;
      document.head.appendChild(s);
    });
  }
  _chatLibsPromesa = Promise.all([
    cargar('https://cdnjs.cloudflare.com/ajax/libs/marked/12.0.2/marked.min.js'),
    cargar('https://cdnjs.cloudflare.com/ajax/libs/dompurify/3.1.6/purify.min.js')
  ]);
  return _chatLibsPromesa;
}

// Markdown seguro → HTML (con respaldo simple si no cargaron las librerías)
function chatMd(texto) {
  texto = String(texto || '');
  var html;
  if (window.marked && window.DOMPurify) {
    try {
      html = window.DOMPurify.sanitize(window.marked.parse(texto, { breaks: true, gfm: true }));
    } catch(e) { html = null; }
  }
  if (!html) {
    html = escapeHtml(texto)
      .replace(/```([\s\S]*?)```/g, function(m, c) { return '<pre><code>' + c.replace(/^\w*\n/, '') + '</code></pre>'; })
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\n/g, '<br>');
  }
  var tmp = document.createElement('div');
  tmp.innerHTML = html;
  Array.prototype.forEach.call(tmp.querySelectorAll('a'), function(a) { a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener'); });
  Array.prototype.forEach.call(tmp.querySelectorAll('table'), function(t) {
    var w = document.createElement('div'); w.className = 'chat-table-wrap';
    t.parentNode.insertBefore(w, t); w.appendChild(t);
  });
  return tmp.innerHTML;
}

function _chatGuardarPrefs() {
  try { localStorage.setItem('chatai_prefs', JSON.stringify({ modo: _chat.modo, sel: _chat.sel })); } catch(e) {}
}
function _chatLeerPrefs() {
  try {
    var p = JSON.parse(localStorage.getItem('chatai_prefs') || 'null');
    if (p && p.modo) _chat.modo = p.modo;
  } catch(e) {}
}

function renderChatAI(page) {
  _chatLeerPrefs();
  _chatCargarLibs();
  document.getElementById('contentBody').classList.add('content-chat');
  page.innerHTML =
    '<div class="chat-shell">' +
      '<aside class="chat-side" id="chatSide">' +
        '<button class="btn btn-primary btn-block" onclick="chatNueva()"><i class="fa-solid fa-plus"></i> Nueva conversación</button>' +
        '<div class="chat-side-label">Hoy</div>' +
        '<div class="chat-conv-list" id="chatConvList"><div class="chat-side-empty">Cargando…</div></div>' +
        '<div class="chat-side-foot">' +
          '<div class="chat-side-note"><i class="fa-regular fa-clock"></i> El historial guarda solo las consultas de hoy y se borra cada día a medianoche.</div>' +
          '<details class="chat-web"><summary><i class="fa-solid fa-arrow-up-right-from-square"></i> Versiones web gratuitas</summary><div id="chatWebLinks"></div></details>' +
        '</div>' +
      '</aside>' +
      '<div class="chat-side-backdrop" onclick="chatToggleSide(false)"></div>' +
      '<section class="chat-main">' +
        '<header class="chat-top">' +
          '<button class="icon-btn chat-side-btn" onclick="chatToggleSide()" aria-label="Conversaciones de hoy"><i class="fa-solid fa-clock-rotate-left"></i></button>' +
          '<div class="chat-modes" role="tablist" id="chatModes"></div>' +
          '<div class="chat-usage" id="chatUsage"></div>' +
        '</header>' +
        '<div class="chat-models" id="chatModels"></div>' +
        '<div class="chat-msgs" id="chatMsgs"></div>' +
        '<div class="chat-composer">' +
          '<div class="chat-input-wrap">' +
            '<textarea id="chatInput" rows="1" placeholder="Escribe tu consulta…" oninput="chatAutoSize(this)" onkeydown="chatTecla(event)"></textarea>' +
            '<button class="chat-send" id="chatSend" onclick="chatEnviar()" aria-label="Enviar"><i class="fa-solid fa-arrow-up"></i></button>' +
          '</div>' +
          '<div class="chat-hint"><span><i class="fa-solid fa-shield-halved"></i> No escribas DNI, contraseñas ni datos de pacientes.</span><span class="chat-hint-keys">Enter envía · Shift+Enter nueva línea · La IA puede equivocarse.</span></div>' +
        '</div>' +
      '</section>' +
    '</div>';
  chatPintarModos();
  chatCargarInicio(true);
}

function chatCargarInicio(primeraVez) {
  google.script.run.withSuccessHandler(function(r) {
    if (currentSection !== 'chatai') return;
    if (!r || !r.success) {
      document.getElementById('chatMsgs').innerHTML = '<div class="chat-welcome"><div class="chat-welcome-ico"><i class="fa-solid fa-lock"></i></div><h3>' + escapeHtml((r && r.message) || 'No se pudo cargar el chat.') + '</h3></div>';
      document.getElementById('chatConvList').innerHTML = '';
      return;
    }
    _chat.datos = r;
    chatPintarUso();
    chatPintarModos();
    chatPintarModelos();
    chatPintarConversaciones();
    chatPintarEnlaces();
    if (primeraVez) {
      if (r.conversaciones.length) chatAbrirConversacion(r.conversaciones[0].id);
      else chatPintarBienvenida();
    }
  }).withFailureHandler(function(e) {
    document.getElementById('chatMsgs').innerHTML = '<div class="chat-welcome"><h3>Error: ' + escapeHtml(e.message) + '</h3></div>';
  }).chatAIInicio(currentUser.id, currentUser.usuario);
}

function chatPintarModos() {
  var el = document.getElementById('chatModes');
  if (!el) return;
  var modos = (_chat.datos && _chat.datos.modos) || { texto: true, busqueda: true, imagen: true };
  el.innerHTML = CHAT_MODOS.map(function(m) {
    var off = modos[m.id] === false;
    return '<button class="chat-mode' + (m.id === _chat.modo ? ' active' : '') + (off ? ' off' : '') + '" role="tab" onclick="chatCambiarModo(\'' + m.id + '\')"' +
      (off ? ' title="Sin modelos gratuitos disponibles ahora: use la versión web"' : '') + '><i class="fa-solid ' + m.icon + '"></i><span>' + m.label + '</span></button>';
  }).join('');
  chatActualizarComposer();
}

function chatModoDisponible() {
  var modos = (_chat.datos && _chat.datos.modos) || null;
  return !modos || modos[_chat.modo] !== false;
}

// Habilita o bloquea el cuadro de texto según haya modelos para el modo actual
function chatActualizarComposer() {
  var inp = document.getElementById('chatInput'), btn = document.getElementById('chatSend');
  if (!inp) return;
  var ok = chatModoDisponible();
  inp.disabled = !ok;
  if (btn && !_chat.enviando) btn.disabled = !ok;
  inp.placeholder = !ok ? 'Sin modelos disponibles en este modo: use una versión web.'
    : (_chat.modo === 'imagen' ? 'Describe la imagen que quieres crear…' : (_chat.modo === 'busqueda' ? 'Pregunta algo para investigar con fuentes…' : 'Escribe tu consulta…'));
}

// Botones a las versiones web gratuitas del modo actual (se abren con la cuenta del propio usuario)
function chatHtmlEnlacesWeb(cat, titulo) {
  var lista = ((_chat.datos && _chat.datos.enlaces) || []).filter(function(l) { return l.cat === cat || (cat === 'busqueda' && l.cat === 'texto'); });
  if (!lista.length) return '';
  return '<div class="chat-weblinks"><span>' + escapeHtml(titulo || 'Versiones web gratuitas:') + '</span>' + lista.map(function(l) {
    return '<a href="' + escapeHtml(l.url) + '" target="_blank" rel="noopener">' + escapeHtml(l.nombre) + ' <i class="fa-solid fa-arrow-up-right-from-square"></i></a>';
  }).join('') + '</div>';
}

function chatCambiarModo(modo) {
  _chat.modo = modo;
  _chatGuardarPrefs();
  chatPintarModos();
  chatPintarModelos();
  var msgs = document.getElementById('chatMsgs');
  if (msgs && msgs.querySelector('.chat-welcome')) chatPintarBienvenida();
}

function chatPintarUso() {
  var d = _chat.datos, el = document.getElementById('chatUsage');
  if (!d || !el) return;
  var pct = Math.min(100, Math.round(d.usadas * 100 / Math.max(1, d.limite)));
  el.innerHTML = '<span class="chat-usage-txt">' + d.usadas + '/' + d.limite + ' hoy</span><span class="chat-usage-bar"><i style="width:' + pct + '%;' + (pct >= 90 ? 'background:var(--danger)' : (pct >= 70 ? 'background:var(--warning)' : '')) + '"></i></span>';
  el.title = d.esAdmin ? 'Consultas de hoy (el administrador no tiene límite)' : 'Consultas usadas hoy';
}

function chatPintarModelos() {
  var d = _chat.datos, el = document.getElementById('chatModels');
  if (!el || !d) return;
  if (!chatModoDisponible()) {
    el.innerHTML = '<span class="chat-models-note warn"><i class="fa-solid fa-circle-info"></i> No hay modelos gratuitos disponibles ahora para este modo.</span>';
    chatActualizarComposer();
    return;
  }
  // Modo automático fijo: el sistema elige el modelo recomendado para cada consulta.
  // Los modelos se muestran solo como referencia (no se pueden seleccionar).
  var lista = d.asistentes.filter(function(a) { return a.cat === _chat.modo; });
  if (_chat.modo === 'busqueda') lista = lista.concat(d.asistentes.filter(function(a) { return a.cat === 'texto'; }));
  el.innerHTML =
    '<span class="chat-auto-pill"><span class="chip-ico" style="background:var(--primary)"><i class="fa-solid fa-wand-magic-sparkles"></i></span>Automático</span>' +
    '<span class="chat-auto-txt">Se elige el mejor modelo gratuito para cada consulta</span>' +
    '<span class="chat-auto-models" aria-label="Modelos disponibles">' + lista.map(function(a) {
      return '<span class="chip-ico" style="background:' + a.color + '" title="' + escapeHtml(a.nombre + ' · ' + a.marca + ' — disponible') + '"><i class="fa-solid ' + a.icono + '"></i></span>';
    }).join('') + '</span>';
  chatActualizarComposer();
}



function chatPintarEnlaces() {
  var el = document.getElementById('chatWebLinks');
  if (!el || !_chat.datos) return;
  el.innerHTML = _chat.datos.enlaces.map(function(l) {
    return '<a href="' + escapeHtml(l.url) + '" target="_blank" rel="noopener">' + escapeHtml(l.nombre) + ' <i class="fa-solid fa-arrow-up-right-from-square"></i></a>';
  }).join('') + '<p>Se abren en una pestaña nueva con su propia cuenta gratuita.</p>';
}

function chatPintarConversaciones() {
  var el = document.getElementById('chatConvList');
  if (!el || !_chat.datos) return;
  var convs = _chat.datos.conversaciones || [];
  if (!convs.length) { el.innerHTML = '<div class="chat-side-empty">Aún no hay conversaciones hoy.</div>'; return; }
  var iconos = { texto: 'fa-comments', busqueda: 'fa-magnifying-glass', imagen: 'fa-image' };
  el.innerHTML = convs.map(function(c) {
    return '<div class="chat-conv' + (c.id === _chat.conv ? ' active' : '') + '" onclick="chatAbrirConversacion(\'' + c.id + '\')" tabindex="0">' +
      '<i class="fa-solid ' + (iconos[c.cat] || 'fa-comments') + '"></i>' +
      '<div class="chat-conv-txt"><b>' + escapeHtml(c.titulo || 'Conversación') + '</b><span>' + escapeHtml(c.hora || '') + '</span></div>' +
      '<button class="chat-conv-del" onclick="event.stopPropagation();chatEliminarConversacion(\'' + c.id + '\')" aria-label="Eliminar"><i class="fa-regular fa-trash-can"></i></button></div>';
  }).join('');
}

function chatPintarBienvenida() {
  var el = document.getElementById('chatMsgs');
  if (!el) return;
  var nombre = String((currentUser && currentUser.nombre) || '').trim().split(/\s+/)[0] || '';
  var titulos = { texto: '¿En qué te ayudo hoy' + (nombre ? ', ' + escapeHtml(nombre) : '') + '?', busqueda: '¿Qué quieres investigar?', imagen: '¿Qué imagen creamos?' };
  var subt = { texto: 'Resuelve dudas, redacta textos, explica procesos del sistema o problemas técnicos.',
               busqueda: 'Busca en internet o en estudios científicos y te muestra las fuentes.',
               imagen: 'Describe la imagen con detalle: estilo, colores, objetos y fondo.' };
  el.innerHTML = '<div class="chat-welcome">' +
    '<div class="chat-welcome-ico"><i class="fa-solid fa-heart-pulse"></i></div>' +
    (chatModoDisponible()
      ? '<h3>' + titulos[_chat.modo] + '</h3><p>' + subt[_chat.modo] + '</p>' +
        '<div class="chat-sugs">' + (CHAT_SUGERENCIAS[_chat.modo] || []).map(function(s, i) {
          return '<button class="chat-sug" style="--i:' + i + '" onclick="chatUsarSugerencia(this)" data-t="' + escapeHtml(s.t) + '"><i class="fa-solid ' + s.i + '"></i><span>' + escapeHtml(s.t) + '</span></button>';
        }).join('') + '</div>' +
        chatHtmlEnlacesWeb(_chat.modo, '¿Prefieres la versión web? Gratis con tu cuenta:')
      : '<h3>Sin modelos gratuitos disponibles ahora</h3><p>Los modelos gratuitos de este modo se quedaron sin cuota por hoy o no están configurados. Puedes usar gratis su versión web con tu propia cuenta:</p>' +
        chatHtmlEnlacesWeb(_chat.modo, '')) +
    '</div>';
}

function chatUsarSugerencia(btn) {
  var inp = document.getElementById('chatInput');
  inp.value = btn.getAttribute('data-t');
  chatAutoSize(inp);
  chatEnviar();
}

function chatNueva() {
  _chat.conv = null;
  chatPintarConversaciones();
  chatPintarBienvenida();
  chatToggleSide(false);
  var inp = document.getElementById('chatInput'); if (inp) inp.focus();
}

function chatToggleSide(forzar) {
  var s = document.querySelector('.chat-shell');
  if (!s) return;
  var abrir = (typeof forzar === 'boolean') ? forzar : !s.classList.contains('side-open');
  s.classList.toggle('side-open', abrir);
}

function chatAutoSize(el) {
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, 180) + 'px';
}

function chatTecla(ev) {
  if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); chatEnviar(); }
}

function chatAbrirConversacion(id) {
  _chat.conv = id;
  chatPintarConversaciones();
  chatToggleSide(false);
  var el = document.getElementById('chatMsgs');
  el.innerHTML = '<div class="chat-loading"><div class="loader loader-dark"></div></div>';
  google.script.run.withSuccessHandler(function(r) {
    if (_chat.conv !== id) return;
    if (!r || !r.success) { el.innerHTML = '<div class="chat-welcome"><h3>' + escapeHtml((r && r.message) || 'No se pudo abrir.') + '</h3></div>'; return; }
    el.innerHTML = '';
    if (r.mensajes.length) {
      var cat = r.mensajes[0].cat;
      if (cat && cat !== _chat.modo) { _chat.modo = cat; chatPintarModos(); chatPintarModelos(); }
    }
    r.mensajes.forEach(function(m) { chatAgregarMensaje(m, false); });
    chatScrollFin(false);
  }).withFailureHandler(function(e) { el.innerHTML = '<div class="chat-welcome"><h3>Error: ' + escapeHtml(e.message) + '</h3></div>'; })
    .chatAIConversacion(currentUser.id, currentUser.usuario, id);
}

async function chatEliminarConversacion(id) {
  var ok = await confirmSystem('¿Eliminar esta conversación de hoy?', { titulo: 'Eliminar conversación', textoConfirmar: 'Eliminar', peligro: true });
  if (!ok) return;
  google.script.run.withSuccessHandler(function(r) {
    if (r && r.success) {
      _chat.datos.conversaciones = _chat.datos.conversaciones.filter(function(c) { return c.id !== id; });
      if (_chat.conv === id) chatNueva(); else chatPintarConversaciones();
    } else showToast((r && r.message) || 'No se pudo eliminar', 'error');
  }).chatAIEliminarConversacion(currentUser.id, currentUser.usuario, id);
}

function chatScrollFin(suave) {
  var el = document.getElementById('chatMsgs');
  if (!el) return;
  el.scrollTo({ top: el.scrollHeight, behavior: suave ? 'smooth' : 'auto' });
}

function _chatAsistenteInfo(nombre) {
  var d = _chat.datos || { asistentes: [] };
  return d.asistentes.filter(function(a) { return a.nombre === nombre; })[0] || { color: 'var(--primary)', icono: 'fa-robot' };
}

// Pinta un mensaje. m: {rol, contenido, asistente, modelo, proveedor, hora, imagen, imagenData, fuentes, cat}
function chatAgregarMensaje(m, animar, extra) {
  var el = document.getElementById('chatMsgs');
  var w = el.querySelector('.chat-welcome'); if (w) w.remove();
  var div = document.createElement('div');
  if (m.rol === 'user') {
    div.className = 'chat-msg user' + (animar ? ' entra' : '');
    div.innerHTML = '<div class="chat-bubble">' + escapeHtml(m.contenido).replace(/\n/g, '<br>') + '</div>';
    el.appendChild(div);
    return div;
  }
  var info = _chatAsistenteInfo(m.asistente);
  div.className = 'chat-msg ai' + (animar ? ' entra' : '');
  var aviso = '';
  if (extra && extra.recomendacion) {
    aviso += '<div class="chat-reco"><i class="fa-solid ' + escapeHtml(extra.recomendacion.icono || 'fa-wand-magic-sparkles') + '"></i> ' +
      escapeHtml(extra.recomendacion.etiqueta) + ' · elegido automáticamente</div>';
  }
  if (extra && extra.cambio) {
    var motivos = (extra.cambios || []).map(function(c) { return c.asistente + ': ' + c.motivo.toLowerCase(); });
    var unicos = motivos.filter(function(x, i) { return motivos.indexOf(x) === i; }).slice(0, 3);
    aviso += '<div class="chat-switch"><i class="fa-solid fa-shuffle"></i><span class="chat-switch-txt">El modelo recomendado' +
      (extra.asistentePedido ? ' (<b>' + escapeHtml(extra.asistentePedido) + '</b>)' : '') +
      ' no pudo responder; respondió <b>' + escapeHtml(m.asistente) + '</b>' + (unicos.length ? ' <span>(' + escapeHtml(unicos.join(' · ')) + ')</span>' : '') + '</span></div>';
  }
  var cuerpo = '';
  if (m.imagen || m.imagenData) {
    var imgId = 'chatimg_' + (m.id || Math.random().toString(36).slice(2));
    cuerpo += '<div class="chat-img"><img id="' + imgId + '" alt="Imagen generada" ' + (m.imagenData ? 'src="' + m.imagenData + '"' : '') + '>' +
      (m.imagenData ? '' : '<div class="chat-img-load"><div class="loader loader-dark"></div></div>') +
      '<a class="chat-img-dl btn btn-sm btn-outline" ' + (m.imagenData ? 'href="' + m.imagenData + '"' : '') + ' download="imagen-ia.png" id="' + imgId + '_dl"><i class="fa-solid fa-download"></i> Descargar</a></div>';
    if (!m.imagenData && m.imagen) _chatCargarImagen(m.imagen, imgId);
    var detalle = String(m.contenido || '').replace(/^Imagen generada\s*/, '');
    if (detalle) cuerpo += '<div class="chat-md chat-img-prompt">' + chatMd(detalle) + '</div>';
  } else {
    cuerpo += '<div class="chat-md">' + chatMd(m.contenido) + '</div>';
  }
  var google = (m.fuentes || []).filter(function(f) { return f.google; })[0];
  var fuentesReales = (m.fuentes || []).filter(function(f) { return !f.google; });
  if (fuentesReales.length) {
    cuerpo += '<div class="chat-sources"><div class="chat-sources-t"><i class="fa-solid fa-book-open"></i> Fuentes</div>' +
      fuentesReales.slice(0, 10).map(function(f, i) {
        var dominio = '';
        try { dominio = new URL(f.url).hostname.replace(/^www\./, ''); } catch(e) {}
        return '<a class="chat-source" href="' + escapeHtml(f.url || '#') + '" target="_blank" rel="noopener"><span class="n">' + (i + 1) + '</span>' +
          '<span class="t"><b>' + escapeHtml(f.titulo || f.url) + '</b><small>' + escapeHtml(f.detalle || dominio) + '</small></span></a>';
      }).join('') + '</div>';
  }
  if (google) {
    cuerpo += '<a class="chat-google" href="' + escapeHtml(google.url) + '" target="_blank" rel="noopener"><i class="fa-brands fa-google"></i> Buscar en Google <i class="fa-solid fa-arrow-up-right-from-square"></i></a>';
  }
  div.innerHTML = '<div class="chat-avatar" style="background:' + info.color + '"><i class="fa-solid ' + info.icono + '"></i></div>' +
    '<div class="chat-ai-body">' +
      '<div class="chat-meta"><b>' + escapeHtml(m.asistente || 'IA') + '</b><span>' + escapeHtml([m.proveedor, m.modelo].filter(Boolean).join(' · ')) + '</span><span>' + escapeHtml(m.hora || '') + '</span>' +
        (extra && extra.ms ? '<span class="chat-ms" title="Tiempo de respuesta"><i class="fa-solid fa-bolt"></i> ' + (extra.ms / 1000).toFixed(1).replace('.', ',') + ' s</span>' : '') + '</div>' +
      aviso + cuerpo +
      (m.imagen || m.imagenData ? '' : '<div class="chat-actions"><button class="chat-act" onclick="chatCopiar(this)" title="Copiar respuesta"><i class="fa-regular fa-copy"></i> Copiar</button></div>') +
    '</div>';
  div._texto = m.contenido;
  el.appendChild(div);
  if (animar) {
    var bloques = div.querySelectorAll('.chat-md > *');
    Array.prototype.forEach.call(bloques, function(b, i) { b.style.animationDelay = Math.min(i * 45, 900) + 'ms'; b.classList.add('chat-reveal'); });
  }
  return div;
}

function _chatCargarImagen(fileId, imgId) {
  google.script.run.withSuccessHandler(function(r) {
    var img = document.getElementById(imgId), dl = document.getElementById(imgId + '_dl');
    if (!img) return;
    var load = img.parentNode.querySelector('.chat-img-load'); if (load) load.remove();
    if (r && r.success) { img.src = r.dataUri; if (dl) dl.href = r.dataUri; }
    else img.parentNode.innerHTML = '<div class="chat-img-missing"><i class="fa-regular fa-image"></i> ' + escapeHtml((r && r.message) || 'Imagen no disponible') + '</div>';
  }).chatAIImagen(currentUser.id, currentUser.usuario, fileId);
}

function chatCopiar(btn) {
  var msg = btn.closest('.chat-msg');
  var texto = msg && msg._texto ? msg._texto : '';
  var ok = function() { btn.innerHTML = '<i class="fa-solid fa-check"></i> Copiado'; setTimeout(function() { btn.innerHTML = '<i class="fa-regular fa-copy"></i> Copiar'; }, 1600); };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(texto).then(ok, function() { _chatCopiarRespaldo(texto); ok(); });
  else { _chatCopiarRespaldo(texto); ok(); }
}
function _chatCopiarRespaldo(t) {
  var ta = document.createElement('textarea'); ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch(e) {} ta.remove();
}

// Mensaje de error del chat. Al administrador le muestra los pasos o el detalle técnico.
function chatHtmlError(r) {
  r = r || {};
  var html = '<div class="chat-error">' + escapeHtml(r.message || 'No se pudo obtener respuesta.') + '</div>';
  if (r.sinModelos) html += chatHtmlEnlacesWeb(_chat.modo, 'Abrir gratis en la web:');
  var admin = r.esAdmin || (currentUser && currentUser.rol === 'Administrador');
  if (r.sinAutorizacion && admin) {
    html += '<div class="chat-auth">' +
      '<b><i class="fa-solid fa-key"></i> Cómo autorizar el Chat IA (una sola vez)</b>' +
      '<ol><li>Abra el proyecto en el editor de <b>Apps Script</b>.</li>' +
      '<li>Si el proyecto tiene la lista <code>oauthScopes</code> en <b>appsscript.json</b> (Configuración del proyecto → «Mostrar el archivo de manifiesto»), agregue: <code>https://www.googleapis.com/auth/script.external_request</code> y <code>https://www.googleapis.com/auth/script.scriptapp</code>.</li>' +
      '<li>En la barra superior elija la función <code>autorizarChatAI</code> y pulse <b>Ejecutar</b>.</li>' +
      '<li>Acepte los permisos que pide Google (conectarse a servicios externos, Drive y activadores).</li>' +
      '<li><b>Implementar → Gestionar implementaciones → Editar</b> → Versión: <b>Nueva versión</b> → «Ejecutar como: <b>Yo</b>» → <b>Implementar</b>.</li>' +
      '<li>Recargue esta página y vuelva a escribir su consulta.</li></ol></div>';
  } else if (admin && r.cambios && r.cambios.length) {
    html += '<details class="chat-diag"><summary>Ver detalle técnico (' + r.cambios.length + ' intentos)</summary><ul>' +
      r.cambios.map(function(c) {
        return '<li><b>' + escapeHtml(c.asistente) + '</b> <code>' + escapeHtml(c.modelo) + '</code> — ' + escapeHtml(c.motivo) +
          (c.detalle ? '<br><small>' + escapeHtml(c.detalle) + '</small>' : '') + '</li>';
      }).join('') + '</ul><a href="#" onclick="navigateTo(\'cfg_ia\');return false;">Ir a Configuración → Inteligencia Artificial</a></details>';
  }
  return html;
}

// Detecta datos personales antes de enviar a un proveedor externo
function _chatDatosSensibles(t) {
  var hallazgos = [];
  if (/\b\d{8}\b/.test(t)) hallazgos.push('un número de 8 dígitos (posible DNI)');
  if (/[^\s@]+@[^\s@]+\.[^\s@]{2,}/.test(t)) hallazgos.push('un correo electrónico');
  if (/\b(?:\d[ -]?){13,19}\b/.test(t)) hallazgos.push('un número de tarjeta o cuenta');
  if (/(contraseña|password|clave)\s*[:=]/i.test(t)) hallazgos.push('una contraseña');
  return hallazgos;
}

async function chatEnviar() {
  if (_chat.enviando) return;
  var inp = document.getElementById('chatInput');
  var texto = (inp.value || '').trim();
  if (!texto || !chatModoDisponible()) return;
  var sens = _chatDatosSensibles(texto);
  if (sens.length) {
    var seguir = await confirmSystem('Tu mensaje parece contener ' + sens.join(', ') + '. Los servicios de IA gratuitos pueden revisar las consultas. ¿Deseas enviarlo de todos modos?',
      { titulo: 'Datos personales', icono: '🛡️', textoConfirmar: 'Enviar igual', textoCancelar: 'Revisar mensaje' });
    if (!seguir) { inp.focus(); return; }
  }
  _chat.enviando = true;
  inp.value = ''; chatAutoSize(inp);
  var btn = document.getElementById('chatSend'); btn.disabled = true;
  chatAgregarMensaje({ rol: 'user', contenido: texto }, true);

  var sel = null;
  var pensando = document.createElement('div');
  pensando.className = 'chat-msg ai chat-typing entra';
  pensando.innerHTML = '<div class="chat-avatar" style="background:' + (sel ? sel.color : 'var(--primary)') + '"><i class="fa-solid ' + (sel ? sel.icono : 'fa-wand-magic-sparkles') + '"></i></div>' +
    '<div class="chat-ai-body"><div class="chat-meta"><b>' + escapeHtml(sel ? sel.nombre : 'Asistente') + '</b></div>' +
    '<div class="chat-thinking"><svg viewBox="0 0 120 24" aria-hidden="true"><path d="M2 14 H34 L40 4 L48 22 L54 9 L58 14 H118"/></svg><span>' +
    (_chat.modo === 'imagen' ? 'Generando la imagen… puede tardar hasta un minuto' : (_chat.modo === 'busqueda' ? 'Buscando e investigando…' : 'Pensando…')) + '</span></div></div>';
  document.getElementById('chatMsgs').appendChild(pensando);
  chatScrollFin(true);

  var payload = { conversacionId: _chat.conv || '', categoria: _chat.modo, texto: texto };   // modo automático: el servidor elige el modelo
  var fin = function() { _chat.enviando = false; btn.disabled = false; chatActualizarComposer(); if (pensando.parentNode) pensando.remove(); };

  // La consulta sale de inmediato; las librerías de formato se cargan en paralelo
  var libs = _chatCargarLibs();
  (function() {
    google.script.run.withSuccessHandler(function(r) { libs.then(function() {
      fin();
      if (currentSection !== 'chatai') return;
      if (!r || !r.success) {
        var err = document.createElement('div');
        err.className = 'chat-msg ai entra';
        err.innerHTML = '<div class="chat-avatar" style="background:var(--danger)"><i class="fa-solid fa-triangle-exclamation"></i></div>' +
          '<div class="chat-ai-body">' + chatHtmlError(r) + '</div>';
        document.getElementById('chatMsgs').appendChild(err);
        if (r && r.limite) { _chat.datos.usadas = _chat.datos.limite; chatPintarUso(); }
        if (!(r && r.limite)) { inp.value = texto; chatAutoSize(inp); }
        chatScrollFin(true);
        if (r && (r.sinModelos || (r.cambios && r.cambios.length))) chatCargarInicio(false);
        return;
      }
      var nueva = !_chat.conv;
      _chat.conv = r.conversacionId;
      chatAgregarMensaje(r.respuesta, true, r);
      chatScrollFin(true);
      _chat.datos.usadas = r.usadas;
      chatPintarUso();
      if (nueva) {
        _chat.datos.conversaciones.unshift({ id: r.conversacionId, titulo: r.titulo || texto.substring(0, 60), hora: r.respuesta.hora, cat: _chat.modo });
      }
      chatPintarConversaciones();
      // Guardar el historial en segundo plano (la respuesta ya está en pantalla)
      if (r.pendiente) google.script.run.withSuccessHandler(function() {}).withFailureHandler(function() {}).chatAIGuardarPendientes(currentUser.id, currentUser.usuario);
      if (r.cambio || (r.cambios && r.cambios.length)) setTimeout(function() { chatCargarInicio(false); }, 1500);
    }); }).withFailureHandler(function(e) {
      fin();
      showToast('Error de conexión: ' + e.message, 'error');
      inp.value = texto; chatAutoSize(inp);
    }).chatAIEnviar(currentUser.id, currentUser.usuario, payload);
  })();
}

// =====================================================
// CONFIGURACIÓN → INTELIGENCIA ARTIFICIAL (solo administrador)
// =====================================================
function renderConfigIA(page) {
  if (!currentUser || currentUser.rol !== 'Administrador') {
    page.innerHTML = '<div class="empty-state"><div class="empty-icon">🔒</div><p>Solo el administrador puede configurar la IA.</p></div>';
    return;
  }
  page.innerHTML = '<div class="empty-state"><div class="loader loader-dark"></div><p>Cargando configuración de IA…</p></div>';
  google.script.run.withSuccessHandler(function(r) {
    if (!r || !r.success) { page.innerHTML = '<div class="empty-state"><p>' + escapeHtml((r && r.message) || 'Error') + '</p></div>'; return; }
    window._iaCfg = r;
    page.innerHTML = construirConfigIA(r);
  }).withFailureHandler(function(e) { page.innerHTML = '<div class="empty-state"><p>Error: ' + escapeHtml(e.message) + '</p></div>'; })
    .chatAIObtenerConfigAdmin(currentUser.id, currentUser.usuario);
}

function _iaPlanBadge(plan) {
  if (plan === 'gratis') return '<span class="badge badge-success">Gratis</span>';
  if (plan === 'prueba') return '<span class="badge badge-info">Créditos de prueba</span>';
  return '<span class="badge badge-warning">De pago</span>';
}

function construirConfigIA(r) {
  var a = r.ajustes;
  var html = '';
  // Ajustes generales
  html += '<div class="config-section"><h4>🤖 Chat con Inteligencia Artificial</h4>' +
    '<div class="alert alert-info"><i class="fa-solid fa-lightbulb"></i><span>Para empezar <b>gratis</b> configure estas 4 claves: <b>Google AI Studio</b>, <b>Groq</b>, <b>GitHub Models</b> y <b>Cloudflare</b>. Con ellas funcionan ChatGPT, Gemini, DeepSeek, Grok, Llama, GPT-OSS, Flux y Leonardo. Claude, Perplexity, GPT Image e Ideogram solo funcionan con claves de pago.</span></div>' +
    '<div class="form-grid">' +
      '<div class="form-group"><label class="ia-switch-row"><span class="toggle-switch"><input type="checkbox" id="iaActivo"' + (a.activo ? ' checked' : '') + '><span class="toggle-slider"></span></span> Chat con IA activo</label></div>' +
      '<div class="form-group"><label class="ia-switch-row"><span class="toggle-switch"><input type="checkbox" id="iaParaTodos"' + (a.paraTodos ? ' checked' : '') + '><span class="toggle-slider"></span></span> Disponible para todos los usuarios</label>' +
        '<div class="field-hint"><i class="fa-solid fa-circle-info"></i> Si lo desactiva, solo lo verán los usuarios con la función «Chat con IA».</div></div>' +
      '<div class="form-group"><label class="ia-switch-row"><span class="toggle-switch"><input type="checkbox" id="iaSoloGratis"' + (a.soloGratis !== false ? ' checked' : '') + '><span class="toggle-slider"></span></span> Usar solo modelos gratuitos</label>' +
        '<div class="field-hint"><i class="fa-solid fa-circle-info"></i> Los proveedores de pago o de prueba no se usan ni se muestran a los usuarios, aunque tengan clave.</div></div>' +
      '<div class="form-group"><label>Consultas por usuario al día</label><input type="number" min="1" max="1000" class="form-input" id="iaLimite" value="' + a.limite + '">' +
        '<div class="field-hint"><i class="fa-solid fa-circle-info"></i> Protege la cuota gratuita, que es compartida por todos.</div></div>' +
      '<div class="form-group full-width"><label>Indicaciones adicionales para la IA (opcional)</label><textarea class="form-input" id="iaInstrucciones" rows="3" placeholder="Ej.: Somos una farmacéutica. Para soporte urgente llamar al anexo 204.">' + escapeHtml(a.instrucciones || '') + '</textarea></div>' +
    '</div>' +
    '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">' +
      '<button class="btn btn-primary" onclick="iaGuardarAjustes()"><i class="fa-solid fa-floppy-disk"></i> Guardar ajustes</button>' +
      (r.limpiezaAutomatica
        ? '<span class="badge badge-success" style="padding:7px 12px;">Limpieza diaria automática activa</span>'
        : '<button class="btn btn-outline" onclick="iaInstalarLimpieza()"><i class="fa-regular fa-clock"></i> Activar limpieza diaria automática</button>') +
      '<button class="btn btn-outline" onclick="iaAccion(\'chatAILimpiarAhora\')"><i class="fa-solid fa-broom"></i> Limpiar historial anterior</button>' +
      '<button class="btn btn-outline" onclick="iaAccion(\'chatAIRestablecerBloqueos\')"><i class="fa-solid fa-rotate"></i> Reactivar modelos agotados</button>' +
    '</div></div>';

  // Diagnóstico y autorización
  html += '<div class="config-section"><h4>🩺 Diagnóstico de conexión</h4>' +
    '<p style="font-size:0.84em;color:var(--text-light);margin:-4px 0 12px;">Prueba cada modelo configurado y muestra el motivo exacto si alguno falla. Si un modelo ya no existe, el sistema elige uno equivalente del catálogo del proveedor.</p>' +
    '<details class="chat-auth" style="margin-bottom:12px;"><summary><b><i class="fa-solid fa-key"></i> Primera vez: autorizar la conexión externa</b></summary>' +
      '<ol><li>Abra el proyecto en el editor de <b>Apps Script</b>.</li>' +
      '<li>Si el proyecto tiene la lista <code>oauthScopes</code> en <b>appsscript.json</b> (Configuración del proyecto → «Mostrar el archivo de manifiesto»), agregue: <code>https://www.googleapis.com/auth/script.external_request</code> y <code>https://www.googleapis.com/auth/script.scriptapp</code>.</li>' +
      '<li>Elija la función <code>autorizarChatAI</code> y pulse <b>Ejecutar</b>; acepte los permisos.</li>' +
      '<li><b>Implementar → Gestionar implementaciones → Editar</b> → Versión: <b>Nueva versión</b> → «Ejecutar como: <b>Yo</b>» → <b>Implementar</b>.</li></ol></details>' +
    '<button class="btn btn-primary" id="iaDiagBtn" onclick="iaDiagnosticar()"><i class="fa-solid fa-stethoscope"></i> Diagnosticar ahora</button>' +
    '<div id="iaDiagRes" style="margin-top:12px;"></div></div>';

  // Proveedores
  html += '<div class="config-section"><h4>🔑 Proveedores y claves de API</h4>' +
    '<p style="font-size:0.84em;color:var(--text-light);margin:-4px 0 14px;">Las claves se guardan en las Propiedades privadas del script: no aparecen en la hoja ni se envían al navegador.</p>' +
    '<div class="ia-prov-grid">' + r.proveedores.map(function(p) {
      return '<div class="ia-prov' + (p.listo ? ' listo' : '') + '">' +
        '<div class="ia-prov-head"><b>' + escapeHtml(p.nombre) + '</b>' + _iaPlanBadge(p.plan) + '</div>' +
        '<p class="ia-prov-nota">' + escapeHtml(p.nota) + '</p>' +
        '<a class="ia-prov-link" href="' + escapeHtml(p.claveUrl) + '" target="_blank" rel="noopener"><i class="fa-solid fa-key"></i> Obtener clave <i class="fa-solid fa-arrow-up-right-from-square"></i></a>' +
        '<input type="password" class="form-input" id="iaKey_' + p.id + '" placeholder="' + (p.clave ? escapeHtml(p.clave) + ' (guardada)' : 'Pegue aquí la clave') + '" autocomplete="off">' +
        (p.requiereCuenta ? '<input type="text" class="form-input" id="iaCuenta_' + p.id + '" value="' + escapeHtml(p.cuenta) + '" placeholder="ID de cuenta (Account ID)" style="margin-top:8px;">' : '') +
        '<div class="ia-prov-foot">' +
          '<label class="ia-switch-row small"><span class="toggle-switch"><input type="checkbox" id="iaProvAct_' + p.id + '"' + (p.activo ? ' checked' : '') + '><span class="toggle-slider"></span></span> Activo</label>' +
          '<span class="ia-prov-estado">' + (p.enUso ? '<i class="fa-solid fa-circle-check" style="color:var(--success)"></i> En uso'
              : (p.listo ? '<i class="fa-solid fa-circle-pause" style="color:var(--warning)"></i> No se usa (solo gratuitos)' : '<i class="fa-regular fa-circle" style="color:var(--text-faint)"></i> Sin configurar')) + '</span>' +
        '</div>' +
        '<div class="ia-prov-btns">' +
          '<button class="btn btn-sm btn-primary" onclick="iaGuardarProveedor(\'' + p.id + '\')"><i class="fa-solid fa-floppy-disk"></i> Guardar</button>' +
          (p.clave ? '<button class="btn btn-sm btn-outline" onclick="iaProbarProveedor(\'' + p.id + '\')"><i class="fa-solid fa-vial"></i> Probar</button>' +
                     '<button class="btn btn-sm btn-outline" onclick="iaQuitarClave(\'' + p.id + '\')" title="Quitar clave"><i class="fa-regular fa-trash-can"></i></button>' : '') +
        '</div>' +
        '<div class="ia-prov-res" id="iaRes_' + p.id + '"></div>' +
      '</div>';
    }).join('') + '</div></div>';

  // Asistentes
  var cats = [['texto', '💬 Conversación y texto'], ['busqueda', '🔎 Búsqueda e investigación'], ['imagen', '🎨 Imágenes y diseño']];
  html += '<div class="config-section"><h4>🧠 Asistentes y orden de respaldo</h4>' +
    '<p style="font-size:0.84em;color:var(--text-light);margin:-4px 0 14px;">Cada asistente prueba sus rutas en orden (proveedor|modelo). Si una se queda sin créditos, pasa a la siguiente y luego a los demás asistentes de la misma categoría. Puede editar los modelos cuando un proveedor publique versiones nuevas.</p>';
  cats.forEach(function(c) {
    var lista = r.asistentes.filter(function(x) { return x.cat === c[0]; });
    html += '<div class="ia-cat-t">' + c[1] + '</div><div class="ia-asis-grid">' + lista.map(function(x) {
      return '<div class="ia-asis">' +
        '<div class="ia-asis-head"><span class="chip-ico" style="background:' + x.color + '"><i class="fa-solid ' + x.icono + '"></i></span><b>' + escapeHtml(x.nombre) + '</b><small>' + escapeHtml(x.marca) + '</small>' +
          '<label class="ia-switch-row small" style="margin-left:auto;"><span class="toggle-switch"><input type="checkbox" id="iaAsisAct_' + x.id + '"' + (x.activo ? ' checked' : '') + '><span class="toggle-slider"></span></span></label></div>' +
        '<div class="ia-rutas">' + x.rutas.map(function(rt) {
          var est = !rt.listo ? '<span class="ia-r-st off">sin clave</span>' : (rt.enUso === false ? '<span class="ia-r-st off">de pago: no se usa</span>' : rt.bloqueo ? '<span class="ia-r-st warn" title="' + escapeHtml(rt.bloqueo) + '">' + escapeHtml(rt.bloqueo) + '</span>' : '<span class="ia-r-st ok">listo</span>');
          return '<div class="ia-ruta"><code>' + escapeHtml(rt.p) + '</code><span class="ia-r-m" title="' + (rt.orig ? 'Reemplaza a ' + escapeHtml(rt.orig) : '') + '">' + escapeHtml(rt.m) + (rt.orig ? ' <i class="fa-solid fa-wand-magic-sparkles" style="color:var(--primary)"></i>' : '') + '</span>' + est +
            (rt.uso ? '<span class="ia-r-uso" title="Consultas de hoy">' + rt.uso + '</span>' : '') +
            (rt.listo ? '<button class="chat-act" onclick="iaProbarRuta(this,\'' + rt.p + '\',\'' + escapeHtml(rt.m).replace(/'/g, '&#39;') + '\')" title="Probar"><i class="fa-solid fa-vial"></i></button>' : '') + '</div>';
        }).join('') + '</div>' +
        '<details class="ia-edit"><summary>Editar rutas</summary>' +
          '<textarea class="form-input" id="iaRutas_' + x.id + '" rows="' + Math.max(2, x.rutas.length) + '" spellcheck="false">' + escapeHtml(x.rutas.map(function(rt) { return rt.p + '|' + rt.m; }).join('\n')) + '</textarea>' +
          '<div class="field-hint">Una ruta por línea. Por defecto: ' + escapeHtml(x.rutasBase.join(' · ')) + '</div>' +
          '<div style="display:flex;gap:6px;margin-top:8px;"><button class="btn btn-sm btn-primary" onclick="iaGuardarAsistente(\'' + x.id + '\')">Guardar</button>' +
          '<button class="btn btn-sm btn-outline" onclick="iaGuardarAsistente(\'' + x.id + '\', true)">Restaurar por defecto</button></div>' +
        '</details>' +
        '<button class="btn btn-sm btn-outline ia-asis-save" onclick="iaGuardarAsistente(\'' + x.id + '\')">Guardar estado</button>' +
      '</div>';
    }).join('') + '</div>';
  });
  html += '</div>';
  return html;
}

function _iaRecargar() { var pc = document.getElementById('pageContent'); if (pc) renderConfigIA(pc); }

function iaGuardarAjustes() {
  showLoading('Guardando…');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading();
    showToast((r && r.message) || 'Listo', r && r.success ? 'success' : 'error');
    if (r && r.success) {
      currentConfig.ChatAIActivo = document.getElementById('iaActivo').checked ? 'Si' : 'No';
      currentConfig.ChatAIParaTodos = document.getElementById('iaParaTodos').checked ? 'Si' : 'No';
      buildMenu();
      var act = document.querySelector('[data-section="cfg_ia"]'); if (act) act.classList.add('active');
    }
  }).withFailureHandler(function(e) { hideLoading(); showToast('Error: ' + e.message, 'error'); })
    .chatAIGuardarAjustesGenerales(currentUser.id, currentUser.usuario, {
      activo: document.getElementById('iaActivo').checked,
      paraTodos: document.getElementById('iaParaTodos').checked,
      soloGratis: document.getElementById('iaSoloGratis').checked,
      limite: document.getElementById('iaLimite').value,
      instrucciones: document.getElementById('iaInstrucciones').value
    });
}

function iaGuardarProveedor(id, quitar) {
  var key = document.getElementById('iaKey_' + id);
  var cta = document.getElementById('iaCuenta_' + id);
  var datos = { clave: quitar ? '__BORRAR__' : (key ? key.value.trim() : ''), activo: document.getElementById('iaProvAct_' + id).checked };
  if (cta) datos.cuenta = cta.value.trim();
  showLoading('Guardando…');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading();
    showToast((r && r.message) || 'Listo', r && r.success ? 'success' : 'error');
    if (r && r.success) _iaRecargar();
  }).withFailureHandler(function(e) { hideLoading(); showToast('Error: ' + e.message, 'error'); })
    .chatAIGuardarProveedor(currentUser.id, currentUser.usuario, id, datos);
}

async function iaQuitarClave(id) {
  if (await confirmSystem('¿Quitar la clave de este proveedor? Sus modelos dejarán de usarse.', { titulo: 'Quitar clave', textoConfirmar: 'Quitar', peligro: true })) iaGuardarProveedor(id, true);
}

function _iaPrimeraRuta(provId) {
  var r = window._iaCfg; if (!r) return '';
  for (var i = 0; i < r.asistentes.length; i++) {
    for (var j = 0; j < r.asistentes[i].rutas.length; j++) if (r.asistentes[i].rutas[j].p === provId) return r.asistentes[i].rutas[j].m;
  }
  return '';
}

function iaProbarProveedor(provId) {
  var modelo = _iaPrimeraRuta(provId);
  var res = document.getElementById('iaRes_' + provId);
  if (!modelo && provId !== 'consensus' && provId !== 'tavily') { res.innerHTML = '<span class="ia-r-st off">Ningún asistente usa este proveedor</span>'; return; }
  res.innerHTML = '<span class="ia-r-st">Probando ' + escapeHtml(modelo || '') + '…</span>';
  google.script.run.withSuccessHandler(function(r) {
    res.innerHTML = '<span class="ia-r-st ' + (r && r.success ? 'ok' : 'warn') + '">' + escapeHtml((r && r.message) || 'Sin respuesta') + '</span>';
  }).withFailureHandler(function(e) { res.innerHTML = '<span class="ia-r-st warn">' + escapeHtml(e.message) + '</span>'; })
    .chatAIProbar(currentUser.id, currentUser.usuario, provId, modelo || 'search');
}

function iaProbarRuta(btn, provId, modelo) {
  btn.innerHTML = '<span class="loader loader-dark" style="width:12px;height:12px;border-width:2px"></span>';
  google.script.run.withSuccessHandler(function(r) {
    btn.innerHTML = '<i class="fa-solid fa-vial"></i>';
    showToast(provId + ' · ' + modelo + ': ' + ((r && r.message) || 'Sin respuesta'), r && r.success ? 'success' : 'error');
  }).withFailureHandler(function(e) { btn.innerHTML = '<i class="fa-solid fa-vial"></i>'; showToast('Error: ' + e.message, 'error'); })
    .chatAIProbar(currentUser.id, currentUser.usuario, provId, modelo);
}

function iaGuardarAsistente(id, restaurar) {
  var ta = document.getElementById('iaRutas_' + id);
  var rutas = restaurar ? [] : (ta ? ta.value.split('\n').map(function(s) { return s.trim(); }).filter(Boolean) : []);
  showLoading('Guardando…');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading();
    showToast((r && r.message) || 'Listo', r && r.success ? 'success' : 'error');
    if (r && r.success) _iaRecargar();
  }).withFailureHandler(function(e) { hideLoading(); showToast('Error: ' + e.message, 'error'); })
    .chatAIGuardarAsistente(currentUser.id, currentUser.usuario, id, { activo: document.getElementById('iaAsisAct_' + id).checked, rutas: rutas });
}

function iaInstalarLimpieza() { iaAccion('chatAIInstalarLimpiezaDiaria'); }

function iaDiagnosticar() {
  var btn = document.getElementById('iaDiagBtn'), res = document.getElementById('iaDiagRes');
  btn.disabled = true;
  res.innerHTML = '<div class="chat-thinking"><svg viewBox="0 0 120 24" aria-hidden="true"><path d="M2 14 H34 L40 4 L48 22 L54 9 L58 14 H118"/></svg><span>Probando cada modelo… puede tardar un minuto.</span></div>';
  google.script.run.withSuccessHandler(function(r) {
    btn.disabled = false;
    if (!r || !r.success) { res.innerHTML = '<div class="alert alert-error">' + escapeHtml((r && r.message) || 'Error') + '</div>'; return; }
    if (r.sinAutorizacion) { res.innerHTML = '<div class="alert alert-warning"><i class="fa-solid fa-key"></i><span>' + escapeHtml(r.message) + '</span></div>'; return; }
    var filas = (r.resultados || []).map(function(x) {
      var st = x.ok === true ? '<span class="ia-r-st ok"><i class="fa-solid fa-check"></i> OK</span>' : (x.ok === null ? '<span class="ia-r-st">Omitida</span>' : '<span class="ia-r-st warn"><i class="fa-solid fa-xmark"></i> Falla</span>');
      return '<tr><td>' + escapeHtml(x.asistente) + '</td><td>' + escapeHtml(x.proveedor) + '<br><small style="color:var(--text-faint)">' + escapeHtml(x.modelo) + '</small></td><td>' + st + '</td><td style="font-size:0.85em">' + escapeHtml(x.mensaje || '') + '</td></tr>';
    }).join('');
    res.innerHTML = '<div class="alert ' + ((r.resultados || []).some(function(x) { return x.ok; }) ? 'alert-success' : 'alert-warning') + '">' + escapeHtml(r.message) + '</div>' +
      (filas ? '<div class="table-container"><table class="data-table"><thead><tr><th>Asistente</th><th>Proveedor / modelo</th><th>Estado</th><th>Detalle</th></tr></thead><tbody>' + filas + '</tbody></table></div>' : '');
  }).withFailureHandler(function(e) { btn.disabled = false; res.innerHTML = '<div class="alert alert-error">Error: ' + escapeHtml(e.message) + '</div>'; })
    .chatAIDiagnostico(currentUser.id, currentUser.usuario);
}

function iaAccion(fn) {
  showLoading('Procesando…');
  google.script.run.withSuccessHandler(function(r) {
    hideLoading();
    showToast((r && r.message) || 'Listo', r && r.success ? 'success' : 'error');
    if (r && r.success) _iaRecargar();
  }).withFailureHandler(function(e) { hideLoading(); showToast('Error: ' + e.message, 'error'); })
    [fn](currentUser.id, currentUser.usuario);
}
