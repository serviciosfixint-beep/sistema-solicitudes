# Sistema de Solicitudes — Frontend (GitHub Pages)

Interfaz web del **Sistema de Solicitudes de FIRSTMED PHARMA PERU**, publicada en GitHub Pages.
Los datos **no** están en este repositorio: siguen en las mismas hojas de Google Sheets y en la misma
carpeta de Google Drive, y se leen y guardan a través de la **API de Google Apps Script** (`Codigo.gs`).

```
Navegador (github.io)  ──POST text/plain {action, args, token}──▶  Apps Script /exec  ──▶  Sheets + Drive
```

## Puesta en marcha

1. **Apps Script (backend).** Reemplace `Codigo.gs` (y `Script.html`) en el proyecto de Apps Script.
   Luego: *Implementar → Administrar implementaciones → ✏️ editar la implementación actual →
   Versión: «Nueva versión» → Ejecutar como: **Yo** → Quién tiene acceso: **Cualquier persona** → Implementar.*
   Use la implementación **existente** (no cree una nueva) para que la URL `/exec` no cambie:
   los QR de PDF con clave ya impresos apuntan a esa URL.
2. **Frontend.** Pegue la URL `/exec` en `js/config.js` → `API_URL`.
3. **Correos.** En el sistema: *Configuración → Link de acceso al sistema* → la URL de GitHub Pages,
   para que los correos lleven a la nueva dirección.

El sistema clásico (la misma URL de Apps Script) sigue funcionando en paralelo con los mismos datos.

## Seguridad

- La API solo ejecuta funciones de una **lista blanca**; todo lo demás responde «Acción no válida».
- La sesión es un **token firmado (HMAC-SHA256)** con una clave que solo existe en *Script Properties*
  (`API_TOKEN_SECRETO`, se crea sola). Vence a los 30 días y se renueva al abrir el sistema.
- El **usuario, su ID, su rol y sus módulos se toman del token**, nunca de lo que envía el navegador.
- Funciones de Usuarios, Configuración, Consultas, Buzón y Sedes exigen el módulo correspondiente.
- Las respuestas no incluyen contraseñas y el navegador no guarda la contraseña.
- Cambiar la contraseña, desactivar o eliminar un usuario corta sus sesiones abiertas.
- Acceso y recuperación de contraseña: máximo 6 intentos fallidos cada 15 minutos.

Este repositorio es público: no contiene datos ni claves. La URL de la API es visible, pero sin un token
válido no permite leer ni modificar nada.

## Actualizar el frontend

El frontend se genera desde los mismos archivos del proyecto de Apps Script (`Index.html`,
`Styles.html`, `Script.html`), para que ambas versiones sean idénticas:

```
python3 tools/build.py  <carpeta con Index/Styles/Script.html>  .
```

Suba `VERSION` en `js/config.js` en cada publicación (evita que el navegador use archivos en caché).

| Archivo | Contenido |
|---|---|
| `index.html` | Página (de `Index.html`) |
| `css/app.css` | Estilos (de `Styles.html`) |
| `js/app.js`, `js/movimiento.js` | Lógica del sistema (de `Script.html`) |
| `js/api.js` | Adaptador: reemplaza `google.script.run` por llamadas a la API |
| `js/config.js` | URL de la API y versión |
