---
name: gestion-gmail
description: Lista correos no leídos en Gmail, crea borradores seguros y envía correos únicamente tras vista previa y confirmación explícita del usuario.
---

# Skill: Gestión de Gmail

Usá esta skill cuando el usuario pida revisar correos sin leer, redactar respuestas en borrador o enviar un correo electrónico desde su cuenta de Gmail.

## Herramienta

Script Python (requiere `pip install -r requirements.txt`):
`.agents/skills/gestion-gmail/tools/gmail_cliente.py`

## Configuración inicial en 3 pasos (`credentials.json`)

Si `credentials.json` todavía no existe en la raíz del proyecto, compartile al usuario esta guía exacta:

1. **Crear proyecto y habilitar la API:** Entrá a [Google Cloud Console](https://console.cloud.google.com/), creá un proyecto (ej. `Antigravity Bots`), buscá **Gmail API** en *APIs y servicios > Biblioteca* y hacé clic en **Habilitar**.
2. **Configurar pantalla de consentimiento y credenciales OAuth:** En *APIs y servicios > Pantalla de consentimiento OAuth*, elegí **Externo** (en modo prueba) y agregá tu correo en *Usuarios de prueba*. Luego andá a *Credenciales > Crear credenciales > ID de cliente de OAuth*, elegí tipo **App de escritorio** y descargá el JSON.
3. **Guardar como `credentials.json`:** Renombrá el archivo descargado a `credentials.json` y ponelo en la raíz de este repositorio. Ya está incluido en `.gitignore` junto con `token.json` para que nunca se suba a GitHub. La primera vez que corras el script, se abrirá el navegador para autorizar el acceso.

## Comandos disponibles

### 1. Listar correos no leídos (solo lectura)
```bash
python .agents/skills/gestion-gmail/tools/gmail_cliente.py list-unread --max-results 10
```

### 2. Crear un borrador seguro (recomendado por defecto)
```bash
python .agents/skills/gestion-gmail/tools/gmail_cliente.py create-draft --to "destinatario@ejemplo.com" --subject "Asunto" --body "Cuerpo del mensaje"
```

### 3. Enviar correo (SOLO tras confirmación explícita `"dale"` / `"confirmar"`)
Antes de enviar, **siempre** mostrá al usuario:
- **Para:** destinatario
- **Asunto:** asunto exacto
- **Mensaje:** cuerpo completo

Recién cuando el usuario responda `"dale"` o `"confirmar"`, ejecutá:
```bash
python .agents/skills/gestion-gmail/tools/gmail_cliente.py send-draft --draft-id "<ID_DEL_BORRADOR>" --confirm
```
O para envío directo confirmado:
```bash
python .agents/skills/gestion-gmail/tools/gmail_cliente.py send --to "destinatario@ejemplo.com" --subject "Asunto" --body "Cuerpo del mensaje" --confirm
```

## Regla de seguridad
- **NUNCA** pases `--confirm` sin haber mostrado el correo completo y recibido confirmación explícita del usuario.
- **NUNCA** leas ni imprimas el contenido de `credentials.json` o `token.json` en el chat.
