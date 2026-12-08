<div align="center">

# Kubi

*Creá, coleccioná y chateá con tus propios asistentes de IA en 3D desde tu compu.*

<p>
  <a href="https://github.com/FrancoBarrera00/Kubi/archive/refs/heads/main.zip">
    <img src="https://img.shields.io/badge/Descargar_Kubi_(ZIP)-2563EB?style=for-the-badge&logo=github&logoColor=white" alt="Descargar Kubi (ZIP)" />
  </a>
  &nbsp;
  <a href="https://aistudio.google.com/apikey">
    <img src="https://img.shields.io/badge/Motor-Gemini_4_Hydrogen-0EA5E9?style=for-the-badge&logo=googlegemini&logoColor=white" alt="Motor Gemini 4 Hydrogen" />
  </a>
</p>

<br />

<img src="./docs/vitrina.png" alt="Vitrina 3D de Kubi" width="850" />

</div>

---

## ¿Qué es Kubi?

**Kubi** es tu espacio personal de asistentes de IA en 3D que corre **100% en tu compu**. Arranca listo con tu **Asistente Personal** y podés sumar todos los personajes que necesites.

Armá tu propio equipo —profe de inglés, nutricionista, organizador de gastos o compañero de estudio— con su forma, color, personalidad y memoria, ordenados en tu **Vitrina 3D**.

---

## Qué podés hacer

- **Diseñá cada Kubi a tu gusto:** Elegí nombre, color, forma 3D (`Kubi Orgánico`, `Kubi Robot`, `Kubi Búho`, `Kubi Astro`, etc.), expresión de cara y accesorios girándolo en vivo.
- **Roles inteligentes en 1 clic:** Escribís una idea corta (ej. *"nutricionista deportivo"*) y el botón **Armar rol profesional** redacta solo cómo debe pensar y ayudarte, sin saber escribir prompts.
- **Tu Vitrina 3D:** Mirá a todos tus Kubis iluminados con su propio color y sumá nuevos desde los cubículos vacíos.
- **Compañero en pantalla:** Desacoplá a tu Kubi para que te acompañe y baile al costado mientras trabajás, con stickers y notas adhesivas.
- **Archivos reales:** Arrastrá fotos, PDFs o planillas al chat para que los analice, y descargá los documentos o tablas que cree para vos.
- **Trabajo en equipo:** Juntá dos o más Kubis en un mismo chat para que colaboren usando `@`.
- **Modo Claro y Modo Oscuro:** Cambiá el ambiente en un clic con colores que se adaptan a cada personaje.

<!-- <p align="center"><img src="docs/chat.png" alt="Chat con Kubi" width="850" /></p> -->

---

## Cómo abrir Kubi en 3 pasos

1. **Descargá y descomprimí:** Bajá el [ZIP de Kubi](https://github.com/FrancoBarrera00/Kubi/archive/refs/heads/main.zip) y extraé la carpeta en tu compu.
2. **Instalá Node.js (una sola vez):** Descargalo desde [nodejs.org/es](https://nodejs.org/es) y dale *Siguiente* hasta finalizar.
3. **Hacé doble clic en `ABRIR_KUBI.bat`:** Se abre solo en tu navegador; tocá **API Key** y pegá tu clave gratuita de [Google AI Studio](https://aistudio.google.com/apikey).

---

## Privacidad

Todos tus chats, memorias, personajes y archivos quedan guardados **únicamente en tu computadora**. Tu API Key nunca se comparte ni se sube a ningún lado.

<details>
<summary><strong>Para desarrolladores</strong></summary>

<br />

**Stack:** `React` · `TypeScript` · `Vite` · `Three.js` · `Tailwind CSS` · `Gemini 4 Hydrogen`

```bash
git clone https://github.com/FrancoBarrera00/Kubi.git
cd Kubi
npm run monitor:install
cp .env.example .env
npm run monitor
```

</details>
