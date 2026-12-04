---
name: ordenar-carpetas
description: Escanea carpetas locales, muestra una vista previa segura (--dry-run), ordena archivos por tipo o fecha y permite revertir el último ordenamiento con --undo.
---

# Skill: Ordenar Carpetas

Usá esta skill cuando el usuario pida limpiar, clasificar u ordenar archivos en una carpeta (por ejemplo: Descargas, Escritorio o una carpeta de proyecto).

## Herramienta

Script Python estándar (sin dependencias externas):
`.agents/skills/ordenar-carpetas/tools/organizador.py`

## Flujo obligatorio (Seguridad Primero)

1. **Siempre correr vista previa primero (`--dry-run`):**
   ```bash
   python .agents/skills/ordenar-carpetas/tools/organizador.py --path "<RUTA>" --mode tipo --dry-run
   ```
   Modos disponibles:
   - `tipo` (por defecto): agrupa en `Documentos`, `Imagenes`, `Videos`, `Audio`, `Comprimidos`, `Codigo`, `Instaladores`, `Otros`.
   - `fecha`: agrupa por fecha de modificación (`AAAA-MM`).
   - `tipo-fecha`: agrupa por `<Tipo>/AAAA-MM`.

2. **Mostrar la vista previa al usuario y pedir confirmación explícita:**
   Resumí cuántos archivos se moverían y a qué carpetas, y pedí confirmación (`"dale"` o `"confirmar"`). **Nunca** ejecutes `--apply` sin aprobación previa.

3. **Aplicar solo tras recibir confirmación:**
   ```bash
   python .agents/skills/ordenar-carpetas/tools/organizador.py --path "<RUTA>" --mode tipo --apply
   ```
   El script guarda automáticamente un manifiesto `.organizador_undo.json` dentro de la carpeta ordenada (ignorado por `.gitignore`) y nunca sobrescribe archivos existentes (resuelve colisiones con sufijos `_1`, `_2`, etc.).

4. **Deshacer si el usuario cambia de opinión (`--undo`):**
   ```bash
   python .agents/skills/ordenar-carpetas/tools/organizador.py --path "<RUTA>" --undo
   ```
   Devuelve cada archivo a su ubicación exacta anterior y elimina las subcarpetas vacías creadas por el organizador.

## Reglas de seguridad
- No uses `--recursive` salvo que el usuario lo pida explícitamente (evita desarmar repositorios o proyectos anidados).
- Nunca ejecutes esta herramienta sobre carpetas del sistema operativo (`C:\Windows`, `/System`, etc.) ni sobre la raíz de este repositorio.
