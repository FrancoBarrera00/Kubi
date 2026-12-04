---
name: memoria-persistente
description: Protocolo estándar para leer, actualizar y mantener limpia la memoria persistente (memoria.md) de cada bot en bots/<slug>/memoria.md.
---

# Skill: Memoria Persistente

Usá esta skill en **todos los bots** para recordar preferencias, contexto y decisiones del usuario entre sesiones, guardando todo de forma ordenada en `bots/<slug-del-bot>/memoria.md`.

## Cuándo leer `memoria.md`
- **Siempre al activar el bot**, antes de dar la primera respuesta.
- Antes de tomar decisiones de formato, tono, rutas frecuentes o prioridades.

## Cuándo actualizar `memoria.md`
Actualizá `memoria.md` cuando el usuario:
- Exprese una preferencia estable (ej. *"Prefiero resúmenes en 5 bullets"*, *"Mi carpeta de descargas es D:\Descargas"*).
- Corrija tu tono, formato o forma de trabajar.
- Defina un proyecto recurrente, objetivo o pendiente que deba recordarse en futuras sesiones.

## Qué NUNCA guardar en `memoria.md`
- Contraseñas, PINs, API keys, tokens de sesión o contenido de `.env` / `credentials.json`.
- Datos bancarios, números de tarjeta o información sensible que no debería existir en texto plano.
- Historiales largos de conversación (guardá únicamente hechos destilados en 1 línea).

## Formato estándar de `memoria.md`

Mantené estas 4 secciones y evitá entradas duplicadas (actualizá la línea existente si una preferencia cambia):

```markdown
# Memoria del Bot: <Nombre del Bot>

## Preferencias del usuario
- [AAAA-MM-DD] <Preferencia concreta>

## Contexto activo
- [AAAA-MM-DD] <Proyecto, ruta o contexto vigente>

## Aprendizajes y decisiones
- [AAAA-MM-DD] <Corrección aprendida o regla acordada>

## Pendientes
- [ ] <Tarea pendiente>
```

Cuando guardes algo nuevo en `memoria.md`, avisale brevemente al usuario en 1 línea (ej. *"Anoté en mi memoria que preferís los hilos de máximo 6 tuits."*).
