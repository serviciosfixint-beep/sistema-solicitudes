// =====================================================
// CAPA DE MOVIMIENTO — GSAP + ScrollTrigger + Lenis
// Las librerías se cargan desde jsDelivr en Index.html (con «defer»). Si no llegan, o si el equipo
// tiene activado «reducir movimiento», el sistema funciona exactamente igual, sin estos efectos.
//  · Lenis: scroll suave con la rueda del mouse (en celulares se mantiene el scroll nativo).
//  · Entradas escalonadas de tarjetas, paneles, listas y filas al cambiar de sección o al aparecer en pantalla.
//  · Indicadores que se deslizan: opción activa del menú lateral y pestañas de cada módulo.
//  · Grupos del menú que se despliegan con animación, título del encabezado, barra de progreso y «volver arriba».
//  · Parallax del encabezado del Dashboard y de la portada de acceso.
// Los repintados automáticos (actualizaciones en segundo plano) no se animan, para no distraer.
// =====================================================
(function () {
  'use strict';
  var MO = window.Movimiento = { iniciado: false, activo: false, lenis: null };
  var gsap = null, ST = null, reducir = false;
  var procesados = new WeakSet();
  var ultimaInteraccion = Date.now();
  var io = null, pildoraNav = null, btnArriba = null, arribaVisible = false, tRefresco = null;

  var SEL_REVELAR = ['.sub-nav', '.card', '.sol-card', '.dash-hero', '.dash-kpi', '.dash-panel', '.config-section',
    '.prog-web-card', '.nota-card', '.notif-item', '.msg-item', '.desp-hist-item', '.ac-area', '.empty-state', 'tbody > tr'].join(',');
  var MAX_FILAS = 30, MAX_LOTE = 90, VENTANA_INTERACCION = 9000;

  function marcarInteraccion() { ultimaInteraccion = Date.now(); }
  // classList.add/remove registran una mutación aunque la clase no cambie: solo se toca si cambia
  function clase(el, c, on) { if (el && el.classList.contains(c) !== !!on) el.classList.toggle(c, !!on); }
  function enSilencio() { return Date.now() < (window._moSilencioHasta || 0); }

  function iniciar() {
    if (MO.iniciado) return;
    var h = document.documentElement;
    if (!window.gsap) { h.classList.remove('mo-espera'); return; }   // sin librerías: todo sigue igual
    MO.iniciado = true;
    gsap = window.gsap; ST = window.ScrollTrigger || null;
    if (ST) gsap.registerPlugin(ST);
    reducir = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    try {
      iniciarEncabezado();
      iniciarBotonArriba();
      if (!reducir) {
        MO.activo = true;
        h.classList.add('mo-on');
        iniciarLenis();
        iniciarRevelado();
        iniciarPildoraNav();
        entradaPortada();
        document.addEventListener('pointerdown', marcarInteraccion, true);
        document.addEventListener('keydown', marcarInteraccion, true);
      }
      envolverFunciones();
    } catch (e) {
      try { console.warn('Movimiento desactivado:', e); } catch (e2) {}
    }
    h.classList.remove('mo-espera');
  }

  // ---------- Lenis: scroll suave de la ventana, sincronizado con GSAP/ScrollTrigger ----------
  function iniciarLenis() {
    if (!window.Lenis) return;
    try {
      var lenis = MO.lenis = new window.Lenis({
        autoRaf: false, lerp: 0.12, smoothWheel: true, anchors: false,
        allowNestedScroll: true,   // tablas, listas y paneles con scroll propio siguen funcionando normal
        prevent: function (n) {   // ventanas emergentes, menú lateral y avisos: scroll nativo
          return !!(n.classList && (n.classList.contains('modal-overlay') || n.classList.contains('sidebar') || n.classList.contains('toast-container')));
        }
      });
      if (ST) lenis.on('scroll', ST.update);
      gsap.ticker.add(function (t) { lenis.raf(t * 1000); });
      gsap.ticker.lagSmoothing(0);
    } catch (e) { MO.lenis = null; }
  }

  // ---------- Encabezado: sombra al hacer scroll y barra de progreso ----------
  function iniciarEncabezado() {
    var head = document.querySelector('.content-header'); if (!head) return;
    var barra = document.createElement('div'); barra.className = 'mo-progreso'; barra.setAttribute('aria-hidden', 'true');
    head.appendChild(barra);
    var fijar = gsap.quickSetter(barra, 'scaleX');
    var antes = null;
    function actualizar() {
      var y = window.scrollY || document.documentElement.scrollTop || 0;
      var max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      var abajo = y > 8;
      if (abajo !== antes) { clase(head, 'mo-scroll', abajo); antes = abajo; }
      fijar(Math.min(1, y / max));
      botonArriba(y);
    }
    window.addEventListener('scroll', actualizar, { passive: true });
    window.addEventListener('resize', actualizar);
    MO.actualizarScroll = actualizar;
    actualizar();
  }

  // ---------- Botón «volver arriba» ----------
  function iniciarBotonArriba() {
    btnArriba = document.createElement('button');
    btnArriba.type = 'button'; btnArriba.className = 'mo-arriba';
    btnArriba.title = 'Volver arriba'; btnArriba.setAttribute('aria-label', 'Volver arriba');
    btnArriba.innerHTML = '<i class="fa-solid fa-arrow-up"></i>';
    btnArriba.addEventListener('click', subir);
    document.body.appendChild(btnArriba);
    botonArriba(window.scrollY || 0);
  }
  function botonArriba(y) {
    if (!btnArriba) return;
    var app = document.getElementById('appContainer');
    var ver = y > 600 && !!app && !app.classList.contains('hidden');
    if (ver === arribaVisible) return;
    arribaVisible = ver;
    if (reducir) { gsap.set(btnArriba, { autoAlpha: ver ? 1 : 0, y: 0, scale: 1 }); return; }
    gsap.to(btnArriba, { autoAlpha: ver ? 1 : 0, y: ver ? 0 : 12, scale: ver ? 1 : 0.9, duration: ver ? 0.4 : 0.2,
      ease: ver ? 'back.out(1.7)' : 'power2.in', overwrite: true });
  }
  function subir() {
    if (MO.lenis) MO.lenis.scrollTo(0, { duration: 1.1, easing: function (t) { return 1 - Math.pow(1 - t, 4); } });
    else window.scrollTo({ top: 0, behavior: reducir ? 'auto' : 'smooth' });
  }

  // ---------- Integración con las funciones del sistema ----------
  function envolverFunciones() {
    var navOrig = window.navigateTo;
    if (typeof navOrig === 'function' && !navOrig._mo) {
      var nav = function (section) {
        marcarInteraccion();
        var r = navOrig.apply(this, arguments);
        clase(document.body, 'mo-chat', section === 'chatai');
        if (MO.lenis) MO.lenis.scrollTo(0, { immediate: true, force: true });
        if (MO.activo) { animarTitulo(); moverPildoraNav(true); limpiarScrollTriggers(); }
        if (MO.actualizarScroll) MO.actualizarScroll();
        return r;
      };
      nav._mo = true;
      window.navigateTo = nav;
    }
    if (!MO.activo) return;

    var appOrig = window.showApp;
    if (typeof appOrig === 'function' && !appOrig._mo) {
      var app = function () { var r = appOrig.apply(this, arguments); entradaApp(); return r; };
      app._mo = true;
      window.showApp = app;
    }

    var grpOrig = window.toggleMenuGroup;
    if (typeof grpOrig === 'function' && !grpOrig._mo) {
      var grp = function (h) {
        var items = h && h.parentNode && h.parentNode.querySelector('.nav-group-items');
        if (!items) return grpOrig.apply(this, arguments);
        var abierto = h.getAttribute('data-open') === '1';
        gsap.killTweensOf(items);
        if (abierto) {
          h.setAttribute('data-open', '0');
          var flecha = h.querySelector('.nav-group-arrow'); if (flecha) flecha.style.transform = '';
          gsap.to(items, { height: 0, opacity: 0, duration: 0.26, ease: 'power2.inOut', onUpdate: moverPildoraNavFijo,
            onComplete: function () { items.style.display = 'none'; gsap.set(items, { clearProps: 'height,opacity' }); moverPildoraNav(false); } });
        } else {
          grpOrig.apply(this, arguments);
          gsap.fromTo(items, { height: 0, opacity: 0 }, { height: 'auto', opacity: 1, duration: 0.32, ease: 'power2.out', onUpdate: moverPildoraNavFijo,
            onComplete: function () { gsap.set(items, { clearProps: 'height,opacity' }); moverPildoraNav(false); } });
          gsap.fromTo(items.children, { x: -8, opacity: 0 }, { x: 0, opacity: 1, duration: 0.3, stagger: 0.03, clearProps: 'transform,opacity' });
        }
      };
      grp._mo = true;
      window.toggleMenuGroup = grp;
    }
  }

  function animarTitulo() {
    var els = [document.getElementById('contentCrumb'), document.getElementById('contentTitle')].filter(Boolean);
    if (els.length) gsap.fromTo(els, { y: 8, opacity: 0 }, { y: 0, opacity: 1, duration: 0.45, stagger: 0.06, overwrite: true, clearProps: 'transform,opacity' });
  }

  // ---------- Entrada al sistema (después de iniciar sesión) ----------
  function entradaApp() {
    marcarInteraccion();
    var sb = document.getElementById('sidebar');
    var items = sb ? sb.querySelectorAll('.sidebar-header, .sidebar-user, #sidebarNav > :not(.mo-pildora-nav), .sidebar-footer .nav-item') : [];
    var tl = gsap.timeline({ onComplete: function () { moverPildoraNav(false); } });
    if (items.length) tl.fromTo(items, { x: -16, opacity: 0 }, { x: 0, opacity: 1, duration: 0.5, ease: 'power3.out',
      stagger: Math.min(0.035, 0.6 / items.length), clearProps: 'transform,opacity' }, 0);
    tl.fromTo('.content-header', { y: -14, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5, ease: 'power3.out', clearProps: 'transform,opacity' }, 0.05);
    moverPildoraNav(false);
  }

  // ---------- Portada de acceso: entrada escalonada y parallax con el puntero ----------
  function entradaPortada() {
    var login = document.getElementById('loginContainer');
    if (!login || login.classList.contains('hidden') || login.offsetParent === null) return;
    var piezas = [login.querySelector('.login-brand')].concat([].slice.call(login.querySelectorAll('.login-hero-copy > *, .login-features > *'))).filter(Boolean);
    if (piezas.length) {
      gsap.set(piezas, { opacity: 0, y: 22 });
      gsap.to(piezas, { opacity: 1, y: 0, duration: 0.8, ease: 'power3.out', stagger: 0.09, delay: 0.05, clearProps: 'transform,opacity' });
    }
    var hero = login.querySelector('.login-hero');
    if (!hero || !window.matchMedia || !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    var pat = hero.querySelector('.login-hero-pattern'), copia = hero.querySelector('.login-hero-copy');
    var px = pat && gsap.quickTo(pat, 'x', { duration: 0.9, ease: 'power3' }), py = pat && gsap.quickTo(pat, 'y', { duration: 0.9, ease: 'power3' });
    var cx = copia && gsap.quickTo(copia, 'x', { duration: 1.1, ease: 'power3' }), cy = copia && gsap.quickTo(copia, 'y', { duration: 1.1, ease: 'power3' });
    hero.addEventListener('pointermove', function (e) {
      var r = hero.getBoundingClientRect(); if (!r.width || !r.height) return;
      var nx = (e.clientX - r.left) / r.width - 0.5, ny = (e.clientY - r.top) / r.height - 0.5;
      if (px) { px(nx * -26); py(ny * -26); }
      if (cx) { cx(nx * 8); cy(ny * 8); }
    });
    hero.addEventListener('pointerleave', function () { if (px) { px(0); py(0); } if (cx) { cx(0); cy(0); } });
  }

  // ---------- Entradas del contenido: escalonadas y al aparecer en pantalla ----------
  function iniciarRevelado() {
    var raiz = document.getElementById('contentBody');
    if (!raiz || !window.MutationObserver) return;
    if ('IntersectionObserver' in window) io = new IntersectionObserver(alEntrarEnPantalla, { rootMargin: '0px 0px -6% 0px', threshold: 0.01 });
    new MutationObserver(function (muts) {
      var nuevos = [];
      for (var i = 0; i < muts.length; i++) {
        var ad = muts[i].addedNodes;
        for (var j = 0; j < ad.length; j++) if (ad[j].nodeType === 1) nuevos.push(ad[j]);
      }
      if (nuevos.length) procesar(nuevos);
    }).observe(raiz, { childList: true, subtree: true });
  }

  function procesar(nodos) {
    var raiz = document.getElementById('contentBody');
    var animar = !enSilencio() && (Date.now() - ultimaInteraccion < VENTANA_INTERACCION) && !raiz.classList.contains('content-chat');
    var lista = [], filas = new Map();
    nodos.forEach(function (n) {
      if (!n.isConnected) return;
      var cands = (n.matches && n.matches(SEL_REVELAR)) ? [n] : [];
      if (n.querySelectorAll) Array.prototype.push.apply(cands, n.querySelectorAll(SEL_REVELAR));
      cands.forEach(function (el) {
        if (procesados.has(el)) return;
        procesados.add(el);
        if (!animar || lista.length >= MAX_LOTE) return;
        if (el.closest('.modal-overlay, .chat-msgs')) return;
        if (/opacity|transform|transition/.test(el.getAttribute('style') || '')) return;   // estilos propios: no se tocan
        if (el.tagName === 'TR') {
          var k = (filas.get(el.parentNode) || 0) + 1; filas.set(el.parentNode, k);
          if (k > MAX_FILAS) return;
        }
        lista.push(el);
      });
    });
    if (lista.length) revelar(lista);
    prepararSubNavs(nodos);
    prepararParallax(nodos);
    refrescarScrollTriggers();
  }

  function revelar(lista) {
    var vh = window.innerHeight || 800, ya = [], luego = [];
    lista.forEach(function (el) {
      var r = el.getBoundingClientRect();
      if (r.width && r.height && r.top < vh && r.bottom > 0) ya.push(el); else luego.push(el);
    });
    if (ya.length) entrar(ya, false);
    if (luego.length && io) {
      // Fuera de pantalla (o en una pestaña oculta): aparecen cuando el usuario llega a ellos
      luego.forEach(function (el) {
        clase(el, 'mo-rev', true);
        gsap.set(el, { opacity: 0, y: el.tagName === 'TR' ? 8 : 26, transition: 'none' });
        io.observe(el);
      });
    }
  }

  function entrar(els, desdeAbajo) {
    els.forEach(function (el) { clase(el, 'mo-rev', true); });
    gsap.fromTo(els,
      { opacity: 0, y: function (i, el) { return el.tagName === 'TR' ? 8 : (desdeAbajo ? 26 : 18); }, transition: 'none' },
      { opacity: 1, y: 0, duration: 0.6, ease: 'power3.out', stagger: Math.min(0.05, 0.5 / els.length), overwrite: true,
        onComplete: function () {
          els.forEach(function (el) { clase(el, 'mo-rev', false); });
          gsap.set(els, { clearProps: 'opacity,transform,transition' });
        } });
  }

  function alEntrarEnPantalla(entradas) {
    var lote = [];
    entradas.forEach(function (e) { if (e.isIntersecting) { io.unobserve(e.target); lote.push(e.target); } });
    if (lote.length) entrar(lote, true);
  }

  // ---------- Pestañas (sub-nav): fondo activo que se desliza ----------
  function prepararSubNavs(nodos) {
    nodos.forEach(function (n) {
      if (!n.querySelectorAll) return;
      var subs = (n.matches && n.matches('.sub-nav')) ? [n] : [];
      Array.prototype.push.apply(subs, n.querySelectorAll('.sub-nav'));
      subs.forEach(montarSubNav);
    });
  }
  function montarSubNav(sn) {
    if (sn._moSub) return;
    sn._moSub = true;
    var p = document.createElement('span');
    p.className = 'mo-sub-pildora'; p.setAttribute('aria-hidden', 'true');
    sn.classList.add('mo-sub');
    sn.insertBefore(p, sn.firstChild);
    function mover(animar) {
      var a = sn.querySelector('.sub-nav-btn.active');
      if (!a || !sn.isConnected || !a.offsetWidth) { clase(sn, 'mo-sub-lista', false); gsap.set(p, { opacity: 0 }); return; }
      var pos = { x: a.offsetLeft, y: a.offsetTop, width: a.offsetWidth, height: a.offsetHeight };
      var visible = Number(gsap.getProperty(p, 'opacity')) > 0.5;
      clase(sn, 'mo-sub-lista', true);
      if (animar && visible) gsap.to(p, Object.assign({ duration: 0.45, ease: 'power3.out', overwrite: true }, pos));
      else gsap.set(p, Object.assign({ opacity: 1 }, pos));
    }
    new MutationObserver(function () { mover(true); }).observe(sn, { attributes: true, attributeFilter: ['class'], subtree: true });
    if (window.ResizeObserver) new ResizeObserver(function () { mover(false); }).observe(sn);
    mover(false);
  }

  // ---------- Menú lateral: indicador de la opción activa ----------
  function iniciarPildoraNav() {
    var nav = document.getElementById('sidebarNav'); if (!nav) return;
    new MutationObserver(function (muts) {
      if (pildoraNav && gsap.isTweening(pildoraNav)) return;   // ya se está deslizando hacia la opción nueva
      for (var i = 0; i < muts.length; i++) if (muts[i].target !== pildoraNav) { moverPildoraNav(false); return; }
    }).observe(nav, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    nav.addEventListener('transitionend', function () { moverPildoraNav(false); });
    window.addEventListener('resize', function () { moverPildoraNav(false); });
  }
  function moverPildoraNavFijo() { moverPildoraNav(false); }
  // Posición acumulada hasta el menú (ignora transformaciones en curso)
  function offsetHasta(el, ancestro) {
    var x = 0, y = 0;
    while (el && el !== ancestro) { x += el.offsetLeft; y += el.offsetTop; el = el.offsetParent; }
    return el === ancestro ? { x: x, y: y } : null;
  }
  function moverPildoraNav(animar) {
    if (!MO.activo) return;
    var nav = document.getElementById('sidebarNav'); if (!nav) return;
    if (!pildoraNav || pildoraNav.parentNode !== nav) {
      pildoraNav = document.createElement('div');
      pildoraNav.className = 'mo-pildora-nav'; pildoraNav.setAttribute('aria-hidden', 'true');
      nav.insertBefore(pildoraNav, nav.firstChild);
      nav.classList.add('mo-pildora-on');
    }
    var a = nav.querySelector('.nav-item.active:not(.nav-group-header)');
    var pos = a && a.offsetParent ? offsetHasta(a, nav) : null;
    if (!pos) { gsap.to(pildoraNav, { opacity: 0, duration: 0.2, overwrite: true }); return; }
    var props = { x: pos.x, y: pos.y, width: a.offsetWidth, height: a.offsetHeight, opacity: 1 };
    var visible = Number(gsap.getProperty(pildoraNav, 'opacity')) > 0.5;
    if (animar && visible) gsap.to(pildoraNav, Object.assign({ duration: 0.5, ease: 'power3.out', overwrite: true }, props));
    else { gsap.killTweensOf(pildoraNav); gsap.set(pildoraNav, props); }
  }

  // ---------- Parallax del encabezado del Dashboard (ScrollTrigger) ----------
  function prepararParallax(nodos) {
    if (!ST) return;
    nodos.forEach(function (n) {
      if (!n.querySelectorAll) return;
      var heroes = (n.matches && n.matches('.dash-hero')) ? [n] : [].slice.call(n.querySelectorAll('.dash-hero'));
      heroes.forEach(function (hero) {
        if (hero._moPx) return;
        hero._moPx = true;
        var st = { trigger: hero, start: 'top top', end: 'bottom top', scrub: true };
        var pat = hero.querySelector('.dash-hero-pattern');
        if (pat) gsap.to(pat, { yPercent: 22, ease: 'none', scrollTrigger: st });
        var ecg = hero.querySelector('.ecg');
        if (ecg) gsap.to(ecg, { y: -18, opacity: 0.5, ease: 'none', scrollTrigger: Object.assign({}, st) });
      });
    });
  }
  function limpiarScrollTriggers() {
    if (!ST) return;
    ST.getAll().forEach(function (t) { if (t.trigger && !t.trigger.isConnected) t.kill(true); });
  }
  function refrescarScrollTriggers() {
    if (!ST) return;
    clearTimeout(tRefresco);
    tRefresco = setTimeout(function () { limpiarScrollTriggers(); if (ST.getAll().length) ST.refresh(); }, 250);
  }

  // Las librerías llegan con «defer»: se ejecutan antes de DOMContentLoaded
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();
  window.addEventListener('load', iniciar);
})();
