# HORARIUM · El Libro del Tiempo

Códice digital estático para presentar los personajes de una novela visual. La web pública se construye con **Vite** y se publica en **GitHub Pages**; no necesita servidor, base de datos ni autenticación en producción.

## Arquitectura

- **Frontend:** HTML + JavaScript vanilla (MPA de una sola entrada `index.html`), GSAP y Lenis para animaciones, fuentes locales con `@fontsource`.
- **Contenido:** archivos JSON versionados en `public/data/`:
  - `characters.json` — personajes publicados.
  - `lines.json` — líneas de Raíces.
  - `hours.json` — las 12 horas de la rueda.
  - `meta.json` — versión del esquema y recuentos.
- **Retratos:** imágenes locales en `public/images/characters/` (WebP recomendado, 512×768).
- **Carga:** `src/content.js` obtiene los JSON con `fetch` usando la ruta base de Vite (`/Horadium/` en GitHub Pages), normaliza los datos y aplica las horas embebidas de `src/data.js` como fallback si `hours.json` no está disponible.
- **Sin backend en producción:** no hay Node, SQLite, login, registro, panel de administración ni API.

## Requisitos

- Node.js 22.13 o superior (recomendado 24 LTS; ver `.nvmrc`).
- npm.

## Desarrollo

```bash
npm install
npm run dev        # http://localhost:5173/Horadium/
```

## Compilación y previsualización

```bash
npm run build      # genera dist/
npm run preview    # sirve dist/ en http://localhost:4173/Horadium/
npm run serve      # servidor estático persistente en /Horadium/ (0.0.0.0:8080)
```

El servidor persistente acepta `HOST`, `PORT` y `BASE_PATH` por variables de entorno y sirve el mismo prefijo `/Horadium/` para local y LAN, con el 404 propio del sitio.

## Contenido y datos

### Editar contenido

Edita directamente los JSON de `public/data/` y los retratos de `public/images/characters/`. Después ejecuta la validación:

```bash
npm run validate:data
```

El validador comprueba esquema, longitudes, enums, integridad de relaciones/líneas/imágenes y rechaza campos privados o prohibidos.

### Esquema de personaje

```json
{
  "id": "uuid-estable",
  "slug": "nombre-del-personaje-1234abcd",
  "name": "Nombre",
  "epithet": "Epíteto",
  "archetype": "soberano",
  "era": "Era Actual",
  "sigil": "sol",
  "history": "Historia del personaje…",
  "legacy": "Frase o legado…",
  "hour": 1,
  "line_id": null,
  "portrait": "images/characters/nombre-del-personaje-1234abcd.webp",
  "relations": [
    { "character_id": "uuid-de-otro-personaje", "label": "rival" }
  ]
}
```

- `archetype`: `soberano`, `errante`, `oraculo`, `sombra`.
- `era`: `Primera Era`, `Era de Bronce`, `Era de Ceniza`, `Era Actual`, `Fuera del Tiempo`.
- `sigil`: `sol`, `luna`, `corona`, `espada`, `ojo`, `llama`.
- `hour`: entero 1–12 o `null`.
- `portrait`: ruta relativa segura dentro de `public/` o `null`. Si la imagen falta, la ficha muestra el sello del personaje.
- `relations`: máximo 20; `character_id` debe existir en `characters.json` y no puede apuntar al propio personaje.

### Retratos

Coloca las imágenes en `public/images/characters/` con el nombre indicado en el campo `portrait`. Recomendaciones: WebP, 512×768 px, calidad 80, sin metadatos EXIF/GPS. No subas imágenes sin autorización o licencia.

### Exportar desde la base SQLite heredada

Si conservas la base `data/horarium.sqlite` de la versión con backend, puedes regenerar los JSON públicos (solo personajes y líneas aprobados, sin datos privados):

```bash
npm run export:data
npm run validate:data
```

El script abre SQLite en modo lectura y escribe `public/data/*.json`. La base local `data/` está ignorada por git y nunca debe publicarse.

## Pruebas

```bash
npm run test:content   # pruebas unitarias de normalización/carga/fallback
npm run test:site      # comprueba dist/ y sirve la web bajo /Horadium/
npm test               # validate:data + test:content + build + test:site
```

Las pruebas de sitio verifican que el artefacto no contiene restos del backend, que los assets/JSON/imágenes responden 200 bajo `/Horadium/` y que el 404 estático funciona.

## Despliegue en GitHub Pages

El workflow `.github/workflows/pages.yml` se ejecuta en `push` a `main`, pull requests y manualmente:

1. Instala dependencias con `npm ci`.
2. Valida los datos y ejecuta las pruebas de contenido.
3. Compila `dist/` y ejecuta las pruebas del sitio.
4. Comprueba que el artefacto no incluye archivos prohibidos.
5. En `main`, publica `dist/` con `actions/deploy-pages`.

Configuración necesaria en GitHub (una vez): **Settings → Pages → Source: GitHub Actions**.

La URL resultante será `https://<usuario>.github.io/Horadium/`. Si el repositorio se llama `<usuario>.github.io` o se usa un dominio propio, define `BASE_PATH=/` (y `CNAME` si aplica) en el build.

## Estructura

```text
index.html                 Página pública
src/main.js                Lógica de la página: archivo, ficha, rueda, animaciones
src/content.js             Carga y normalización de JSON estáticos
src/data.js                Catálogos, horas fallback y utilidades de fecha
src/ui.js                  Utilidades de escape de texto
src/style.css              Estilos
public/data/               JSON de contenido
public/images/characters/  Retratos locales
public/favicon.svg         Icono
public/404.html            Página de error estática
public/boot-guard.js       Failsafe del loader
scripts/export-static.mjs  Exportación desde SQLite heredado
scripts/validate-data.mjs  Validación de JSON y referencias
scripts/test-site.mjs      Pruebas del artefacto estático
tests/content.test.mjs     Pruebas de content.js
.github/workflows/         Despliegue a GitHub Pages
```

## Seguridad de publicación

- No se publican usuarios, contraseñas, sesiones, IPs, auditoría ni datos internos.
- El exportador aplica una allowlist de campos y filtra por estado aprobado.
- No subas `data/`, `.env*`, `dist/`, backups JSON ni bases SQLite al repositorio.
- GitHub Pages no permite cabeceras HTTP personalizadas; `index.html` incluye una política CSP meta restrictiva, el código escapa todo el contenido dinámico y el build no genera sourcemaps.

## Licencia

MIT — ver `LICENSE`.
