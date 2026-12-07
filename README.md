# Kubi — Tus agentes de IA 3D locales

**Kubi** es una interfaz *local-first* de agentes de IA 3D estilo *Designer Toy* que corre en tu propia computadora. Arranca limpia con tu **`Asistente Personal`** y te deja crear todos los **Kubis** y **Equipos** que quieras —cada uno con su personalidad, memoria persistente, silueta 3D única y carpeta de trabajo aislada.

---

## Qué podés hacer con Kubi

- **Creador Visual 3D en vivo:** Diseñá cada Kubi desde cero eligiendo nombre, rol, personalidad, color principal, **Silueta 3D** (`Kubi Orgánico`, `Kubi Robot`, `Kubi Bento`, `Kubi Búho`, `Kubi Monitor`, `Kubi Astro`, `Kubi Boom`), **Estilo de Cara / Ojos** (`Minimalista`, `Brillante`, `Visor LED`, `Analítico`, `Relajado`, `Monóculo`, `Feliz`, `Curioso`) y accesorio 3D, con vista previa giratoria 360° en tiempo real.
- **`Tu baúl de Kubis`:** Escenario 3D interactivo para ver a todos tus Kubis juntos, su estado en tiempo real y saltar directo a conversar con cualquiera en un clic.
- **Compañero Libre que baila al costado:** Desacoplá a tu Kubi de la cabecera para tenerlo flotando en el borde de la pantalla mientras trabajás, con animaciones, reacciones y modo baile.
- **Stickers y Post-its:** Pegá stickers de vinilo, frases rápidas o notas adhesivas editables directamente en los márgenes de cada chat.
- **Modo Claro y Modo Oscuro:** Cambiá al instante entre **Obsidiana** (oscuro) y **Blanco Estudio** (claro) con contraste adaptativo automático para cada color de Kubi.
- **Adjuntos multimodales:** Arrastrá o subí imágenes, PDFs, planillas y documentos directo al chat para que tu Kubi los analice.
- **Entregables descargables y Vista Previa de archivos:** Todo archivo que genera un Kubi (`.md`, `.csv`, `.xlsx`, `.html`, `.json`, `.txt`, `.pdf`) aparece en su bandeja de archivos con vista previa integrada y descarga directa.
- **Equipos colaborativos con `@`:** Uní 2 o más Kubis en un mismo chat para que trabajen en cadena o mencioná con `@Nombre` a un integrante específico.
- **Paleta rápida `Ctrl + K`:** Saltá entre Kubis, equipos, `Tu baúl de Kubis`, tema claro/oscuro o creación de nuevos agentes sin soltar el teclado.

---

## Stack Tecnológico

- **Frontend:** React + TypeScript + Vite + Three.js + Tailwind CSS
- **Motor de IA:** **Gemini 4 Hydrogen** (configurable desde la app o `.env`)
- **Arquitectura *local-first*:** Tus Kubis viven en `bots/<slug>/`, tus equipos en `teams/` y las memorias e historiales quedan 100% en tu máquina.

---

## Instalación en 3 pasos

### 1. Cloná el repositorio e instalá dependencias
```bash
[git clone https://github.com/FrancoBarrera00/Kubi.git)
cd kubi
npm run monitor:install
```

### 2. Configurá tu `GEMINI_API_KEY`
Copiá `.env.example` a `.env` y pegá tu clave gratuita de [Google AI Studio](https://aistudio.google.com/apikey) (también podés cargarla directo desde el botón **API Key** dentro de Kubi):

```bash
cp .env.example .env
```

```env
GEMINI_API_KEY=tu_api_key_de_google_ai_studio_aqui
GEMINI_MODEL=gemini-4-hydrogen
```

### 3. Levantá Kubi en local
```bash
npm run monitor
```

Abrí la URL local que muestra Vite (por defecto `http://localhost:5174` o `http://localhost:5173`) y empezá a charlar con tu **`Asistente Personal`** o creá tu primer Kubi con el botón **`+`**.

---

## Estructura del proyecto

```text
.
├── AGENTS.md                        # Orquestador global y reglas de seguridad
├── .env.example                     # Plantilla segura de variables de entorno
├── .gitignore                       # Bloquea .env, memorias, chats, equipos y workspaces
├── package.json                     # Scripts rápidos (npm run monitor / monitor:install / monitor:build)
├── dashboard/                       # Interfaz 3D y servidor local de Kubi
├── .agents/skills/                  # Skills reutilizables (ordenar carpetas, Gmail, Excel, memoria)
└── bots/
    └── asistente-personal/          # Kubi inicial limpio listo para usar
        ├── AGENTS.md
        └── workspace/.gitkeep
```

---

## Seguridad y privacidad

- **Confirmación explícita obligatoria:** Ningún Kubi puede enviar correos, borrar archivos ni ejecutar acciones destructivas sin vista previa y confirmación explícita (`"dale"` o `"confirmar"`).
- **`.gitignore` blindado:** `.env`, `.env.local`, `node_modules/`, `dashboard/dist/`, `**/chat_history.json`, `**/memoria.md`, `**/status.json`, `teams/`, tus Kubis personalizados y los archivos de `bots/*/workspace/` (salvo `.gitkeep`) quedan ignorados por Git automáticamente.
- **Sin claves en código:** Tu `GEMINI_API_KEY` nunca se sube al repositorio.

---

## Licencia

Usalo, modificalo y compartilo libremente para crear tu propio estudio local de agentes 3D.
