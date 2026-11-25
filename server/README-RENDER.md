# CHIRUZ Versus en Render

Este servicio ejecuta únicamente el servidor HTTP/WebSocket de Versus. No despliega ni modifica el frontend.

## Crear el servicio

En Render, crea un servicio **Web Service** conectado al repositorio `xistolip/CHIRUZ`.

Configura:

- **Root Directory:** `server`
- **Build Command:** `npm install`
- **Start Command:** `npm run start:versus`
- **Health Check Path:** `/api/health`

Se usa `npm install` porque este directorio todavía no incluye un `package-lock.json`. Si más adelante se agrega el archivo de bloqueo, se puede cambiar el comando a `npm ci`.

## Variables de entorno

Agrega:

- **ALLOWED_ORIGINS:** el origen exacto del frontend que se conectará al servidor, por ejemplo `https://tu-frontend.example`. Para más de un origen, sepáralos con comas. No agregues rutas ni barras finales.

Render proporciona automáticamente la variable `PORT`; el servidor la utiliza y escucha en `0.0.0.0`.

## Comprobación

Cuando Render termine el despliegue:

1. Abre `https://TU-SERVICIO.onrender.com/api/health`.
2. La respuesta esperada contiene `"status":"ok"` y `"service":"chiruz-versus"`.
3. La dirección WebSocket será `wss://TU-SERVICIO.onrender.com/ws`.

No conectes ni habilites el frontend hasta verificar primero que el servicio esté desplegado y que el endpoint de salud responda correctamente.
