# Estado del sistema

Extensión para GNOME Shell 50 que muestra el uso de CPU, memoria, red y GPU AMD, además de la hora y el clima de Valdivia.

## Captura

![Widget Estado del sistema en el escritorio](captura-estado-del-sistema.png)

## Instalación

Descarga [`desktop-stats@codex.local.shell-extension.zip`](desktop-stats@codex.local.shell-extension.zip) y ejecuta:

```bash
gnome-extensions install ~/Descargas/desktop-stats@codex.local.shell-extension.zip
gnome-extensions enable desktop-stats@codex.local
```

Si GNOME solicita reiniciar la sesión, guarda tus documentos y vuelve a iniciar sesión.

## Uso

- Arrastra la barra superior para mover el panel en el escritorio.
- Pulsa **Anclar** para fijarlo; pulsa **Desanclar** para volver a moverlo.
- Con el panel desanclado, arrastra una tarjeta sobre otra para cambiar su orden. La posición se conserva al iniciar sesión de nuevo.
- El panel queda detrás de las ventanas y aparece en el escritorio cuando queda visible.

La información meteorológica requiere conexión a internet. El clima se consulta sin clave de API mediante Open-Meteo.

## Compatibilidad

- GNOME Shell 50
- Linux con la GPU AMD expuesta en `/sys/class/drm/card2/device`

La ruta de la GPU corresponde a la configuración del equipo donde se desarrolló; puede requerir ajuste en otros equipos.
