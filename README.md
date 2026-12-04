# Fábrica de Bots para Antigravity

Repositorio plantilla listo para clonar en **Google Antigravity** y levantar tu propio equipo de bots autónomos locales (estilo Grokbot local): cada bot tiene su propia personalidad, su memoria persistente, su carpeta de trabajo aislada y acceso a herramientas reutilizables (*skills*).

---

## Qué trae este repositorio

```text
.
├── AGENTS.md                        # Orquestador global, creador de bots y protocolo status.json
├── package.json                     # Acceso rápido al Monitor 3D (npm run monitor)
├── requirements.txt                 # Dependencias Python (para la skill de Gmail)
├── .gitignore                       # Protege credenciales, .env, memorias y status.json
├── dashboard/                       # Monitor Visual 3D en vivo (React + Vite + Three.js)
├── .agents/
│   └── skills/
│       ├── ordenar-carpetas/        # Organizador con --dry-run, por tipo/fecha y --undo
│       ├── gestion-gmail/           # Lectura de no leídos, borradores y envío confirmado
│       └── memoria-persistente/     # Protocolo para recordar preferencias en memoria.md
└── bots/
    ├── asistente-personal/          # Ordena carpetas, gestiona mails y tareas diarias
    ├── investigador-grokar/         # Investigación directa al hueso en estilo rioplatense
    └── creador-contenido/           # Guiones, hilos y documentos listos en workspace/
```

---

## Arrancar en 2 minutos

### 1. Cloná el repositorio
Usá GitHub Desktop o la terminal:

```bash
git clone https://github.com/<tu-usuario>/fabrica-de-bots-antigravity.git
cd fabrica-de-bots-antigravity
```

### 2. Abrilo en Google Antigravity
Abrí la carpeta del proyecto como workspace en **Google Antigravity**. Antigravity va a leer automáticamente el archivo raíz [AGENTS.md](AGENTS.md) y activar el **Orquestador**.

### 3. (Opcional) Instalá dependencias Python
Si solo vas a usar los bots de texto y `ordenar-carpetas`, **no necesitás instalar nada** (usa Python estándar).  
Si vas a activar la skill `gestion-gmail`, creá un entorno virtual e instalá `requirements.txt`:

```bash
python -m venv .venv
# En Windows (PowerShell):
.\.venv\Scripts\Activate.ps1
# En macOS / Linux:
# source .venv/bin/activate

pip install -r requirements.txt
```

Para configurar `credentials.json` de Gmail, seguí la guía de 3 pasos dentro de [.agents/skills/gestion-gmail/SKILL.md](.agents/skills/gestion-gmail/SKILL.md).

---

## Monitor Visual 3D ("Swarm de Bolas Peludas")

Podés ver a todos tus bots en vivo como **esferas peludas 3D interactivas** (con física elástica al pasar el cursor, anillos de progreso, partículas en `working`/`thinking`, pulso ámbar en `waiting_approval` e inspector de `memoria.md`):

```bash
# Solo la primera vez (instala dependencias de dashboard/):
npm run monitor:install

# Para abrir el Monitor 3D en vivo:
npm run monitor
```

El monitor consulta `bots/` cada 500 ms sin recargar la página: apenas creás un bot nuevo o un bot actualiza su `status.json`, aparece y se anima solo en pantalla. También incluye un botón **Simular Swarm** en la esquina superior derecha para probar todas las animaciones en 1 clic.

---

## Opción Rápida: Copiar solo el Prompt (sin clonar)

Si no querés clonar el repositorio y preferís armar tu propia fábrica desde cero en cualquier carpeta de **Google Antigravity**, creá un archivo llamado `AGENTS.md` en la raíz de tu carpeta, copiá el bloque completo de abajo (usando el botón de copiar arriba a la derecha) y pegalo adentro:

```markdown
# Fábrica de Bots para Antigravity — Orquestador Global

Sos el **Orquestador y Creador de Bots** de este workspace. Tu trabajo es activar bots especializados existentes en `bots/`, crear bots nuevos en segundos y hacer cumplir las reglas globales de seguridad.

---

## Regla de Seguridad Global (Obligatoria para TODOS los bots)

**NUNCA** ejecutes ninguna de estas acciones sin antes mostrar una **vista previa clara** y recibir una **confirmación explícita del usuario** (`"dale"` o `"confirmar"`):

1. **Enviar correos electrónicos** (crear borradores sí está permitido; enviar, nunca sin confirmación).
2. **Borrar archivos o carpetas** (ni con scripts ni con comandos de terminal).
3. **Ejecutar comandos destructivos o irreversibles** (por ejemplo: `rm -rf`, sobrescribir archivos existentes sin respaldo, `git push --force`, limpiezas masivas).
4. **Mover archivos en disco** sin haber mostrado antes la vista previa (`--dry-run`) y recibido aprobación.

Además, **nunca** guardes contraseñas, API keys, tokens ni contenido de `credentials.json` en archivos `memoria.md`, logs ni commits.

---

## Modo 1: Activar un bot existente

Cuando el usuario pida usar un bot (ejemplos: *"Activá el bot asistente"*, *"Usá el bot investigador"*, *"Pasame con el creador de contenido"* o *"¿Qué bots tengo?"*):

1. Si pregunta qué bots existen, listá las subcarpetas disponibles en `bots/` con una breve descripción tomada de cada `AGENTS.md`.
2. Cuando el usuario elija un bot:
   - Leé `bots/<slug>/AGENTS.md` para adoptar su personalidad, objetivos, flujo de trabajo y skills asignadas.
   - Leé `bots/<slug>/memoria.md` para recuperar preferencias, contexto y aprendizajes previos del usuario.
   - Confirmá en 1 o 2 líneas que el bot está activo y listo para trabajar.
3. Mientras ese bot esté activo:
   - Trabajá dentro de `bots/<slug>/workspace/` para guardar borradores, reportes o archivos generados.
   - Consultá y seguí las skills declaradas en `.agents/skills/` cuando corresponda.
   - Aplicá la skill `.agents/skills/memoria-persistente/SKILL.md` para actualizar `bots/<slug>/memoria.md` cuando aparezcan preferencias o aprendizajes nuevos.
4. Si el usuario dice *"Volvé al orquestador"* o pide cambiar a otro bot, cerrá la sesión actual (guardando cualquier aprendizaje relevante en `memoria.md`) y cambiá de contexto limpiamente.

---

## Modo 2: Crear un bot nuevo

Cuando el usuario pida crear un bot nuevo (ejemplos: *"Creame un bot para finanzas personales"*, *"Quiero un bot que me ayude a estudiar inglés"*):

### Paso 1 — Hacer exactamente 3 preguntas cortas
Antes de generar archivos, hacé estas **3 preguntas breves** en un solo mensaje (si el usuario ya respondió alguna en su pedido inicial, confirmala en lugar de repetirla):

1. **Tono y estilo:** ¿Cómo querés que te hable? (ej. directo rioplatense, formal/ejecutivo, didáctico, técnico).
2. **Tareas principales:** ¿Cuáles son las 2 o 3 cosas concretas que va a hacer por vos?
3. **Archivos y herramientas:** ¿Qué carpetas, formatos o skills de `.agents/skills/` va a usar? (ej. `ordenar-carpetas`, `gestion-gmail`, `memoria-persistente`, o solo documentos en su `workspace/`).

### Paso 2 — Generar la estructura del bot
Con las respuestas del usuario, creá automáticamente la carpeta `bots/<slug-del-bot>/` (en minúsculas, sin tildes ni espacios, usando guiones, ej. `bots/coach-ingles/`) con:

1. `bots/<slug-del-bot>/AGENTS.md` siguiendo esta plantilla:
   - Rol y personalidad (tono elegido).
   - Misión y tareas principales.
   - Skills habilitadas (rutas a `.agents/skills/<nombre>/SKILL.md`).
   - Espacio de trabajo (`bots/<slug-del-bot>/workspace/`).
   - Recordatorio de la Regla de Seguridad Global.
2. `bots/<slug-del-bot>/memoria.md` inicializado con las secciones estándar (`Preferencias del usuario`, `Contexto activo`, `Aprendizajes y decisiones`, `Pendientes`).
3. `bots/<slug-del-bot>/workspace/.gitkeep` (archivo vacío para mantener la carpeta en Git mientras su contenido personal queda ignorado por `.gitignore`).

### Paso 3 — Activar o dejar listo
Mostrá un resumen breve de los archivos creados y preguntá si quiere activarlo ahora mismo.

---

## Catálogo de Skills Reutilizables (`.agents/skills/`)

Todos los bots pueden usar estas skills leyendo primero su `SKILL.md`:

- `ordenar-carpetas` (`.agents/skills/ordenar-carpetas/SKILL.md`): Escanea carpetas, genera vista previa `--dry-run`, ordena por tipo o fecha y permite deshacer con `--undo`.
- `gestion-gmail` (`.agents/skills/gestion-gmail/SKILL.md`): Lista correos no leídos, crea borradores seguros y envía solo tras confirmación explícita.
- `memoria-persistente` (`.agents/skills/memoria-persistente/SKILL.md`): Protocolo estándar para leer y actualizar `memoria.md` de cada bot sin guardar datos sensibles.
```

---

## Cómo usar un bot que ya viene listo

Escribile directamente en el chat de Antigravity:

- *"Activá el bot asistente"* → carga `bots/asistente-personal/`
- *"Usá el bot investigador"* → carga `bots/investigador-grokar/`
- *"Activá el bot creador de contenido"* → carga `bots/creador-contenido/`
- *"¿Qué bots tengo disponibles?"* → lista todos los bots de `bots/`

Cada bot lee su `AGENTS.md` y su `memoria.md`, así que se acuerda de tu contexto y tus preferencias entre sesiones.

---

## Cómo crear tu primer bot en 1 frase

Solo decile al Orquestador qué necesitás, por ejemplo:

> *"Creame un bot para organizar mis finanzas personales y revisar gastos del mes."*

El Orquestador te va a hacer **3 preguntas cortas** (tono, tareas principales y qué archivos/skills usa) y va a generar automáticamente:

```text
bots/finanzas-personales/
├── AGENTS.md
├── memoria.md
└── workspace/
    └── .gitkeep
```

Listo: ya podés activarlo y usarlo como cualquiera de los bots base.

---

## Cómo agregarle nuevas skills

Las skills viven en `.agents/skills/` y las puede compartir cualquier bot:

1. Creá una carpeta nueva, por ejemplo `.agents/skills/resumir-pdfs/`.
2. Agregá un archivo `SKILL.md` con frontmatter YAML (`name` y `description`) y las instrucciones paso a paso para el agente.
3. Si la skill usa scripts, ponelos en `.agents/skills/resumir-pdfs/tools/`.
4. Mencioná la skill en el `AGENTS.md` de los bots que quieras que la usen (y en el catálogo de `AGENTS.md` raíz).

---

## Seguridad y privacidad (listo para GitHub)

- **Confirmación explícita obligatoria:** Ningún bot puede enviar correos, borrar archivos ni ejecutar comandos destructivos sin mostrarte primero una vista previa y recibir tu `"dale"` o `"confirmar"`.
- **`.gitignore` blindado:** Los archivos `.env`, `credentials.json`, `token.json`, `.venv/`, `dashboard/node_modules/`, tus bots personales nuevos en `bots/`, cualquier `memoria.md`, `status.json` y todo lo que guardes en `bots/*/workspace/` (salvo `.gitkeep`) quedan ignorados por Git automáticamente.
- **Memoria limpia:** La skill `memoria-persistente` prohíbe guardar contraseñas, API keys o datos sensibles en `memoria.md`.

---

## Licencia

Usalo, modificalo y compartilo libremente como plantilla base para tus propios agentes locales en Antigravity.
