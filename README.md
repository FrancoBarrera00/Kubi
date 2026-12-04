# Fábrica de Bots para Antigravity

Repositorio plantilla listo para clonar en **Google Antigravity** y levantar tu propio equipo de bots autónomos locales (estilo Grokbot local): cada bot tiene su propia personalidad, su memoria persistente, su carpeta de trabajo aislada y acceso a herramientas reutilizables (*skills*).

---

## Qué trae este repositorio

```text
.
├── AGENTS.md                        # Orquestador global y creador interactivo de bots
├── requirements.txt                 # Dependencias Python (para la skill de Gmail)
├── .gitignore                       # Protege credenciales, .env y archivos personales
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
- **`.gitignore` blindado:** Los archivos `.env`, `credentials.json`, `token.json`, `.venv/` y cualquier archivo personal que guardes en `bots/*/workspace/` quedan ignorados por Git automáticamente.
- **Memoria limpia:** La skill `memoria-persistente` prohíbe guardar contraseñas, API keys o datos sensibles en `memoria.md`.

---

## Licencia

Usalo, modificalo y compartilo libremente como plantilla base para tus propios agentes locales en Antigravity.
