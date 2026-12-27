# HORARIUM · El Libro del Tiempo

Wiki de personajes con estética de códice dorado y negro, relojería viva y animaciones en cada rincón. Ya no es solo una página local: ahora tiene **servidor propio**, cuentas con usuario y contraseña, roles (`admin` / `user`), moderación, base de datos SQLite, panel `/admin`, retratos locales y copias de seguridad JSON.

> **Codex Temporis · Tomus I** — «El tiempo es el único autor que nunca firma sus libros; nosotros solo escribimos los márgenes.»

El archivo arranca **vacío** (0 almas inscritas): no hay personajes de ejemplo ni credenciales escritas en el código. Las doce horas de la rueda se siembran solas en la base de datos al primer arranque.

## Índice

- [Requisitos](#requisitos)
- [Puesta en marcha](#puesta-en-marcha)
- [Linux y Termux](#linux-y-termux)
- [Primer administrador](#primer-administrador)
- [Variables de entorno](#variables-de-entorno)
- [Roles y permisos](#roles-y-permisos)
- [Qué ofrece la aplicación](#qué-ofrece-la-aplicación)
- [API HTTP](#api-http)
- [Base de datos y migraciones](#base-de-datos-y-migraciones)
- [Copias de seguridad JSON](#copias-de-seguridad-json)
- [Pruebas](#pruebas)
- [Despliegue en producción con HTTPS](#despliegue-en-producción-con-https)
- [Seguridad aplicada](#seguridad-aplicada)
- [Estructura del proyecto](#estructura-del-proyecto)
- [Notas y solución de problemas](#notas-y-solución-de-problemas)

## Requisitos

- **Node.js 22.13 o superior** (probado con Node 26.15.1; se recomienda Node 24 LTS). Se usa el módulo nativo `node:sqlite` (`DatabaseSync`), sin dependencias nativas externas. En Node 22.5–22.12 `node:sqlite` aún exige el flag `--experimental-sqlite`, por eso el mínimo práctico es 22.13.
- `npm` y conexión a Internet solo para instalar dependencias por primera vez.
- **Google Chrome** instalado para las pruebas E2E (`scripts/smoke.mjs` y `scripts/smoke-lite.mjs`); se puede indicar otra ruta con la variable `CHROME_PATH`. No hace falta para usar el servidor ni para las pruebas de API.

## Puesta en marcha

En **Windows (PowerShell)**:

```powershell
cd "C:\Users\Thiari\Documents\Proyecto predeterminado"
npm.cmd install          # solo la primera vez
npm.cmd run build        # compila index.html, admin.html y login.html en dist/
npm.cmd start            # arranca el servidor: http://localhost:4173/
```

`npm.cmd start` (= `node server.mjs`) sirve la compilación de `dist/` y la API `/api/*` en el puerto `4173` (configurable con `PORT`). La página pública está en `/`, el acceso en `/login` y el panel de custodia en `/admin`.

- **Desarrollo con recarga en caliente**: `npm.cmd run dev` levanta Vite en `http://localhost:5173` y delega `/api` al servidor Node de `npm.cmd start` (puerto 4173). Mantén `npm.cmd start` en otra terminal (y ejecuta `npm.cmd run build` solo cuando quieras actualizar lo que sirve el 4173).
- **Si cambias código o estilos** y usas `npm.cmd start`, vuelve a ejecutar `npm.cmd run build`.
- Si el puerto 4173 está ocupado: `$env:PORT=4174; node server.mjs`.
- Para acceder desde el móvil u otro equipo de la red local, el servidor imprime las direcciones LAN al arrancar. Windows puede pedir permiso de firewall; en redes Wi-Fi marcadas como «Públicas» el acceso entrante suele estar bloqueado (cambia el perfil de red a «Privada» o permite el puerto en el firewall). Con `COOKIE_SECURE=false` (solo desarrollo) las cookies funcionan por HTTP en la LAN; en producción usa siempre HTTPS.

En **Linux** y **Android con Termux** los comandos son de shell POSIX: usa `npm` en lugar de `npm.cmd` y `cp` en lugar de `Copy-Item`. Tienes el detalle en la sección siguiente.

## Linux y Termux

El servidor es el mismo en cualquier sistema: Node.js, `node:sqlite` y un archivo SQLite en `data/horarium.sqlite`. Si el repositorio es privado, autentica Git antes de clonar (con `gh auth login` o un token personal en HTTPS).

### Linux

Requisitos: Git y **Node.js 22.13 o superior** (recomendado 24 LTS). El Node de los repositorios de Debian/Ubuntu suele ser demasiado antiguo, así que comprueba `node -v` después de instalar. En Debian/Ubuntu:

```bash
sudo apt-get update
sudo apt-get install -y git curl ca-certificates
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt-get install -y nodejs
node -v    # debe ser >= v22.13
```

En otras distribuciones instala Git y Node 24 LTS con el gestor de paquetes o con `nvm` (`nvm install 24`). Después:

```bash
git clone https://github.com/davidgaleanosanabria/Horadium.git
cd Horadium
npm ci
npm run build
npm start
# http://localhost:4173  ·  /login  ·  /admin
```

- **Solo este equipo**: `HOST=127.0.0.1 npm start` evita exponer el servidor en la red.
- **Probar desde el móvil u otro equipo de la LAN (HTTP, solo desarrollo)**:

  ```bash
  HOST=0.0.0.0 COOKIE_SECURE=false PORT=4173 npm start
  ```

  Entra desde el otro dispositivo a `http://IP-DEL-SERVIDOR:4173`. `COOKIE_SECURE=false` es imprescindible para que las cookies viajen por HTTP; no lo uses en producción.
- **Primer administrador**:

  ```bash
  ADMIN_USERNAME=custos ADMIN_PASSWORD='una-contraseña-larga-y-unica' node scripts/create-admin.mjs
  ```

- **Desarrollo con recarga**: `npm run dev` (Vite en el 5173, con proxy a la API del 4173; deja `npm start` en otra terminal).
- **Producción**: `NODE_ENV=production`, `COOKIE_SECURE=true`, HTTPS directo o proxy inverso y unidad `systemd`; consulta [Despliegue en producción con HTTPS](#despliegue-en-producción-con-https).

### Android con Termux

Instala **Termux desde F-Droid o GitHub** (la versión de Google Play está abandonada). Todo se ejecuta dentro de Termux, sin root.

```bash
pkg update && pkg upgrade -y
pkg install -y git nodejs-lts
node -v    # debe ser >= v22.13; si nodejs-lts es antiguo, usa: pkg install -y nodejs
node -e "require('node:sqlite'); console.log('node:sqlite OK')"
```

Si el repositorio es privado, instala y autentica GitHub CLI antes de clonar: `pkg install -y gh && gh auth login`.

```bash
git clone https://github.com/davidgaleanosanabria/Horadium.git ~/Horadium
cd ~/Horadium
npm ci
npm run build
npm start
```

Abre `http://localhost:4173` en el navegador del propio teléfono. Notas para Termux:

- **Mantén el proyecto en `$HOME`** (`~/Horadium`), no en `/sdcard`: el almacenamiento compartido de Android es más lento y tiene permisos y bloqueos poco fiables para SQLite y `node_modules`. No hace falta `termux-setup-storage`.
- **Evita que Android duerma el servidor**: ejecuta `termux-wake-lock` antes de `npm start` y `termux-wake-unlock` al terminar. Para dejarlo en segundo plano, instala `tmux` (`pkg install -y tmux`) y arranca dentro de una sesión (`tmux new -s horarium`).
- **Acceso desde otro equipo de la misma Wi-Fi (solo desarrollo, HTTP)**:

  ```bash
  HOST=0.0.0.0 COOKIE_SECURE=false PORT=4173 npm start
  ```

  El servidor imprime al arrancar las direcciones LAN; entra desde el ordenador a `http://IP-DEL-MOVIL:4173`. Algunos routers aíslan clientes Wi-Fi; si no carga, revisa el aislamiento de clientes y que la IP sea la de `wlan0`.
- **Primer administrador** (igual que en Linux):

  ```bash
  ADMIN_USERNAME=custos ADMIN_PASSWORD='una-contraseña-larga-y-unica' node scripts/create-admin.mjs
  ```

- **Pruebas**: `npm run test:api` funciona en Termux. Las E2E (`npm run smoke`, `npm run smoke:lite`) necesitan Chrome/Chromium de escritorio y `playwright-core`; no están pensadas para ejecutarse en el teléfono.
- **Rendimiento**: `bcrypt` con 12 rondas es más lento en el móvil; para desarrollo puedes usar `BCRYPT_ROUNDS=10 npm start` (en producción deja 12).
- **Exposición a Internet**: Termux sirve para pruebas, uso personal o LAN. Si vas a publicarlo, usa HTTPS (`NODE_ENV=production`, `COOKIE_SECURE=true`, TLS directo o un proxy inverso) y no publiques el puerto 4173 en claro.

## Primer administrador

No existe ningún administrador por defecto ni contraseñas en el código. El primer custodio se crea con el script `scripts/create-admin.mjs`, que lee las credenciales de variables de entorno (o `--username` por argumento) y guarda en la base solo el hash `bcrypt`:

```powershell
# PowerShell (Windows)
$env:ADMIN_USERNAME = "custos"
$env:ADMIN_PASSWORD = "una-contraseña-larga-y-unica"
node scripts/create-admin.mjs
```

```bash
# bash (Linux/macOS)
ADMIN_USERNAME=custos ADMIN_PASSWORD='una-contraseña-larga-y-unica' node scripts/create-admin.mjs
```

También puedes usar `--username` en lugar de `ADMIN_USERNAME`:

```powershell
$env:ADMIN_PASSWORD = "una-contraseña-larga-y-unica"
node scripts/create-admin.mjs --username custos
```

- Si el usuario no existe, lo crea con rol `admin`. Si ya existe, lo promueve a `admin` y **actualiza su contraseña** (útil si olvidaste la del custodio).
- Valida usuario y contraseña con las mismas reglas que el registro: usuario de 3–24 caracteres `[A-Za-z0-9._-]` que empiece por letra o número; contraseña de 8 a 72 bytes UTF-8.
- Registra la acción `user.bootstrap_admin` en el registro de cambios.
- Usa el mismo `DATABASE_PATH` que el servidor (por defecto `data/horarium.sqlite`). Si el servidor está en marcha, el script puede ejecutarse igualmente; ante la duda, detén el servidor, crea el administrador y vuelve a arrancarlo.
- Cuando termines, borra `ADMIN_PASSWORD` de tu entorno (`Remove-Item Env:ADMIN_PASSWORD`) y no dejes credenciales en `.env` más tiempo del necesario.

Después entra en `/login` con ese usuario; al ser `admin`, te llevará a `/admin` (o al destino `next` si venías de allí).

## Variables de entorno

El servidor carga automáticamente un archivo `.env` en la raíz del proyecto si existe (Node ≥ 20.12). Las variables ya definidas en el entorno tienen prioridad. Copia `.env.example` a `.env` y ajusta:

```powershell
Copy-Item .env.example .env
```

| Variable | Por defecto | Descripción |
| --- | --- | --- |
| `PORT` | `4173` | Puerto HTTP/HTTPS. |
| `HOST` | `0.0.0.0` | Interfaz de escucha. En producción detrás de un proxy inverso usa `127.0.0.1` (así lo trae `.env.example`). |
| `NODE_ENV` | `development` | Con `production` se exige HTTPS real y `COOKIE_SECURE=true` (el servidor se niega a arrancar con `COOKIE_SECURE=false`). |
| `DATABASE_PATH` | `./data/horarium.sqlite` | Ruta del archivo SQLite. Se crea la carpeta si no existe. |
| `TLS_CERT_FILE` | vacío | Certificado PEM para HTTPS directo en Node. Debe definirse junto con `TLS_KEY_FILE`. |
| `TLS_KEY_FILE` | vacío | Clave privada PEM para HTTPS directo en Node. Debe definirse junto con `TLS_CERT_FILE`. |
| `TRUST_PROXY` | `0` | `1` o `true` solo si hay un proxy inverso de confianza delante: usa la primera IP de `X-Forwarded-For` para el límite de intentos y la auditoría. |
| `SESSION_TTL_MINUTES` | `720` | Duración de la sesión en minutos (5 – 43 200). La cookie se emite con `Max-Age` equivalente. |
| `COOKIE_SECURE` | `true` | Cookies `Secure`. En producción siempre `true`; solo `false` en desarrollo local sin HTTPS. |
| `BCRYPT_ROUNDS` | `12` | Rondas de `bcryptjs` (10 – 14). Las pruebas usan 10 para ser rápidas. |
| `LOGIN_MAX_ATTEMPTS` | `5` | Intentos fallidos permitidos por IP + usuario dentro de la ventana. |
| `LOGIN_WINDOW_MINUTES` | `15` | Ventana deslizante del límite de intentos. |
| `ADMIN_USERNAME` | vacío | Solo para `scripts/create-admin.mjs`. |
| `ADMIN_PASSWORD` | vacío | Solo para `scripts/create-admin.mjs`. El servidor web no la usa. |

El servidor valida la configuración al arrancar: falla si `TLS_CERT_FILE` y `TLS_KEY_FILE` no van juntos, o si `NODE_ENV=production` con `COOKIE_SECURE=false`.

## Roles y permisos

| Acción | Invitado | `user` (inscriptor) | `admin` (custodio) |
| --- | --- | --- | --- |
| Ver personajes aprobados, horas y líneas aprobadas | Sí | Sí | Sí |
| Ver personajes `pendiente` / `rechazado` | No | Solo los propios, con la insignia «Pendiente de revisión» / «Rechazado» | Todos |
| Crear personaje | No | Sí → nace `pendiente` de revisión | Sí → nace `aprobado` |
| Editar / eliminar personaje | No | Solo los propios | Cualquiera |
| Aprobar / rechazar personajes | No | No | Sí |
| Restaurar versión anterior de un personaje | No | No | Sí |
| Crear líneas de Raíces | No | Sí (nacen `aprobado`) | Sí (elige estado) |
| Editar / eliminar líneas | No | Solo las propias | Cualquiera |
| Restaurar versión anterior de una línea | No | No | Sí |
| Editar horas de la rueda / restaurarlas | No | No | Sí |
| Ver el registro de cambios (`/api/audit`) | No | No | Sí |
| Listar usuarios y cambiar roles | No | No | Sí (no el propio; siempre queda ≥ 1 admin) |
| Exportar / importar copia JSON | Exportar sí; importar requiere sesión | Sí (lo importado nace pendiente) | Sí (lo importado nace aprobado) |
| Retratos | Ver los de su propio navegador | Guardar y ver los de su navegador | Igual; si el retrato es de otro navegador ve el marco con «imagen local no disponible» |

**Propiedad y moderación**: editar un personaje (aunque sea el custodio) **no cambia su estado** de moderación; aprobar, rechazar o restaurar sí. «Restaurar» recupera el contenido de la versión anterior (texto, campos, vínculos, retrato referenciado) como una versión nueva y **conserva el estado de moderación actual**. Los borrados son definitivos y quedan reflejados en el registro de cambios.

## Qué ofrece la aplicación

### Experiencia pública

- **Portada** con título en oro, códice 3D, dial analógico sincronizado con la hora real, astrolabio SVG, engranajes, polvo dorado en canvas y reloj vivo en la cabecera.
- **El Archivo**: estado vacío con libro abierto mientras no haya almas aprobadas; después, tarjetas de expediente con folio, autoría («Inscrito por …»), búsqueda sin mayúsculas ni acentos (nombre, epíteto, era, arquetipo, sello, historia, legado, autoría, línea, hora), filtros por arquetipo con contador, estado «sin resultados» y restablecer filtros. Atajo: pulsa `/` para saltar al buscador.
- **La Anatomía del códice**: cuatro sellos en 3D (Nombre, Sello, Era, Memoria) que se voltean al pulsar o con Enter/Espacio.
- **La Rueda de las Horas**: doce horas con aguja dorada, botones anterior/siguiente, flechas del teclado, panel narrativo y arquetipo sugerido. Los custodios pueden editar nombre, texto y arquetipo de cada hora.
- **El Juramento**: cierre, llamada a la acción y pie con fecha larga en español y reloj vivo.
- **Sesión en la cabecera**: enlace «Iniciar sesión» para invitados; para usuarios, nombre, acceso «Panel» (solo admins) y botón de cerrar sesión. En móvil, la cuenta se gestiona desde el menú a pantalla completa.
- **CTA de invitado**: los botones de inscripción dicen «Inicia sesión para inscribir» y llevan a `/login?next=/#archivo`. Con sesión cambian a «Inscribir alma».
- **Ficha de personaje**: sello, folio, nombre, epíteto, arquetipo, era, hora, línea de Raíces, autoría, insignia de estado si procede, historia, legado como cita y vínculos. Los botones de editar/retirar solo aparecen a quien puede usarlos.

### Inscribir y editar almas

- Nombre obligatorio (máx. **42** caracteres) y el resto de campos se validan tanto en el navegador como en el servidor: epíteto (64), arquetipos `soberano`, `errante`, `oraculo`, `sombra`; eras `Primera Era`, `Era de Bronce`, `Era de Ceniza`, `Era Actual`, `Fuera del Tiempo`; sellos `sol`, `luna`, `corona`, `espada`, `ojo`, `llama`; historia (700), legado (260), hora opcional (1–12), línea de Raíces opcional y hasta 20 vínculos con etiqueta (60).
- **Líneas de Raíces**: nombre (80; el servidor antepone «Línea » si falta), descripción (500) e historia (1200). En el panel se crean, editan, restauran y eliminan.
- **Conflictos de edición**: cada registro lleva una `version`. Al guardar se envía la versión conocida; si otra sesión guardó antes, el servidor responde **409** `version_conflict` con la versión actual y el cliente abre un comparador con «Tu versión» y «Versión del servidor» para elegir entre conservar la del servidor o sobrescribir con la propia.
- **Pendientes visibles con insignia**: un usuario ve sus propios personajes pendientes o rechazados con la insignia correspondiente y el aviso «pendiente de revisión»; los invitados y el resto de usuarios no los ven. Los administradores lo ven todo en `/admin`.

### Retratos locales (sin subidas)

- Las imágenes **nunca se suben al servidor**. El navegador comprime el retrato a **máx. 512 px de ancho** (y 768 px de alto), lo convierte a **WebP o JPEG** y lo guarda en **IndexedDB** (base `horarium-images`, almacén `images`). En el personaje solo se guarda un identificador local (`image_id`).
- El archivo indica el espacio ocupado («Retratos locales: X KB · N retratos») y avisa cuando el almacenamiento se acerca al límite.
- En otro navegador o dispositivo el retrato no existe: se muestra el **marco de sello** con el texto **«imagen local no disponible»** y una leyenda que explica que está guardado en el navegador de quien lo inscribió. La ficha sigue siendo plenamente funcional.
- Los retratos tampoco viajan en las copias JSON.

### Panel de administración (`/admin`)

- Ruta protegida: sin sesión redirige a `/login?next=/admin`; un usuario normal vuelve a `/`; solo un `admin` entra.
- Resumen con pendientes, aprobados, líneas y usuarios. Pestañas:
  - **Personajes**: búsqueda, filtros (todos, pendientes, aprobados, rechazados), aprobar, rechazar, editar, eliminar con confirmación en dos pasos, restaurar versión anterior si existe y **vista previa de la ficha pública** tal como se verá en el códice.
  - **Líneas de Raíces**: crear, editar, restaurar y eliminar.
  - **Rueda de las Horas**: editar y restaurar las 12 horas.
  - **Registro de cambios**: auditoría con filtro, quién/cuándo/IP y despliegue de «antes y después».
  - **Usuarios**: listado y cambio de rol (sin poder cambiarse el propio ni dejar el códice sin administradores).
- En móvil el panel se adapta a una columna, con pestañas desplazables y editores en modal.

### Diseño, animaciones y accesibilidad

- Se conservan la estética oro/negro, las fuentes locales (Cinzel, Cinzel Decorative, Cormorant Garamond, Manrope), los sellos SVG y las animaciones GSAP + ScrollTrigger, Lenis, cursor personalizado y sonido opcional de tic-tac.
- Soporte de `prefers-reduced-motion`: sin Lenis, sin cursor propio, sin animaciones, contenido visible de inmediato.
- Modales con foco atrapado, cierre con Escape, retorno de foco, `aria-*`, foco visible y HTML siempre escapado al pintar datos del servidor.

## API HTTP

Todas las respuestas son JSON (salvo los archivos estáticos de `dist/`). Los errores tienen forma uniforme:

```json
{ "error": "validation_error", "message": "Revisa los campos marcados.", "fields": { "name": "El nombre es obligatorio." } }
```

Los conflictos de versión añaden `current` con el registro actual. Códigos de estado y errores: `400` (`bad_request`, `invalid_body`, `invalid_json`, `invalid_query`), `401` (`authentication_required`, `invalid_credentials`), `403` (`forbidden`, `csrf_invalid`), `404` (`not_found`), `405` (`method_not_allowed`), `409` (`version_conflict`, `username_taken`, `cannot_change_own_role`, `last_admin`, `no_previous_version`), `413` (`payload_too_large`, cuerpo máximo **64 KB**), `422` (`validation_error` con `fields`), `429` (`too_many_attempts`), `500` (`internal_error`).

### Sesión y CSRF

- Al iniciar sesión o registrarse se emite la cookie `horarium_session`: **HttpOnly, Secure, SameSite=Strict**, `Path=/`, `Max-Age` = `SESSION_TTL_MINUTES × 60`. En la base solo se guarda su hash SHA-256; el token es aleatorio y rota en cada login/registro. Cerrar sesión la revoca y la elimina.
- Protección **CSRF** en todas las rutas mutantes (`POST`, `PUT`, `DELETE`) mediante doble envío: cookie `horarium_csrf` (legible por el cliente, SameSite=Strict) + cabecera `X-CSRF-Token` comparada en tiempo constante. `GET /api/auth/me` emite/renueva la cookie y devuelve `csrfToken`; el cliente (`src/api.js`) la envía automáticamente y reintenta el token si hiciera falta.
- **Límite de intentos**: 5 fallos en 15 minutos por IP + usuario (configurable). Superado el límite se responde `429` con `too_many_attempts`. Los fallos se registran en `login_attempts`; el mensaje de credenciales incorrectas es siempre genérico (`invalid_credentials`) y no revela si el usuario existe (para usuarios inexistentes se compara contra un hash ficticio).

### Endpoints

| Método | Ruta | Acceso | Descripción |
| --- | --- | --- | --- |
| `GET` | `/api/auth/me` | Público | Sesión actual (`user` o `null`) y `csrfToken`. |
| `POST` | `/api/auth/register` | Público | Crea usuario `user` e inicia sesión (`201`). |
| `POST` | `/api/auth/login` | Público | Inicia sesión con usuario y contraseña. |
| `POST` | `/api/auth/logout` | Sesión | Revoca la sesión y borra cookies. |
| `GET` | `/api/characters` | Público / sesión | Aprobados para invitados; para usuarios, aprobados + propios no aprobados; admin ve todos. Acepta `?status=pendiente\|aprobado\|rechazado`. |
| `POST` | `/api/characters` | Sesión | Crea personaje (`201`). Usuario → `pendiente`; admin → `aprobado`. |
| `GET` | `/api/characters/:id` | Público / sesión | Ficha individual según permisos de visibilidad. |
| `PUT` | `/api/characters/:id` | Dueño o admin | Actualiza contenido; exige `version`; no altera `status`. |
| `DELETE` | `/api/characters/:id` | Dueño o admin | Elimina; acepta `version` opcional (cuerpo o `?version=`) para detectar conflictos. |
| `POST` | `/api/characters/:id/moderate` | Admin | Cambia estado (`aprobado` / `rechazado` / `pendiente`). |
| `POST` | `/api/characters/:id/restore` | Admin | Restaura el contenido de la versión anterior como versión nueva. |
| `GET` | `/api/lines` | Público / sesión | Líneas aprobadas; admin todas. Acepta `?status=`. |
| `POST` | `/api/lines` | Sesión | Crea línea de Raíces (`201`). |
| `PUT` / `DELETE` | `/api/lines/:id` | Dueño o admin | Actualiza (exige `version`) o elimina (`version` opcional). |
| `POST` | `/api/lines/:id/restore` | Admin | Restaura la versión anterior de la línea. |
| `GET` | `/api/hours` | Público | Las 12 horas con su versión y `can_restore`. |
| `GET` | `/api/hours/:n` | Público | Una hora (`1`–`12`). |
| `PUT` | `/api/hours/:n` | Admin | Edita nombre, texto y arquetipo; exige `version`. |
| `POST` | `/api/hours/:n/restore` | Admin | Restaura la versión anterior de la hora. |
| `GET` | `/api/audit` | Admin | Registro de cambios (`?target_type=` opcional, paginación con `?limit=`). |
| `GET` | `/api/users` | Admin | Lista de usuarios (sin hashes). |
| `POST` | `/api/users/:id/role` | Admin | Cambia el rol (`admin` / `user`). |

Las acciones de auditoría registradas son: `auth.register`, `auth.login`, `auth.logout`, `user.bootstrap_admin`, `user.role_update`, `character.create`, `character.update`, `character.moderate`, `character.restore`, `character.delete`, `line.create`, `line.update`, `line.restore`, `line.delete`, `hour.update`, `hour.restore`.

## Base de datos y migraciones

- Motor: **SQLite** mediante `node:sqlite` (`DatabaseSync`). Por defecto en `data/horarium.sqlite` (configurable con `DATABASE_PATH`). Al abrir se activan `PRAGMA foreign_keys = ON`, `journal_mode = WAL` y `busy_timeout = 5000`.
- Las migraciones son archivos SQL versionados en `migrations/` (orden alfabético). Al arrancar, `server/db.mjs` crea la tabla `schema_migrations (name, applied_at)` y aplica las pendientes dentro de `BEGIN IMMEDIATE` … `COMMIT` (con `ROLLBACK` si algo falla). Cada migración se aplica una sola vez.
- **Migración 001 (`migrations/001_init.sql`)**:
  - `users` — `id`, `username` único sin distinguir mayúsculas, `password_hash` (bcrypt), `role` (`admin`/`user`), `created_at`.
  - `sessions` — `id` (hash SHA-256 del token), `user_id`, `csrf_token`, `created_at`, `expires_at`, `ip`, `user_agent`.
  - `login_attempts` — `id`, `ip`, `username`, `attempted_at` (índice por `ip, username, attempted_at`).
  - `characters` — campos del alma, `hour` (1–12), `line_id`, `image_id`, `owner_id`, `status` (`pendiente`/`aprobado`/`rechazado`), `version`, marcas de tiempo y `CHECK` de longitud/valores.
  - `relations` — vínculos dirigidos (`character_id`, `related_character_id`, `label`) con clave primaria compuesta y borrado en cascada.
  - `lines` — líneas de Raíces con `owner_id`, `status`, `version` y marcas de tiempo.
  - `hours` — las 12 horas (`n`, `name`, `text`, `archetype`, `version`, `updated_at`).
  - `audit_log` — `user_id`, `action`, `target_type`, `target_id`, `before_json`, `after_json`, `timestamp`, `ip`.
- **Siembra de horas**: si `hours` está vacía al arrancar, se insertan las 12 horas iniciales de `src/data.js` (versión 1). Los personajes no se siembran.
- **Cómo añadir una migración**: crea `migrations/002_descripcion.sql` con SQL idempotente cuando sea posible; se aplicará en el siguiente arranque. No edites migraciones ya aplicadas en una base existente: añade una nueva.
- **Copia de la base**: con el servidor detenido, copia `data/horarium.sqlite` (y `-wal`/`-shm` si existieran); o usa `sqlite3 data/horarium.sqlite ".backup 'copia.sqlite'"`.

## Copias de seguridad JSON

- **Exportar JSON** (en El Archivo) descarga `horarium-codice-AAAA-MM-DD.json` con formato versionado `horarium.backup` v1: personajes visibles para tu sesión, líneas y las 12 horas. No incluye retratos ni datos binarios.
- **Importar JSON** requiere sesión. Acepta el formato nuevo o una lista antigua de personajes, omite duplicados por nombre (sin distinguir mayúsculas) y registros inválidos, y añade lo que falte a través de la API: lo importado por un usuario nace **pendiente de revisión**; lo importado por un administrador nace aprobado. Los vínculos se reconstruyen si su alma destino ya existe o se ha importado antes.

## Pruebas

```powershell
npm.cmd run test:api     # API: node scripts/api-test.mjs (21 pruebas)
npm.cmd run smoke        # E2E escritorio 1440×900 (Chrome + Playwright)
npm.cmd run smoke:lite   # E2E móvil 390×844, tableta 820×1180 y movimiento reducido
```

En Linux o Termux usa `npm run test:api`, `npm run smoke` y `npm run smoke:lite` (sin `.cmd`).

- `test:api` arranca un servidor de prueba aislado con base SQLite temporal, comprueba registro/login, límite de intentos, permisos, validación de nombre, conflicto de versiones 409, moderación, restauración, líneas, horas, usuarios/roles, auditoría y protección de `/admin` y `/login`.
- `smoke.mjs` y `smoke-lite.mjs` arrancan su propio servidor aislado con `COOKIE_SECURE=false` (solo para la prueba HTTP local), crean un administrador aleatorio y manejan Chrome. No necesitas levantar nada antes. Las capturas se guardan en `shots/` (`lite-*.png` para la ligera).
- `smoke.mjs` recorre el flujo completo: invitado, registro, alma pendiente con retrato local (IndexedDB), búsqueda/filtros, ficha, `admin` (acceso, vista previa, edición, aprobación, rechazo, restauración, eliminación en dos pasos), líneas, horas, auditoría, roles, conflicto 409 entre dos sesiones (elegir la mía / conservar la del servidor), alta aprobada de custodio, «imagen local no disponible» en otro navegador, exportar/importar JSON, cierre de sesión y visibilidad pública.
- `smoke-lite.mjs` recorre movimiento reducido, móvil (menú, registro, alma pendiente con retrato, ficha, cierre de sesión desde el menú, `/admin` en móvil con vista previa y aprobación, pestañas, visibilidad pública) y tableta, con comprobación de desbordes horizontales.
- Requisitos E2E: Google Chrome en `C:\Program Files\Google\Chrome\Application\chrome.exe` (o variable `CHROME_PATH`). Los scripts terminan con código 1 si alguna comprobación falla o hay errores de consola/página.

## Despliegue en producción con HTTPS

HTTPS es obligatorio en producción: las cookies de sesión llevan `Secure`, HSTS se envía al usar TLS directo y `NODE_ENV=production` rechaza `COOKIE_SECURE=false`.

### Preparación común

```bash
npm ci
npm run build
NODE_ENV=production COOKIE_SECURE=true   # en el entorno del servicio
```

- Usa un dominio real (los certificados públicos no se emiten para IPs).
- No expongas `data/horarium.sqlite` por el servidor web (solo `dist/` es público) y restringe permisos del archivo y del `.env`.
- Mantén `data/` fuera de cualquier copia pública y haz copias periódicas.

### Opción A — HTTPS directo en Node (sin proxy)

Define `TLS_CERT_FILE`, `TLS_KEY_FILE`, `HOST=0.0.0.0`, `PORT=443` (o 8443 si no quieres privilegios de puerto 443) y `NODE_ENV=production`. El servidor usa `https.createServer`, añade HSTS y sirve la API y `dist/` por el mismo origen.

```bash
export NODE_ENV=production
export COOKIE_SECURE=true
export HOST=0.0.0.0
export PORT=443
export TLS_CERT_FILE=/etc/letsencrypt/live/horarium.example.org/fullchain.pem
export TLS_KEY_FILE=/etc/letsencrypt/live/horarium.example.org/privkey.pem
node server.mjs
```

Para obtener/renovar los certificados puedes usar Certbot (modo standalone o webroot antes de activar el puerto 443):

```bash
sudo certbot certonly --standalone -d horarium.example.org
sudo certbot renew --deploy-hook "systemctl restart horarium"
```

Con esta opción `TRUST_PROXY=0` salvo que haya otro proxy de confianza delante. Abre solo 443/tcp en el firewall.

### Opción B — Proxy inverso con terminación TLS (recomendado)

El proxy (Nginx, Caddy…) atiende 80/443, redirige a HTTPS y reenvía todo a Node en `127.0.0.1:4173`. El servidor Node debe escuchar solo en local:

```bash
export NODE_ENV=production
export COOKIE_SECURE=true
export HOST=127.0.0.1
export PORT=4173
export TRUST_PROXY=1        # el proxy debe sobrescribir X-Forwarded-For con la IP real del cliente
node server.mjs
```

**Nginx + Certbot** (ejemplo mínimo; `certbot --nginx` o `certbot certonly --webroot` para los certificados):

```nginx
server {
    listen 80;
    server_name horarium.example.org;
    location /.well-known/acme-challenge/ { root /var/www/certbot; }
    location / { return 301 https://$host$request_uri; }
}

server {
    listen 443 ssl http2;
    server_name horarium.example.org;

    ssl_certificate     /etc/letsencrypt/live/horarium.example.org/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/horarium.example.org/privkey.pem;
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;

    client_max_body_size 128k;   # la API limita a 64 KB y responde 413

    location / {
        proxy_pass http://127.0.0.1:4173;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
    }
}
```

`$proxy_add_x_forwarded_for` añade la IP del cliente al final; si solo hay un proxy delante, la IP real es la primera de la cabecera, que es la que lee el servidor cuando `TRUST_PROXY=1`. No actives `TRUST_PROXY` si el servidor es accesible directamente sin proxy: permitiría falsificar `X-Forwarded-For` y esquivar el límite de intentos.

**Caddy** (TLS automático, alternativa más corta):

```caddyfile
horarium.example.org {
    encode zstd gzip
    reverse_proxy 127.0.0.1:4173
}
```

Caddy fija `X-Forwarded-For` correctamente y gestiona los certificados por su cuenta. En ambos casos, `HOST=127.0.0.1` y `TRUST_PROXY=1`.

### Servicio systemd (Linux, ejemplo)

```ini
# /etc/systemd/system/horarium.service
[Unit]
Description=HORARIUM · El Libro del Tiempo
After=network.target

[Service]
Type=simple
User=horarium
WorkingDirectory=/opt/horarium
Environment=NODE_ENV=production
Environment=COOKIE_SECURE=true
Environment=HOST=127.0.0.1
Environment=PORT=4173
Environment=TRUST_PROXY=1
Environment=DATABASE_PATH=/var/lib/horarium/horarium.sqlite
ExecStart=/usr/bin/node server.mjs
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now horarium
sudo -u horarium ADMIN_USERNAME=custos ADMIN_PASSWORD='...' node scripts/create-admin.mjs
sudo systemctl restart horarium
```

### Comprobaciones tras desplegar

- `https://horarium.example.org/` carga la portada y `/login` permite iniciar sesión; en las herramientas del navegador la cookie `horarium_session` figura con `Secure`, `HttpOnly` y `SameSite=Strict`.
- `http://` redirige a `https://` (lo hace el proxy o el firewall; con TLS directo en Node usa el puerto 443 y redirige el 80 en el proxy).
- `/admin` sin sesión redirige a `/login?next=/admin`; con un usuario normal vuelve a `/`.
- El registro funciona, los CTA cambian según la sesión y las acciones de custodia quedan en el registro de cambios.
- Detrás de proxy, `TRUST_PROXY=1` hace que el límite de intentos use la IP real y no la del proxy.

## Seguridad aplicada

- Contraseñas con `bcryptjs` (12 rondas por defecto; nunca se registran en claro) y comparación contra hash ficticio para usuarios inexistentes.
- Sesiones opacas de 256 bits; en SQLite solo el hash SHA-256. Cookies `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/`, rotación de token al iniciar sesión/registrarse y borrado de sesiones caducadas.
- CSRF por doble envío en todas las rutas mutantes (incluidas login y registro).
- Límite de intentos de acceso (5 fallos / 15 min por IP + usuario) y mensajes genéricos.
- Validación y saneamiento en servidor de todos los campos (longitudes, enumerados, vínculos existentes, `CHECK` en SQLite); escapado de HTML en el cliente; límite de cuerpo de 64 KB (`413`).
- Cabeceras de seguridad: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy` y `Strict-Transport-Security` cuando hay HTTPS/TLS.
- Rutas estáticas sin listado de directorios y con protección frente a *path traversal*; el servidor web no sirve `data/`, `server/` ni `scripts/`.
- Olvido de contraseña: no hay correo ni recuperación automática; un administrador puede promover/actualizar credenciales con `scripts/create-admin.mjs` en el servidor o cambiar roles desde `/admin`.

## Estructura del proyecto

```text
index.html               Página pública (Portada, El Archivo, La Anatomía, La Rueda de las Horas, El Juramento, modales)
login.html               Página de acceso y registro (/login)
admin.html               Panel del custodio (/admin)
src/main.js              Controlador de la página pública: sesión, API, archivo, formulario, retratos, vínculos, conflicto, copias
src/login.js             Lógica de login/registro
src/admin.js             Lógica del panel de administración
src/api.js               Cliente HTTP con CSRF, reintentos y errores tipados
src/ui.js                Utilidades de interfaz (escape HTML, estados, fechas, bytes)
src/imageStore.js        Retratos en IndexedDB: compresión 512 px, WebP/JPEG, uso y cuota
src/backup.js            Exportar/importar copia JSON (horarium.backup v1 y formato antiguo)
src/data.js              Arquetipos, eras, sellos, horas iniciales, romanos
src/style.css            Sistema visual de la página pública
src/login.css            Estilos de la página de acceso
src/admin.css            Estilos del panel de custodia
server.mjs               Servidor HTTP/HTTPS: API + archivos estáticos de dist/ + cabeceras
server/config.mjs        Carga de .env, configuración y validación de producción
server/db.mjs            node:sqlite, migraciones, siembra de horas, transacciones
server/security.mjs      bcrypt, sesiones, cookies, CSRF, límite de intentos, utilidades de seguridad
server/validation.mjs    Validación/saneamiento de todos los cuerpos y parámetros
server/api.mjs           Rutas API, permisos, moderación, versiones, auditoría y errores uniformes
migrations/001_init.sql  Esquema inicial versionado
scripts/create-admin.mjs Crea o promueve al primer administrador desde variables de entorno
scripts/api-test.mjs     Pruebas de API con servidor temporal
scripts/smoke.mjs        E2E de escritorio (servidor temporal + Chrome)
scripts/smoke-lite.mjs   E2E móvil/tableta/movimiento reducido
scripts/_test-server.mjs Utilidades compartidas de servidor de prueba
.env.example             Plantilla de variables de entorno
.gitignore               Ignora node_modules, dist, data, .env, capturas…
vite.config.js           Compilación MPA (index, admin, login) y proxy /api para desarrollo
data/horarium.sqlite     Base de datos (se crea al arrancar; ignorada por git)
dist/                    Compilación de producción generada por Vite
```

## Notas y solución de problemas

- **El archivo se ve vacío**: es lo esperado en una instalación nueva. Inicia sesión, crea un alma (nace pendiente) y apruébala desde `/admin`, o crea una directamente como custodio.
- **¿Dónde están mis personajes?** En el servidor, en SQLite (`data/horarium.sqlite`). Ya no se usa `localStorage` para personajes. Borrar los datos del navegador solo elimina los retratos locales de ese navegador; las almas y sus textos siguen en el servidor.
- **No veo mi retrato en otro dispositivo**: es el comportamiento previsto; las imágenes nunca se suben. En el otro equipo se muestra el marco de sello con «imagen local no disponible».
- **`npm start` sirve una versión antigua tras cambiar el código**: ejecuta `npm run build` antes de arrancar (`npm.cmd run build` en PowerShell).
- **El servidor no arranca y menciona `COOKIE_SECURE=false` con `NODE_ENV=production`**: configura HTTPS (TLS directo o proxy con `TRUST_PROXY=1`) y deja `COOKIE_SECURE=true`.
- **Cookies que no persisten en la LAN por HTTP**: es lo correcto con `Secure`; para pruebas locales por HTTP en otro dispositivo usa `COOKIE_SECURE=false` solo en desarrollo, nunca en producción.
- **Olvidé la contraseña del administrador**: ejecuta de nuevo `scripts/create-admin.mjs` con el usuario existente y una contraseña nueva; lo promueve y actualiza la contraseña.
- **Puerto ocupado**: otro proceso usa `4173`; cierra la instancia anterior o usa `PORT=4174 node server.mjs` (en PowerShell, `$env:PORT=4174; node server.mjs`).
- **Consola con caracteres raros**: el servidor imprime símbolos decorativos que algunas consolas antiguas muestran mal; las URLs son correctas.

## Tecnologías

- [Vite](https://vite.dev/) 8 (vanilla JS, MPA)
- [GSAP](https://gsap.com/) 3 + ScrollTrigger
- [Lenis](https://lenis.darkroom.engineering/) (scroll suave)
- [bcryptjs](https://www.npmjs.com/package/bcryptjs) 3
- `node:sqlite` (SQLite integrado en Node), `node:crypto`, `node:http` / `node:https`
- Fuentes locales con `@fontsource`: Cinzel Decorative, Cinzel, Cormorant Garamond y Manrope (sin peticiones a Google Fonts)
- `playwright-core` para las pruebas E2E con Chrome local
