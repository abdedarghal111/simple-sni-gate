# Simple SNI Gate

<p align="center">
    <img src="./.github/images/logo.png" alt="App icon" width="200">
</p>

<p align="center">
    <a href="#sobre-el-repositorio">Sobre el repositorio</a> ·
    <a href="#funcionalidades">Funcionalidades</a> ·
    <a href="#uso">Uso</a> ·
    <a href="#licencia">Licencia</a>
</p>

## Sobre el repositorio

Si tienes un solo servidor y quieres alojar en él varias webs con poco tráfico, todas necesitan los mismos puertos 80 y 443. Simple SNI Gate se pone delante, con su propio contenedor y su configuración, y manda cada conexión a la web de su dominio. Así cada web recibe su tráfico como si estuviera en un servidor aparte y se ocupa de lo suyo, incluidos su HTTPS y sus certificados.

## Funcionalidades

- **Reparto por dominio:** lee el dominio de cada conexión (el SNI en HTTPS o el `Host` en HTTP) sin descifrar nada.
- **Invisible:** pasa los datos tal cual, y con la cabecera PROXY v2 la web recibe la IP real del visitante.
- **Protección contra abusos:** límites de conexiones por IP y bloqueo temporal de las IP que abusan.
- **Tiempos de espera:** corta las conexiones que no dicen su dominio, las que no responden y las que se quedan paradas.
- **Registro claro:** escribe en la terminal cada error, cada falta y cada bloqueo.
- **Sin dependencias:** Node 24 ejecutando TypeScript directamente.

## Uso

Toda la configuración va en el `docker-compose.yml`, junto a las webs:

```yaml
services:
  gate:
    build: https://github.com/abdedarghal111/simple-sni-gate.git
    restart: unless-stopped
    ports:
      - "80:80"
      - "443:443"
    environment:
      ROUTES: "ejemplo.com=web1,otro.com=web2"  # dominio=destino (incluye su www.)
      PROXY_PROTOCOL: "true"                    # envía la IP del visitante (la web tiene que leerla)
      MAX_CONNECTIONS_PER_IP: "100"             # conexiones abiertas a la vez por IP
      RATE_PER_IP: "200"                        # conexiones nuevas por IP cada 10 s
      STRIKES_TO_BAN: "50"                      # faltas en 10 min que bloquean una IP
      BAN_SECONDS: "900"                        # lo que dura un bloqueo
      ALLOWED_IPS: ""                           # IP sin límites ni bloqueos

  web1:
    image: web1

  web2:
    image: web2
```

Cada conexión va al mismo puerto del destino. Tienes el ejemplo completo, con las opciones de seguridad del contenedor, en [docker-compose.example.yml](./docker-compose.example.yml).

Para desarrollar: `pnpm install`, `pnpm test` y `pnpm run check`.

## Licencia

MIT, ver [LICENSE](./LICENSE).
