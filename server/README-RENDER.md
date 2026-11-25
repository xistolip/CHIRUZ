# Servidor Versus de CHIRUZ en Render

Esta guía publica únicamente el servidor WebSocket del modo Versus. El frontend de CHIRUZ continúa en su hosting actual. No contiene secretos y no modifica `public/multiplayer/bootstrap.json` automáticamente.

## Qué quedó preparado

- `versus-standalone.mjs` crea el servidor HTTP y enlaza el referee autoritativo.
- `GET /api/health` responde `200` con el build del protocolo.
- `GET /` devuelve información básica del servicio.
- WebSocket seguro en `/ws` cuando Render entrega la URL `https://...`.
- `ALLOWED_ORIGINS` restringe qué origen del frontend puede abrir una sala.
- `PORT` se lee desde el entorno del proveedor.

## Paso 0: comprobar localmente

Desde el directorio del proyecto:

```bash
cd server
npm ci
PORT=10000 ALLOWED_ORIGINS=http://localhost:3000 npm run start:versus
```

En otra terminal:

```bash
curl http://127.0.0.1:10000/api/health
```

Debe aparecer `"status":"ok"`. Para detenerlo, usa `Ctrl+C`.

## Paso 1: subir el código a un repositorio

Render necesita leer el código desde un repositorio Git conectado. Sube el proyecto que contiene la carpeta `server/` a tu repositorio. No subas archivos `.env` ni claves privadas.

Si el repositorio contiene también el frontend, no hay problema: en Render se indicará `server` como directorio raíz del servicio.

## Paso 2: crear el servicio en Render

1. Entra en [Render Dashboard](https://dashboard.render.com/).
2. Elige **New → Web Service**.
3. Conecta el repositorio de CHIRUZ.
4. Selecciona la rama que contiene este código.
5. Configura estos valores:

- **Name:** `chiruz-versus`
- **Root Directory:** `server`
- **Runtime:** `Node`
- **Build Command:** `npm install`
- **Start Command:** `node versus-standalone.mjs`
- **Plan:** `Free` para pruebas
- **Health Check Path:** `/api/health`

Render exige que el proceso escuche en `0.0.0.0` y use el `PORT` que asigna la plataforma; el archivo preparado ya cumple ambas condiciones.

No combines esta configuración con `--prefix server`, `--workspace server` ni `cd server`: al usar **Root Directory = `server`**, Render ya ejecuta ambos comandos dentro de esa carpeta. Si prefieres no usar Root Directory, deja ese campo vacío y utiliza exactamente estos comandos alternativos:

```text
Build Command: npm install --prefix server
Start Command: node server/versus-standalone.mjs
```

Usa una sola de las dos configuraciones, no una mezcla.

6. En **Environment Variables**, añade:

```text
ALLOWED_ORIGINS=https://TU-URL-PUBLICA-DE-CHIRUZ
```

Escribe el origen exacto, sin barra final. Ejemplo:

```text
ALLOWED_ORIGINS=https://chiruz.example.com
```

Si vas a probar también desde Preview, puedes poner varios orígenes separados por comas:

```text
ALLOWED_ORIGINS=https://chiruz.example.com,https://preview.example.com
```

7. Pulsa **Create Web Service** y espera a que termine el primer deploy.

## Paso 3: comprobar el servidor externo

Render asignará una dirección parecida a:

```text
https://chiruz-versus.onrender.com
```

Abre en el navegador:

```text
https://chiruz-versus.onrender.com/api/health
```

Debe devolver JSON con `status: "ok"` y `build: "chiruz-versus-v1"`.

La dirección WebSocket que usará el juego será:

```text
wss://chiruz-versus.onrender.com/ws
```

Render documenta que los Web Services aceptan conexiones WebSocket públicas y que las conexiones públicas deben usar `wss://`.

## Paso 4: conectar CHIRUZ

Cuando tengas la URL confirmada, modifica `public/multiplayer/bootstrap.json` en el proyecto del frontend:

```json
{
  "enabled": true,
  "build": "chiruz-versus-v1",
  "signalingUrl": "wss://chiruz-versus.onrender.com/ws"
}
```

No cambies `build`: debe coincidir con el servidor.

Después publica el frontend de CHIRUZ con esa modificación. Si solo quieres probar localmente antes de publicar, puedes definir temporalmente `globalThis.__CHIRUZ_VERSUS_ENDPOINT__` desde tu entorno de desarrollo, pero no dejes una URL temporal en el código final.

## Paso 5: prueba entre dos dispositivos

1. Abre CHIRUZ en el dispositivo A.
2. Entra en **Versus online** y crea una sala.
3. Abre la misma versión publicada en el dispositivo B.
4. Introduce el código de sala.
5. Comprueba movimiento, armas, daño, rondas y revancha.
6. Cierra y vuelve a abrir una pestaña para comprobar la reconexión.
7. Abre una tercera sesión y verifica que una sala distinta no recibe los estados de la primera.

## Limitación del plan gratuito

Render indica que sus servicios gratuitos pueden suspenderse después de un periodo de inactividad. El primer acceso posterior puede tardar aproximadamente un minuto en despertar el servicio. También puede reiniciar el servicio, por lo que las salas en memoria se perderán durante ese reinicio. Para pruebas y partidas ocasionales es aceptable; para un servicio siempre disponible se necesitaría un plan persistente.

## No hacer todavía

- No pongas `enabled: true` hasta tener una URL `onrender.com` funcionando.
- No uses `ws://` en producción; debe ser `wss://`.
- No subas `.env` ni tokens al repositorio.
- No uses `/api/health` como URL WebSocket: la URL del juego termina en `/ws`.
- No publiques automáticamente cambios del frontend si todavía no has probado el servidor.
