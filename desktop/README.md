# CHIRUZ para PC

El port de escritorio usa Electron para abrir el mismo build Vite en una ventana nativa. No contiene un servidor Versus local: el cliente sigue leyendo `dist/multiplayer/bootstrap.json` y conecta al servidor autoritativo por `wss://chiruz-versus.onrender.com/ws`.

## Desarrollo

Desde la raíz del proyecto:

```bash
pnpm install
pnpm desktop:dev
```

## Build descargable

```bash
pnpm desktop:build
pnpm desktop:dist
```

Los instaladores y paquetes aparecen en `desktop-dist/`:

- Windows: instalador NSIS y versión portable.
- Linux: AppImage y `tar.gz`.
- macOS: DMG, al compilar en macOS o mediante una máquina de build compatible.

En Windows, el archivo portable permite jugar sin instalación. Para jugar Versus se necesita conexión a Internet; campaña y ajustes funcionan localmente.

## Online

El port conserva el protocolo `chiruz-versus-v1`, la reconexión y la sesión de sala. Si el servidor está temporalmente dormido o no responde, el lobby mostrará el estado de conexión y volverá a intentar conectar. El servidor se despliega por separado y no se duplica dentro del ejecutable.
