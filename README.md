# QA Groovy Studio

Plataforma de automatización QA móvil (**Android · Appium · Groovy · React + TypeScript**) con grabación en vivo, Spy de objetos, formulación de casos con IA, ejecución sobre dispositivo y captura de evidencia en video (`.mp4`).

---

## Módulos principales

* **1. Grabar y Spy (Taller en vivo):** Inspecciona objetos en pantalla, graba pasos, carga tests guardados para depurar y reproduce flujos viendo el dispositivo en vivo.
* **2. Formular (IA) y 2.5. Casos de Prueba:** Ayuda a estructurar casos de prueba, keywords y lógica de apoyo con asistencia de IA.
* **3. Tests y Keys:** Administra el repositorio de tests guardados, keys/acciones y selectores (`targetObjectId` / locators).
* **4. Ejecutar / Historial:** Ejecuta pruebas formales en el dispositivo conectado, graba video de pantalla (`.mp4`) y guarda el historial con resultados y logs.

---

## Estructura del proyecto

```text
QA-develop/
├── README.md          # Documentación general del proyecto
├── .gitignore         # Exclusiones de dependencias, secretos y videos pesados
├── frontend/          # Interfaz web en React + TypeScript
├── backend/           # API REST y orquestador de ejecución (ADB / Appium / Groovy)
└── workspace/         # Archivos generados en ejecución
    ├── recordings/    # Videos finales (.mp4)
    └── runs/          # Evidencia por corrida (recording.mp4, result.json, logs)
```

---

## Requisitos previos

* **Node.js** y **npm** instalados.
* **ADB (Android Debug Bridge)** en el `PATH` y depuración USB activa en el dispositivo o emulador (`adb devices`).
* **Appium / Groovy** configurados según los flujos que ejecuten acciones reales en pantalla.
* **FFmpeg** *(opcional)* en el `PATH` si se desean unir segmentos de video en pruebas largas.

---

## Puesta en marcha

```bash
# 1. Instalar dependencias
cd backend && npm install
cd ../frontend && npm install

# 2. Verificar tipos en TypeScript
cd ../frontend && npx tsc --noEmit
cd ../backend && npx tsc --noEmit
```

Después levanta los servicios de `backend` y `frontend`, abre la aplicación web y verifica que el dispositivo Android aparezca conectado por ADB.

---

## Grabación de video (`.mp4`) y evidencia

* Al marcar **Grabar pantalla (.mp4)** en **4. Ejecutar / Historial**, el backend inicia `adb shell screenrecord` por corrida con nombre remoto único (`/sdcard/qa_<stamp>.mp4`).
* Al terminar la ejecución (incluso si falla o lanza excepción), se detiene con señal limpia (`SIGINT` / `pkill -2`) para que el `.mp4` cierre bien y no quede corrupto ni vacío.
* El video queda en `workspace/recordings/<test>_<stamp>.mp4` y en `workspace/runs/<stamp>/recording.mp4`, asociado a la corrida.
* **Límite de 180 segundos:** `adb shell screenrecord` tiene un tope nativo de 3 minutos por proceso; para pruebas largas conviene trabajar por segmentos y unirlos.

---

## Buenas prácticas en pasos y ejecuciones

* **Espera vs. scroll:** Distinguir entre esperar un texto visible en pantalla o hacer scroll hasta encontrarlo (con límite de intentos para evitar bucles).
* **Productos genéricos o específicos:** Guardar alcance y nombre del producto para que el test resista mejor cambios en la app.
* **Revisar resultado real:** Un estado `OK` o código `0` indica que el runner cerró sin error fatal; conviene validar siempre en pantalla y con el video/log que el flujo ocurrió como esperabas.